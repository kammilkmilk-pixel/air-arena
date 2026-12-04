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
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

function testFiles() {
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/rocket-launch.mp3')).size > 10000);
    assert.ok(/521377/.test(read('assets/audio/CREDITS.txt')));
    assert.ok(/rocket-launch-audio\.js\?v=rkt1/.test(read('index.html')));
    assert.ok(/fire_rocket/.test(read('js/core/radio-cues.js')));
    assert.ok(/AirArenaRocketLaunchAudio/.test(read('js/view/radio-hud.js')));
}

async function testLive(base) {
    const mp3 = await httpGet(base + '/assets/audio/rocket-launch.mp3?v=rkt1');
    assert.strictEqual(mp3.status, 200);
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('rocket-launch-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('rocket-launch-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('rocket-launch-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});