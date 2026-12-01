/**
 * Smoke: FOX-1/FOX-2 fuselage hit VFX helpers (no WebGL).
 * Run: node tools/missile-hit-vfx-smoke.js
 */
'use strict';

global.THREE = {
    Vector3: function Vector3(x, y, z) {
        this.x = x || 0; this.y = y || 0; this.z = z || 0;
        this.clone = function () { return new THREE.Vector3(this.x, this.y, this.z); };
        this.multiplyScalar = function (s) { this.x *= s; this.y *= s; this.z *= s; return this; };
        this.lengthSq = function () { return this.x * this.x + this.y * this.y + this.z * this.z; };
        this.normalize = function () {
            const L = Math.sqrt(this.lengthSq());
            if (L > 1e-8) { this.x /= L; this.y /= L; this.z /= L; }
            return this;
        };
        this.add = function (v) { this.x += v.x || 0; this.y += v.y || 0; this.z += v.z || 0; return this; };
    },
    Quaternion: function Quaternion() {},
    Color: function Color() {},
    BoxGeometry: function BoxGeometry() {},
    Mesh: function Mesh() {},
    MeshBasicMaterial: function MeshBasicMaterial() {},
    AdditiveBlending: 2
};

global.sparkBurstTrigger = function (step, pos, count, power, extra) {
    return Object.assign({ type: 'spark_explosion', step, pos, count, power }, extra || {});
};

global.CONFIG = {
    visuals: {
        missileHit: {
            flashScale: 0.95,
            flashLife: 8,
            fireballScale: 1.15,
            fireballLife: 16,
            sparkCount: 28,
            sparkPower: 0.7,
            sparkLife: 14,
            puffScale: 0.9,
            puffOpacity: 0.3,
            puffLife: 48,
            shardCount: 7,
            shardLife: 26,
            joltSteps: 12,
            joltRotAmp: 0.09,
            joltPosAmp: 0.05,
            camAmp: 0.3,
            camMs: 170
        }
    }
};

const H = require('../js/view/missile-hit-vfx.js');
const fs = require('fs');
const path = require('path');

function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL:', msg);
        process.exit(1);
    }
}

assert(H && typeof H.expand === 'function', 'AirArenaMissileHit exported');
assert(typeof H.hitAnchor === 'function', 'hitAnchor exported');
assert(H.joltEnvelope(-1, 12) === 0, 'jolt before impact is 0');
assert(H.joltEnvelope(13, 12) === 0, 'jolt after duration is 0');
assert(H.joltEnvelope(0, 12) === 0, 'jolt at step 0 starts at 0 (sin 0)');
const mid = H.joltEnvelope(4, 12);
assert(mid > 0.4 && mid < 0.9, 'jolt peaks mid-pulse, got ' + mid);
assert(H.joltEnvelope(12, 12) === 0, 'jolt settled at end');

const pos = new THREE.Vector3(1, 2, 3);
const anchored = H.hitAnchor({ type: 'missile_hit', step: 40, pos, victimId: 'blue' });
assert(anchored && anchored.x === 1 && anchored.y === 2 && anchored.z === 3, 'hitAnchor falls back to trigger.pos');
const bits = H.expand({
    type: 'missile_hit', step: 40, pos, victimId: 'blue', weapon: 'fox2', rot: 0.2,
    incoming: new THREE.Vector3(0, 0, 1), victimVel: new THREE.Vector3(0.02, 0, 0.04)
});
const types = bits.map((b) => b.type);
assert(types.indexOf('flash') >= 0, 'hit expands to flash');
assert(types.indexOf('explosion') < 0, 'hit does not use the 8x8 atlas explosion (that was the HUD square)');
assert(types.indexOf('spark_explosion') >= 0, 'hit expands to sparks');
assert(types.filter((t) => t === 'puff').length >= 2, 'hit expands to lingering puffs');
const flash = bits.find((b) => b.type === 'flash');
assert(flash && flash.scale <= 1.1, 'impact flash is not a screen wash');
const spark = bits.find((b) => b.type === 'spark_explosion');
assert(spark && spark.fountain !== true, 'sparks are not a one-way fountain');
assert(spark && spark.windForce === 0, 'sparks do not inherit default rearward wind');
assert(spark && spark.bias && spark.bias.z > 0, 'sparks bias along missile incoming');
assert(spark && spark.carry && spark.carry.z > 0, 'sparks carry target velocity');
const puff = bits.find((b) => b.type === 'puff');
assert(puff && puff.opacity <= 0.35 && puff.scale <= 1.2, 'puffs stay medium so AAE-47 leak-smoke can take over');

const cfg = H.getCfg();
assert(cfg.camMs === 170 && cfg.camAmp === 0.3, 'camera shake is short (170ms) and modest (0.3)');
assert(cfg.joltRotAmp <= 0.12 && cfg.joltSteps === 12, 'airframe jolt is a brief kick, not a tumble');

const resSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-resolution.js'), 'utf8');
assert(/type: 'missile_hit'/.test(resSrc), 'combat-resolution emits missile_hit on aircraft fuse');
assert(/hitAircraft/.test(resSrc), 'aircraft-hit VFX is gated on victim, not every detonation');
assert(/incoming: incoming\.clone\(\)/.test(resSrc), 'hit stores missile incoming direction');
assert(/victimVel: victimVel\.clone\(\)/.test(resSrc), 'hit stores target velocity');
assert(/hitPos/.test(resSrc), 'hit pos is the victim airframe, not the missile fuse point');
assert(/ctx\.hp\[victimId\] -= damage/.test(resSrc), 'damage math is unchanged');

const cfgSrc = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
assert(/missileHit:\s*\{/.test(cfgSrc), 'CONFIG.visuals.missileHit present');
assert(/flashScale:\s*0\.95/.test(cfgSrc), 'hit flash is small enough to keep the airframe readable');
const rendSrc = fs.readFileSync(path.join(__dirname, '../js/view/render.js'), 'utf8');
assert(/function hideCombatVfxPools/.test(rendSrc), 'planning can hide leftover explosion billboards');
const hitSrc = fs.readFileSync(path.join(__dirname, '../js/view/missile-hit-vfx.js'), 'utf8');
assert(/hideCombatVfxPools/.test(hitSrc), 'missile-hit VFX hides combat pools when planning');
assert(/fireballScale:\s*1\.15/.test(cfgSrc), 'dedicated glow fireball is aircraft-sized, not an 8m atlas quad');

console.log('missile-hit-vfx-smoke: PASS');
