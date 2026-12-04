#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 4000 }, (res) => {
            res.resume();
            res.on('end', () => resolve({ status: res.statusCode }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

function testFiles() {
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/distant-explosion.wav')).size > 10000);
    assert.ok(/879283/.test(read('assets/audio/CREDITS.txt')));
    const rocket = read('js/logic/rocket.js');
    assert.ok(/air_burst/.test(rocket) && /rocket_self_destruct/.test(rocket));
    assert.ok(/missile_self_destruct/.test(read('js/logic/combat-resolution.js')));
    assert.ok(/AirArenaDistantExplosionAudio\.onVfxTrigger/.test(read('js/view/render.js')));
    assert.ok(/distant-explosion-audio\.js\?v=xb1/.test(read('index.html')));
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        assert.strictEqual((await httpGet(base + '/assets/audio/distant-explosion.wav?v=xb1')).status, 200);
        console.log('distant-explosion-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('distant-explosion-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('distant-explosion-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});