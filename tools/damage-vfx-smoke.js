/**
 * Smoke: heavy-damage VFX helpers (no WebGL).
 * Run: node tools/damage-vfx-smoke.js
 */
'use strict';

global.THREE = {
    Vector3: function Vector3(x, y, z) {
        this.x = x || 0; this.y = y || 0; this.z = z || 0;
    },
    Quaternion: function Quaternion() {},
    Color: function Color() {},
    PlaneGeometry: function PlaneGeometry() {},
    Mesh: function Mesh() {},
    MeshBasicMaterial: function MeshBasicMaterial() {},
    Group: function Group() {},
    CanvasTexture: function CanvasTexture() {},
    AdditiveBlending: 2,
    NormalBlending: 1,
    DoubleSide: 2
};

global.CONFIG = {
    visuals: {
        damage: {
            mediumHp: 80,
            heavyHp: 30,
            sootMul: 0.28,
            deadMul: 0.15,
            wakeGray: 0x8a9096,
            smokeEvery: 10,
            smokeScale: 0.5,
            smokeOpacity: 0.24
        }
    }
};

const D = require('../js/view/damage-vfx.js');
const fs = require('fs');
const path = require('path');

function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL:', msg);
        process.exit(1);
    }
}

assert(D && typeof D.band === 'function', 'AirArenaDamageVfx exported');
assert(D.band(100) === 'ok', 'hp 100 is light/ok');
assert(D.band(81) === 'ok', 'hp 81 is still light');
assert(D.band(80) === 'medium', 'hp 80 is medium');
assert(D.band(50) === 'medium', 'hp 50 is medium');
assert(D.band(31) === 'medium', 'hp 31 is medium');
assert(D.band(30) === 'heavy', 'hp 30 is heavy');
assert(D.band(12) === 'heavy', 'hp 12 is heavy');
assert(D.band(0) === 'dead', 'hp 0 is dead');

assert(D.sootMul(100) === 1, 'light: no soot');
assert(D.sootMul(50) === 1, 'medium: no soot (preserve look)');
assert(D.sootMul(30) === 0.28, 'heavy: soot mul 0.28');
assert(D.sootMul(0) === 0.15, 'dead: wreck mul 0.15');

assert(D.wakeHex(100) === 0xffffff, 'light wake is white');
assert(D.wakeHex(50) === 0xffffff, 'medium wake is white');
assert(D.wakeHex(22) === 0x8a9096, 'heavy wake is gray');

const med = D.smokeParams(50);
const hvy = D.smokeParams(22);
const lite = D.smokeParams(100);
assert(lite === null, 'light: no leak smoke');
assert(med && hvy, 'medium and heavy emit leak smoke');
assert(med.scale === hvy.scale && med.opacity === hvy.opacity && med.every === hvy.every,
    'heavy smoke density must match medium');
assert(med.scale === 0.5 && med.opacity === 0.24 && med.every === 10, 'medium smoke knobs');

assert(D.visualHp('red', { hp: 22 }) === 22, 'planning visualHp uses team.hp');

const resSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-resolution.js'), 'utf8');
assert(!/ctx\.hp\[id\] <= 30/.test(resSrc), 'combat-resolution no longer special-cases thicker heavy puffs');
assert(!/type: 'flash'.*scale: 0\.6/.test(resSrc), 'heavy fireball flash removed');
assert(/smokeScale/.test(resSrc) && /mediumHp/.test(resSrc), 'combat puffs read shared damage knobs');

const cfgSrc = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
assert(/damage:\s*\{/.test(cfgSrc) && /wakeGray:\s*0x8a9096/.test(cfgSrc), 'config.visuals.damage present');

const condSrc = fs.readFileSync(path.join(__dirname, '../js/view/condensation-vfx.js'), 'utf8');
assert(/AirArenaDamageVfx\.wakeHex/.test(condSrc), 'center wake tints via damage-vfx wakeHex');

console.log('damage-vfx-smoke: PASS');
