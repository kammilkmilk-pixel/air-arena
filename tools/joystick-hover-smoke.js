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

function testMarkup() {
    const html = read('index.html');
    assert.ok(!/id="ghost-steer-role"/.test(html), 'on-stick 搖桿 label element is gone');
    assert.ok(!/>搖桿</.test(html), 'no 搖桿 text painted on the stick');
    assert.ok(/js\/view\/hover-help\.js\?v=help1/.test(html), 'hover-help cache-bust help1');
    assert.ok(/css\/style\.css\?v=bootg2/.test(html), 'style cache-bust bootg2');
}

function testHoverHelp() {
    const src = read('js/view/hover-help.js');
    assert.ok(/const DELAY_MS = 1000/.test(src), '1s hover delay');
    assert.ok(/#joystick-zone/.test(src), 'cockpit stick is a hover target');
    assert.ok(/#ghost-steer-hud/.test(src), 'center stick HUD is a hover target');
    assert.ok(/#ghost-grab-hit/.test(src), 'center stick grab is a hover target');
    assert.ok(/help\.ghostSteer/.test(src), 'center stick usage string');
    assert.ok(/help\.joystickZone/.test(src), 'cockpit stick usage string');
    assert.ok(!/座艙底部的搖桿/.test(src), 'help no longer claims a stick under the seat');
    assert.ok(/瞄準環／準星可以連動操縱環/.test(src), 'help says aiming ring drives the control ring');
}

function testLocaleCopy() {
    const src = read('js/core/locale.js');
    assert.ok(!/座艙底部的搖桿/.test(src), 'locale zh has no under-seat stick');
    assert.ok(!/The cockpit stick does the same/.test(src), 'locale en has no cockpit-stick claim');
    assert.ok(!/Drag the stick to aim the nose/.test(src), 'locale en joystick hover is not stick-under-seat');
    assert.ok(/瞄準環／準星可以連動操縱環/.test(src), 'locale zh: aiming ring drives control ring');
    assert.ok(/aiming ring \/ reticle can drive/.test(src), 'locale en: aiming ring drives control ring');
}

function testCssHidesRole() {
    const css = read('css/style.css');
    assert.ok(/\.ghost-steer-role\s*\{\s*display:\s*none/.test(css), 'legacy role class stays hidden');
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
        html = await httpGet(base + '/?v=boot2');
    } catch (err) {
        console.log('joystick-hover-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(!/id="ghost-steer-role"/.test(html.body), 'live HTML has no on-stick 搖桿 label');
    assert.ok(/hover-help\.js\?v=help1/.test(html.body), 'live hover-help cache-bust');
    const help = await httpGet(base + '/js/view/hover-help.js?v=help1');
    assert.strictEqual(help.status, 200, 'hover-help.js 200');
    assert.ok(/#joystick-zone/.test(help.body) && /DELAY_MS = 1000/.test(help.body),
        'live hover-help wires stick + 1s delay');
    return true;
}

(async function main() {
    testMarkup();
    testHoverHelp();
    testLocaleCopy();
    testCssHidesRole();
    const live = await testLiveServer();
    console.log('joystick-hover-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('joystick-hover-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
