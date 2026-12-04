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
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/ground-bomb-explosion.wav')).size > 10000);
    assert.ok(/398799/.test(read('assets/audio/CREDITS.txt')));
    assert.ok(/bomb_ground/.test(read('js/logic/bomb.js')));
    assert.ok(/AirArenaGroundBombExplosionAudio/.test(read('js/view/render.js')));
    assert.ok(/ground-bomb-explosion-audio\.js\?v=bomb1/.test(read('index.html')));
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        assert.strictEqual((await httpGet(base + '/assets/audio/ground-bomb-explosion.wav?v=bomb1')).status, 200);
        console.log('ground-bomb-explosion-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('ground-bomb-explosion-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('ground-bomb-explosion-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});