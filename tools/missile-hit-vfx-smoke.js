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
            fireballScale: 0.62,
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
assert(H.joltEnvelope(-1, 12) === 0, 'jolt before impact is 0');
assert(H.joltEnvelope(13, 12) === 0, 'jolt after duration is 0');
assert(H.joltEnvelope(0, 12) === 0, 'jolt at step 0 starts at 0 (sin 0)');
const mid = H.joltEnvelope(4, 12);
assert(mid > 0.4 && mid < 0.9, 'jolt peaks mid-pulse, got ' + mid);
assert(H.joltEnvelope(12, 12) === 0, 'jolt settled at end');

const pos = new THREE.Vector3(1, 2, 3);
const bits = H.expand({ type: 'missile_hit', step: 40, pos, victimId: 'blue', weapon: 'fox2', rot: 0.2 });
const types = bits.map((b) => b.type);
assert(types.indexOf('flash') >= 0, 'hit expands to flash');
assert(types.indexOf('explosion') >= 0, 'hit expands to short fireball');
assert(types.indexOf('spark_explosion') >= 0, 'hit expands to sparks');
assert(types.filter((t) => t === 'puff').length >= 2, 'hit expands to lingering puffs');
const ball = bits.find((b) => b.type === 'explosion');
assert(ball && ball.life === 16 && ball.scale === 0.62, 'fireball is short and small so the airframe stays readable');
const flash = bits.find((b) => b.type === 'flash');
assert(flash && flash.scale <= 1.1, 'impact flash is not a screen wash');
const puff = bits.find((b) => b.type === 'puff');
assert(puff && puff.opacity <= 0.35 && puff.scale <= 1.2, 'puffs stay medium so AAE-47 leak-smoke can take over');

const cfg = H.getCfg();
assert(cfg.camMs === 170 && cfg.camAmp === 0.3, 'camera shake is short (170ms) and modest (0.3)');
assert(cfg.joltRotAmp <= 0.12 && cfg.joltSteps === 12, 'airframe jolt is a brief kick, not a tumble');

const resSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-resolution.js'), 'utf8');
assert(/type: 'missile_hit'/.test(resSrc), 'combat-resolution emits missile_hit on aircraft fuse');
assert(/hitAircraft/.test(resSrc), 'aircraft-hit VFX is gated on victim, not every detonation');
assert(/ctx\.hp\[victimId\] -= damage/.test(resSrc), 'damage math is unchanged');

const cfgSrc = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
assert(/missileHit:\s*\{/.test(cfgSrc), 'CONFIG.visuals.missileHit present');
assert(/flashScale:\s*0\.95/.test(cfgSrc), 'hit flash is small enough to keep the airframe readable');
assert(/fireballScale:\s*0\.62/.test(cfgSrc), 'fireball is smaller than the old screen-wash blast');

console.log('missile-hit-vfx-smoke: PASS');
