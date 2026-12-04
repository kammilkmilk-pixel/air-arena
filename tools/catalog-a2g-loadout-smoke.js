#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(ROOT, 'js/view/ui.js'), 'utf8');
const locale = fs.readFileSync(path.join(ROOT, 'js/core/locale.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

assert.ok(/function uiPylonsWithA2gStores/.test(ui), 'A2G pylon mapper');
assert.ok(/function uiLoadoutPresetForPylons/.test(ui), 'loadout derives from A2G pylons');
assert.ok(/wantsRocketLoadout/.test(ui), 'ENT routes to rockets when no FOX armed');
const smMatch = fs.readFileSync(path.join(ROOT, 'js/core/state-machine-match.js'), 'utf8');
assert.ok(/matchLoadoutFromPylonStores/.test(smMatch), 'engage derives loadout from pylons');
assert.ok(/primeCatalogRocketStores/.test(smMatch), 'rocket nests armed on engage');
assert.ok(/match-a2g-rocket-/.test(ui) && /match-a2g-bomb-/.test(ui), 'catalog A2G toggles');
assert.ok(/\$\{a2gRow\}/.test(ui) && ui.indexOf('${a2gRow}') < ui.indexOf('match-pylon-row'), 'A2G row before pylons');
assert.ok(/catalog\.a2gRocket/.test(locale) && /多管火箭/.test(locale), 'zh rocket label');
assert.ok(/catalog\.a2gSeatHint/.test(locale), 'seat hint');
assert.ok(/catalog\.a2gBomb/.test(locale), 'bomb label');
assert.ok(/\.match-a2g-row/.test(css), 'A2G row CSS');
assert.ok(/data-catalog-build="cat4-a2g3"/.test(html), 'index catalog build');

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 3000 }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

(async function main() {
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        const health = await httpGet(base + '/health');
        assert.strictEqual(health.status, 200, 'health 200');
        const j = JSON.parse(health.body);
        if (j.catalogBuild && j.catalogBuild !== 'cat4-a2g3') {
            throw new Error(`stale play-server catalogBuild=${j.catalogBuild} (restart with tools/ensure-dev-server.ps1 -Restart)`);
        }
        const liveUi = await httpGet(base + '/js/view/ui.js?v=cat4-a2g2');
        assert.ok(/match-a2g-rocket-/.test(liveUi.body), 'live ui serves A2G markup');
    } catch (err) {
        if (String(err.message || err).indexOf('ECONNREFUSED') >= 0
            || String(err.message || err).indexOf('timeout') >= 0) {
            console.log('catalog-a2g-loadout-smoke: PASS (files only; :8080 skipped)');
            return;
        }
        throw err;
    }
    console.log('catalog-a2g-loadout-smoke: PASS (live :8080)');
})().catch((err) => {
    console.error('catalog-a2g-loadout-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});