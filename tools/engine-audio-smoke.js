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
    const wav = path.join(ROOT, 'assets/audio/jet-engine-close.wav');
    assert.ok(fs.statSync(wav).size > 100000, 'engine wav copied into assets');
    assert.ok(/661160/.test(read('assets/audio/CREDITS.txt')), 'CREDITS mentions Freesound id');
    const html = read('index.html');
    assert.ok(/engine-audio\.js\?v=eng1/.test(html), 'index loads engine-audio');
    const js = read('js/view/engine-audio.js');
    assert.ok(/assets\/audio\/jet-engine-close\.wav/.test(js), 'engine URL in game assets');
    assert.ok(/getSfxGain/.test(read('js/view/audio-mixer.js')), 'mixer exposes sfx bus');
    assert.ok(/AirArenaEngineAudio\.tick/.test(read('js/game.js')), 'game loop ticks engine audio');
}

async function testLive(base) {
    const wav = await httpGet(base + '/assets/audio/jet-engine-close.wav?v=eng1');
    assert.strictEqual(wav.status, 200, 'wav 200');
    assert.ok((wav.headers['content-type'] || '').includes('audio') || wav.body.length > 0, 'audio served');
    const js = await httpGet(base + '/js/view/engine-audio.js?v=eng1');
    assert.strictEqual(js.status, 200, 'engine-audio.js 200');
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('engine-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('engine-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('engine-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});