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
            sootMul: 0.22,
            sootVertexMul: 0.62,
            sootAsh: 0.4,
            sootCharcoal: 0.12,
            deadMul: 0.15,
            wakeGray: 0x6f6a64,
            wakeOpacity: 0.96,
            wakeWidthMul: 3.2,
            abScaleMul: 0.28,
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
assert(D.band(80) === 'medium', 'hp 80 is medium');
assert(D.band(30) === 'heavy', 'hp 30 is heavy');
assert(D.band(0) === 'dead', 'hp 0 is dead');

assert(D.sootMul(100) === 1, 'light: no soot');
assert(D.sootMul(50) === 1, 'medium: no soot (preserve look)');
assert(D.sootMul(30) === 0.22, 'heavy: albedo sootMul 0.22');
assert(D.sootMul(0) === 0.15, 'dead: wreck mul 0.15');

const burned = D.burnChannel(1, 0.22, 0.4, 0.12);
assert(burned > 0.12 && burned < 0.22, 'burnChannel mixes toward charcoal, got ' + burned);
assert(D.burnChannel(1, 1, 0.4, 0.12) === 1, 'healthy burnChannel is identity');

assert(D.wakeHex(100) === 0xffffff, 'light wake is white');
assert(D.wakeHex(50) === 0xffffff, 'medium wake is white');
assert(D.wakeHex(22) === 0x6f6a64, 'heavy wake is warm ash, not white/cyan');

const med = D.smokeParams(50);
const hvy = D.smokeParams(22);
assert(med && hvy && med.scale === hvy.scale && med.opacity === hvy.opacity && med.every === hvy.every,
    'heavy smoke density must match medium');

assert(D.visualHp('red', { hp: 22 }) === 22, 'planning visualHp uses team.hp');

const resSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-resolution.js'), 'utf8');
assert(!/ctx\.hp\[id\] <= 30/.test(resSrc), 'combat-resolution no longer special-cases thicker heavy puffs');

const cfgSrc = fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8');
assert(/wakeGray:\s*0x6f6a64/.test(cfgSrc), 'config wakeGray is warm ash');
assert(/wakeWidthMul:\s*3\.2/.test(cfgSrc), 'heavy wake is wider than the white ribbon');
assert(/abScaleMul:\s*0\.28/.test(cfgSrc), 'heavy AB is stubbed so ash wake is the long streak');
assert(/sootVertexMul:\s*0\.62/.test(cfgSrc), 'COLOR_0 extra soot is configured');

const dmgSrc = fs.readFileSync(path.join(__dirname, '../js/view/damage-vfx.js'), 'utf8');
assert(/Always tint albedo/.test(dmgSrc), 'soot tints MeshStandard.color (maps + COLOR_0)');

const rendSrc = fs.readFileSync(path.join(__dirname, '../js/view/render.js'), 'utf8');
assert(/function isGhostOverlayVfx/.test(rendSrc), 'ghost clone skips overlay VFX');
assert(/damageVfx/.test(rendSrc) && /isGhostOverlayVfx\(c\)/.test(rendSrc),
    'planning ghost does not paint damage sprites as team-colored squares');

const gameSrc = fs.readFileSync(path.join(__dirname, '../js/game.js'), 'utf8');
assert(/abScaleMul/.test(gameSrc), 'exhaust loop stubs AB when heavy');

const condSrc = fs.readFileSync(path.join(__dirname, '../js/view/condensation-vfx.js'), 'utf8');
assert(/AirArenaDamageVfx\.wakeHex/.test(condSrc), 'center wake tints via damage-vfx wakeHex');
assert(/wakeWidthMul/.test(condSrc), 'heavy center wake uses wakeWidthMul');
assert(/ashFadeTex/.test(condSrc), 'heavy wake swaps off the ice-blue ribbon map');
assert(/wakeOpacity/.test(condSrc), 'heavy wake opacity boosted');

console.log('damage-vfx-smoke: PASS');
