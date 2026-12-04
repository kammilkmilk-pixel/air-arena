#!/usr/bin/env node
'use strict';

/**
 * Smoke: flare spawn is tiny, grows over ~1 turn, yellow → orange → brown.
 * Run: node tools/flare-vfx-smoke.js
 */
const fs = require('fs');
const path = require('path');

global.THREE = {
    CanvasTexture: function CanvasTexture() { this.needsUpdate = false; }
};

const CONFIG = require(path.join(__dirname, '../js/core/config.js'));
global.CONFIG = CONFIG;
const F = require(path.join(__dirname, '../js/view/flare-vfx.js'));

function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL:', msg);
        process.exit(1);
    }
}

assert(F && typeof F.look === 'function', 'AirArenaFlareVfx.look exported');
const vis = CONFIG.weapons.flare.visual;
assert(vis && vis.spawnScale < 0.35, 'spawn scale is much smaller than the old 0.4×0.5 sphere');
assert(vis.growScale > vis.spawnScale * 4, 'after ~1 turn the pellet is several times larger');
assert(vis.colors[0] === 0xffff00 && vis.colors[1] === 0xff8800 && vis.colors[2] === 0x886655,
    'yellow → orange → brown restored');

const spawn = F.look(0);
const mid = F.look(50);
const grown = F.look(100);
const ember = F.look(200);
assert(spawn.scale <= vis.spawnScale + 0.001, 't=0 uses spawnScale, got ' + spawn.scale);
assert(spawn.color === 0xffff00, 'spawn is yellow, got 0x' + spawn.color.toString(16));
assert(mid.scale > spawn.scale * 1.5, 'half-turn already larger than spawn');
assert(Math.abs(grown.scale - vis.growScale) < 0.02, 't=1 turn reaches growScale');
assert(grown.color === 0xff8800, 'after 1 turn is orange, got 0x' + grown.color.toString(16));
assert(ember.color === 0x886655, 'after 2 turns is brown, got 0x' + ember.color.toString(16));
assert(ember.scale > grown.scale, 'brown ember is larger still');
assert(ember.opacity < spawn.opacity, 'ember is softer / more feathered in opacity');
assert(spawn.scale < 0.25 && grown.scale > 1.0, 'spawn vs 1-turn size contrast is large');

assert(F.ageStepsOf({ age: 1 }, 100) === 100, 'turn age 1 → 100 steps when ageSteps missing');
assert(F.ageStepsOf({ age: 0, ageSteps: 12 }, 100) === 12, 'ageSteps wins');

const pipeSrc = fs.readFileSync(path.join(__dirname, '../js/logic/combat-pipeline.js'), 'utf8');
assert(/ageSteps/.test(pipeSrc) && /startFrame/.test(pipeSrc), 'combat-pipeline records flare ageSteps from spawn');
const rendSrc = fs.readFileSync(path.join(__dirname, '../js/view/render.js'), 'utf8');
assert(/flareVfxSprite/.test(rendSrc), 'render uses named flare pool mesh');
assert(/THREE\.Sprite/.test(rendSrc) && /SpriteMaterial/.test(rendSrc), 'heat flare uses soft sprite quads');
assert(/look\.scale/.test(rendSrc), 'flare size from AirArenaFlareVfx.look scale');
assert(!/SphereGeometry\(0\.4/.test(rendSrc), 'plain sphere flare geo is not used');
assert(!/function applyFlareVisual[\s\S]{0,800}orientVfxBillboard\(mesh\)/.test(rendSrc),
    'no flat PlaneGeometry billboard on flares');
assert(/applyFlareVisual/.test(rendSrc), 'combat + planning share applyFlareVisual');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
assert(/flare-vfx\.js\?v=flare1/.test(html), 'flare-vfx cache-busted');
assert(/render\.js\?v=flare1/.test(html), 'render cache-busted');

console.log('flare-vfx-smoke: PASS',
    'spawn', spawn.scale.toFixed(2),
    'grow', grown.scale.toFixed(2),
    'ember', ember.scale.toFixed(2));
