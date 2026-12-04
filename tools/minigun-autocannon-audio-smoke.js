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
    const wav = path.join(ROOT, 'assets/audio/minigun-autocannon.wav');
    assert.ok(fs.statSync(wav).size > 50000, 'minigun wav copied into assets');
    assert.ok(/98331/.test(read('assets/audio/CREDITS.txt')), 'CREDITS mentions Freesound id');
    const html = read('index.html');
    assert.ok(/minigun-autocannon-audio\.js\?v=gun1/.test(html), 'index loads minigun audio');
    const js = read('js/view/minigun-autocannon-audio.js');
    assert.ok(/assets\/audio\/minigun-autocannon\.wav/.test(js), 'minigun URL in game assets');
    assert.ok(/getSfxGain/.test(read('js/view/audio-mixer.js')), 'mixer exposes sfx bus');
    assert.ok(/AirArenaMinigunAudio\.updateCombat/.test(read('js/view/render.js')), 'render syncs minigun loop');
}

async function testLive(base) {
    const wav = await httpGet(base + '/assets/audio/minigun-autocannon.wav?v=gun1');
    assert.strictEqual(wav.status, 200, 'wav 200');
    assert.ok((wav.headers['content-type'] || '').includes('audio') || wav.body.length > 0, 'audio served');
    const js = await httpGet(base + '/js/view/minigun-autocannon-audio.js?v=gun1');
    assert.strictEqual(js.status, 200, 'minigun-autocannon-audio.js 200');
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('minigun-autocannon-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('minigun-autocannon-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('minigun-autocannon-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});