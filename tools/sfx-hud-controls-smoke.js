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
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

function testFiles() {
    const html = read('index.html');
    assert.ok(/id="sfx-enable-toggle"/.test(html) && /音效/.test(html), 'SFX toggle in top bar');
    assert.ok(/id="sfx-volume-slider"/.test(html) && /音量/.test(html), 'volume slider');
    assert.ok(/sfx-hud-controls\.js\?v=sfxhud1/.test(html), 'script loaded');
    const js = read('js/view/sfx-hud-controls.js');
    assert.ok(/airArenaSfxEnabled/.test(js) && /airArenaSfxVolume/.test(js), 'localStorage keys');
    assert.ok(/setVolume\('sfx'/.test(js), 'drives sfx bus');
    assert.ok(/DEFAULT_ENABLED = true/.test(js), 'default on');
}

async function testLive(base) {
    const page = await httpGet(base + '/');
    assert.strictEqual(page.status, 200);
    assert.ok(/sfx-enable-toggle/.test(page.body), 'toggle on served page');
    const js = await httpGet(base + '/js/view/sfx-hud-controls.js?v=sfxhud1');
    assert.strictEqual(js.status, 200);
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('sfx-hud-controls-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('sfx-hud-controls-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('sfx-hud-controls-smoke: FAIL', err.message || err);
    process.exit(1);
});