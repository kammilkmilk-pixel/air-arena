#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const ASSETS = [
    '/assets/audio/jet-engine-close.wav',
    '/assets/audio/rocket-launch.flac',
    '/assets/audio/ground-bomb-explosion.wav',
    '/assets/audio/distant-explosion.wav',
    '/assets/audio/missile-launch-fox.wav',
    '/assets/audio/minigun-autocannon.wav',
    '/assets/audio/weapon-hit-explosion.wav',
    '/assets/audio/enemy-aircraft-hit.wav'
];
const SCRIPTS = [
    '/js/view/engine-audio.js?v=eng1',
    '/js/view/rocket-launch-audio.js?v=rkt1',
    '/js/view/minigun-autocannon-audio.js?v=gun1',
    '/js/view/weapon-hit-explosion-audio.js?v=hit1',
    '/js/view/sfx-hud-controls.js?v=sfxhud1'
];

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 5000 }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

(function testFiles() {
    ASSETS.forEach((rel) => {
        assert.ok(fs.existsSync(path.join(ROOT, rel)), 'missing ' + rel);
    });
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(/minigun-autocannon-audio/.test(html) && /weapon-hit-explosion-audio/.test(html), 'index loads trial SFX');
})();

(async function main() {
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    for (const p of [...ASSETS, ...SCRIPTS]) {
        const st = await httpGet(base + p);
        assert.strictEqual(st, 200, base + p);
    }
    console.log('sfx-trial-bundle-smoke: PASS (live ' + base + ')');
})().catch((err) => {
    console.error('sfx-trial-bundle-smoke: FAIL', err.message || err);
    process.exit(1);
});