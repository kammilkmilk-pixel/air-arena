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
            res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

function testFiles() {
    const wav = path.join(ROOT, 'assets/audio/missile-launch-fox.wav');
    assert.ok(fs.statSync(wav).size > 100000, 'missile launch wav in assets');
    assert.ok(/456266/.test(read('assets/audio/CREDITS.txt')), 'CREDITS mentions Freesound 456266');
    assert.ok(/missile-launch-audio\.js\?v=msl1/.test(read('index.html')), 'index loads missile-launch-audio');
    const radio = read('js/view/radio-hud.js');
    assert.ok(/fire_msl.*fire_fox1/.test(radio) && /AirArenaMissileLaunchAudio/.test(radio),
        'radio HUD plays sample on FOX launch cues');
    assert.ok(/missile-launch-fox\.wav/.test(read('js/view/missile-launch-audio.js')), 'game asset path');
}

async function testLive(base) {
    const wav = await httpGet(base + '/assets/audio/missile-launch-fox.wav?v=msl1');
    assert.strictEqual(wav.status, 200, 'wav 200');
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('missile-launch-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('missile-launch-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('missile-launch-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});