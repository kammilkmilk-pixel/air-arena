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

function testHudLabel() {
    const hud = read('js/view/hud.js');
    assert.ok(/name = 'GUN'/.test(hud), 'gun aiming-ring name is GUN');
    assert.ok(!/name = '準星'/.test(hud), 'aiming-ring no longer uses 準星');
    assert.ok(/AirArenaLocale\.t\('hud\.gunTooltip'\)/.test(hud), 'gun tooltip from locale');
    const html = read('index.html');
    assert.ok(/js\/view\/hud\.js\?v=gun2/.test(html), 'hud.js cache-bust gun2');
    assert.ok(/<title>ACTIVE THEATER<\/title>/.test(html), 'document title stays ACTIVE THEATER');
    const locale = read('js/core/locale.js');
    assert.ok(/'hud\.gunTooltip': '機砲準星，不是搖桿'/.test(locale), 'zh GUN tooltip in locale');
}

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 3000 }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('timeout ' + url));
        });
    });
}

async function testLiveServer() {
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    let html;
    try {
        html = await httpGet(base + '/?v=gun2');
    } catch (err) {
        console.log('gun-reticle-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/js\/view\/hud\.js\?v=gun2/.test(html.body), 'live hud cache-bust gun2');
    const hud = await httpGet(base + '/js/view/hud.js?v=gun2-stut1-hitrad2');
    assert.strictEqual(hud.status, 200, 'hud.js 200');
    assert.ok(/name = 'GUN'/.test(hud.body), 'live hud serves GUN');
    assert.ok(!/name = '準星'/.test(hud.body), 'live hud has no 準星 name');
    return true;
}

(async function main() {
    testHudLabel();
    const live = await testLiveServer();
    console.log('gun-reticle-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('gun-reticle-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
