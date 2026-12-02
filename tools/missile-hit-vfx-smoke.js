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
            fireballScale: 1.4,
            fireballLife: 22,
            sparkCount: 28,
            sparkPower: 0.7,
            sparkLife: 14,
            puffScale: 0.9,
            puffOpacity: 0.3,
            puffLife: 48,
            missileSmokeColor: 0x121316,
            missileSmokeScale: 1.05,
            missileSmokeOpacity: 0.84,
            missileSmokeLife: 64,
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
assert(puff && puff.opacity <= 0.35 && puff.scale <= 1.2 && puff.color === undefined,
    'airframe puffs stay medium untinted grey so AAE-47 leak-smoke can take over');

// Distinct missile fuse position vs moving victim airframe anchor:
const mslFusePos = new THREE.Vector3(10, 20, 26.8);
const airframeImpactPos = new THREE.Vector3(10, 20, 30.0);
global.battleLog = [{
    blue: {
        pts: [new THREE.Vector3(10, 20, 25), new THREE.Vector3(10, 20, 45)],
        quats: [{}, {}]
    }
}];
global.getPosAt = function () { return new THREE.Vector3(10, 20, 38.5); };
const sepTrigger = {
    type: 'missile_hit',
    step: 40,
    pos: airframeImpactPos,
    missilePos: mslFusePos,
    victimId: 'blue',
    weapon: 'fox2',
    rot: 0.5,
    incoming: new THREE.Vector3(0, 0, 1),
    victimVel: new THREE.Vector3(0, 0, 0.2)
};
const liveAirframe = H.hitAnchor(sepTrigger);
const worldFuse = H.missileSmokeAnchor(sepTrigger);
assert(liveAirframe.z === 38.5, 'hitAnchor follows moving victim airframe');
assert(worldFuse.z === 26.8, 'missileSmokeAnchor stays at world missile fuse point');

const sepBits = H.expand(sepTrigger);
assert(sepBits.every((b) => b.type !== 'explosion'), 'still no 8x8 explosion fireball');
assert(sepBits.filter((b) => b.type === 'flash').length >= 2, 'airframe flash still expands when missilePos is set');
assert(sepBits.some((b) => b.type === 'spark_explosion'), 'airframe sparks still expand when missilePos is set');
const airframePuffs = sepBits.filter((b) => b.type === 'puff' && b.color === undefined);
const blackMissilePuffs = sepBits.filter((b) => b.type === 'puff' && b.color !== undefined);
assert(airframePuffs.length === 2, 'keeps 2 airframe-anchored puffs');
assert(airframePuffs.every((p) => p.pos.z === 38.5), 'airframe puffs follow victim airframe');
assert(blackMissilePuffs.length >= 2, 'spawns black smoke burst puffs at missile position');
assert(blackMissilePuffs[0].pos.z === 26.8, 'primary black smoke puff spawns at exact missilePos');
assert(blackMissilePuffs.every((p) => Math.abs(p.pos.z - 26.8) < 0.5), 'all missile smoke puffs stay near missilePos');
assert(blackMissilePuffs.every((p) => {
    const c = Number(p.color);
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    return r <= 0x28 && g <= 0x28 && b <= 0x28;
}), 'missile smoke puffs use clearly dark/black RGB tint');
assert(blackMissilePuffs[0].opacity >= 0.75, 'missile black smoke has strong dark opacity, not faint mist');
delete global.battleLog;
delete global.getPosAt;

const Ser = require('../js/core/turn-log-serialize.js');
const rtPlain = Ser.serializeTurnLog({
    turn: 1,
    vfxTriggers: [sepTrigger]
});
assert(rtPlain.vfxTriggers[0].missilePos && rtPlain.vfxTriggers[0].missilePos.z === 26.8,
    'turn-log-serialize preserves missilePos');
const rtHydrated = Ser.hydrateTurnLog(JSON.parse(JSON.stringify(rtPlain)), global.THREE);
assert(rtHydrated.vfxTriggers[0].missilePos && typeof rtHydrated.vfxTriggers[0].missilePos.clone === 'function'
    && rtHydrated.vfxTriggers[0].missilePos.z === 26.8,
    'hydrateTurnLog revives missilePos Vector3');

const cfg = H.getCfg();
assert(cfg.camMs === 170 && cfg.camAmp === 0.3, 'camera shake is short (170ms) and modest (0.3)');
assert(cfg.joltRotAmp <= 0.12 && cfg.joltSteps === 12, 'airframe jolt is a brief kick, not a tumble');

const resSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-resolution.js'), 'utf8');
assert(/type: 'missile_hit'/.test(resSrc), 'combat-resolution emits missile_hit on aircraft fuse');
assert(/missilePos:\s*activeM\.pos\.clone\(\)/.test(resSrc), 'combat-resolution records missilePos at fuse time');
assert(/hitAircraft/.test(resSrc), 'aircraft-hit VFX is gated on victim, not every detonation');
assert(/incoming: incoming\.clone\(\)/.test(resSrc), 'hit stores missile incoming direction');
assert(/victimVel: victimVel\.clone\(\)/.test(resSrc), 'hit stores target velocity');
assert(/hitPos/.test(resSrc), 'hit pos is the victim airframe, not the missile fuse point');
assert(/ctx\.hp\[victimId\] -= damage/.test(resSrc), 'damage math is unchanged');

const cfgSrc = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
assert(/missileHit:\s*\{/.test(cfgSrc), 'CONFIG.visuals.missileHit present');
assert(/missileSmokeColor:\s*0x[0-9a-fA-F]+/.test(cfgSrc), 'CONFIG.visuals.missileHit.missileSmokeColor present');
assert(/flashScale:\s*0\.95/.test(cfgSrc), 'hit flash is small enough to keep the airframe readable');
const rendSrc = fs.readFileSync(path.join(__dirname, '../js/view/render.js'), 'utf8');
assert(/function hideCombatVfxPools/.test(rendSrc), 'planning can hide leftover explosion billboards');
assert(/trigger\.color !== undefined/.test(rendSrc) && /mats\.puff\.color/.test(rendSrc),
    'render.js tints puff mesh by trigger.color and resets untinted puffs to mats.puff.color');
assert(/ageFrames < 0\) return/.test(rendSrc) && /_aaExpanded/.test(rendSrc),
    'missile_hit expand skipped pre-impact and cached after first expand');
const hitSrc = fs.readFileSync(path.join(__dirname, '../js/view/missile-hit-vfx.js'), 'utf8');
assert(/hideCombatVfxPools/.test(hitSrc), 'missile-hit VFX hides combat pools when planning');
assert(/hitShardPool/.test(hitSrc) && /acquireHitShard/.test(hitSrc),
    'hit shards are pooled (no mid-hit Mesh+Material storm)');
assert(/fireballScale:\s*1\.4/.test(cfgSrc), 'dedicated glow fireball is aircraft-sized, not an 8m atlas quad');
assert(/fireballLife:\s*22/.test(cfgSrc), 'fireball lasts long enough to overlap warhead smoke');
assert(/glowBall\.position\.set\(pos/.test(hitSrc), 'glow fireball stays on hitAnchor when missile smoke is present');
assert(/tinted \? \(0\.65 \+ lifeRatio \* 1\.05\)/.test(rendSrc), 'tinted missile puffs grow less than grey puffs so they do not cover the fireball');
assert(/Airframe flash\/sparks\/grey puffs AND/.test(hitSrc)
    && /missilePos black puffs always emit together/.test(hitSrc),
    'expand() comment documents dual emit: airframe fire AND missilePos smoke');

console.log('missile-hit-vfx-smoke: PASS');
