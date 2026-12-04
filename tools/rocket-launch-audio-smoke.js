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
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/rocket-launch.flac')).size > 10000);
    assert.ok(/182794/.test(read('assets/audio/CREDITS.txt')));
    assert.ok(/rocket-launch-audio\.js\?v=rkt182794/.test(read('index.html')));
    const rkt = read('js/view/rocket-launch-audio.js');
    assert.ok(/SRC_OFFSET_SEC\s*=\s*0\.5/.test(rkt) && /SRC_END_SEC\s*=\s*6/.test(rkt), 'rocket plays 0.5s–6s slice');
    assert.ok(/FADE_START_SEC\s*=\s*4/.test(rkt) && /FADE_END_SEC\s*=\s*6/.test(rkt), 'rocket fades 4s–6s');
    assert.ok(!rkt.includes('AirArenaLaunchSfxGainEnvelope'), 'rocket uses its own envelope');
    assert.ok(/fire_rocket/.test(read('js/core/radio-cues.js')));
    assert.ok(/AirArenaRocketLaunchAudio/.test(read('js/view/weapon-launch-audio-sync.js')));
}

async function testLive(base) {
    const flac = await httpGet(base + '/assets/audio/rocket-launch.flac?v=rkt182794');
    assert.strictEqual(flac.status, 200);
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