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

function loadConfig() {
    const CONFIG = require(path.join(ROOT, 'js/core/config.js'));
    assert.ok(CONFIG && typeof CONFIG.getDisplayVersion === 'function', 'getDisplayVersion missing');
    return CONFIG;
}

function testSourceOfTruth(CONFIG) {
    const pkg = JSON.parse(read('package.json'));
    assert.strictEqual(pkg.version, '3.0.0', 'package.json version starts at 3.0.0');
    assert.strictEqual(CONFIG.version, pkg.version, 'CONFIG.version matches package.json');
    assert.strictEqual(CONFIG.getDisplayVersion(), '3.0', 'catalog chrome is major.minor, no v-prefix');
    assert.strictEqual(CONFIG.getDisplayVersion({ version: '4.2.9-beta' }), '4.2');
}

function testMarkupAndFill() {
    const html = read('index.html');
    const titleAt = html.indexOf('id="match-setup-title"');
    const versionAt = html.indexOf('id="match-setup-version"');
    assert.ok(titleAt > 0, '目錄 title present');
    assert.ok(versionAt > titleAt, 'version sits after 目錄 title');
    const between = html.slice(titleAt, versionAt);
    assert.ok(!/match-setup-section/.test(between), 'version is directly under 目錄, before catalog sections');
    assert.ok(/css\/style\.css\?v=clear3/.test(html), 'style cache-bust clear3');
    assert.ok(/js\/core\/config\.js\?v=boot1/.test(html), 'config cache-bust boot1');
    assert.ok(/js\/view\/ui\.js\?v=clear1/.test(html), 'ui cache-bust clear1');

    const uiSrc = read('js/view/ui.js');
    assert.ok(/function uiApplyCatalogVersion/.test(uiSrc), 'uiApplyCatalogVersion exists');
    assert.ok(/CONFIG\.getDisplayVersion/.test(uiSrc), 'UI reads CONFIG display version');
    assert.ok(/uiApplyCatalogVersion\(\)/.test(uiSrc), 'chrome apply fills version');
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
        html = await httpGet(base + '/?v=clear1');
    } catch (err) {
        console.log('catalog-version-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/id="match-setup-version"/.test(html.body), 'live HTML has version slot');
    assert.ok(/js\/core\/config\.js\?v=boot1/.test(html.body), 'live HTML cache-busts config');
    assert.ok(/js\/view\/ui\.js\?v=clear1/.test(html.body), 'live HTML cache-busts ui');

    const cfg = await httpGet(base + '/js/core/config.js?v=boot1');
    assert.strictEqual(cfg.status, 200, 'config.js 200');
    assert.ok(/version:\s*'3\.0\.0'/.test(cfg.body), 'live config.js serves 3.0.0');
    assert.ok(/getDisplayVersion/.test(cfg.body), 'live config.js serves getDisplayVersion');

    const ui = await httpGet(base + '/js/view/ui.js?v=clear1');
    assert.strictEqual(ui.status, 200, 'ui.js 200');
    assert.ok(/uiApplyCatalogVersion/.test(ui.body), 'live ui.js fills catalog version');
    return true;
}

(async function main() {
    const CONFIG = loadConfig();
    testSourceOfTruth(CONFIG);
    testMarkupAndFill();
    const live = await testLiveServer();
    console.log('catalog-version-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('catalog-version-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
