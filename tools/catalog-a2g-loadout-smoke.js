#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(ROOT, 'js/view/ui.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const smMatch = fs.readFileSync(path.join(ROOT, 'js/core/state-machine-match.js'), 'utf8');
const sm = fs.readFileSync(path.join(ROOT, 'js/core/state-machine.js'), 'utf8');

const BUILD = 'cat4-pylon2';

assert.ok(/function uiLoadoutPresetForPylons/.test(ui), 'loadout derives from pylons');
assert.ok(/function seatPylonsHaveRocket/.test(ui), 'rocket detection on pylons');
assert.ok(/function uiSyncLoadoutFromPylons/.test(ui), 'pylon row syncs loadout');
assert.ok(!/wantsRockets/.test(ui), 'ENT must not hijack missile mode or mass-arm standby rocket nests');
assert.ok(!/match-a2g-rocket-/.test(ui), 'catalog A2G checkboxes removed');
assert.ok(!/match-a2g-row/.test(ui), 'catalog A2G row removed');
assert.ok(/match-pylon-/.test(ui), 'pylon dropdowns remain');
assert.ok(/value="rocket"/.test(ui), 'rocket option on pylons');
assert.ok(/value="bomb"/.test(ui), 'bomb option on pylons');
assert.ok(/matchLoadoutFromPylonStores/.test(smMatch), 'engage derives loadout from pylons');
assert.ok(!/primeCatalogRocketStores/.test(smMatch), 'no engage-time rocket nest prime');
assert.ok(/const hasFox =/.test(sm), 'toggleWeaponMode skips missile when no FOX pylons are mounted');
assert.ok(new RegExp(`data-catalog-build="${BUILD}"`).test(html), 'index catalog build');
assert.ok(!/match-crew-a2g-hint/.test(html), 'crew A2G hint removed');

// Functional check: matchLoadoutFromPylonStores derives AND cleanly downgrades sticky A2G presets
const fnMatch = smMatch.match(/function matchLoadoutFromPylonStores[\s\S]*?\n\}/);
assert.ok(fnMatch, 'extract matchLoadoutFromPylonStores');
const derive = vm.runInNewContext(`(${fnMatch[0]})`);
assert.strictEqual(derive(['rocket', 'fox2', 'fox2', 'fox1'], 'standard'), 'fox2-rocket');
assert.strictEqual(derive(['bomb', 'empty', 'empty', 'bomb'], 'standard'), 'strike');
assert.strictEqual(derive(['rocket', 'fox2', 'fox2', 'bomb'], 'standard'), 'strike');
assert.strictEqual(derive(['fox1', 'fox2', 'fox2', 'fox1'], 'fox2-rocket'), 'standard', 'removing rockets downgrades sticky fox2-rocket to standard');
assert.strictEqual(derive(['fox1', 'fox2', 'fox2', 'fox1'], 'strike'), 'standard', 'removing bombs downgrades sticky strike to standard');
assert.strictEqual(derive(['empty', 'empty', 'empty', 'empty'], 'strike'), 'gun-priority');
assert.strictEqual(derive(['fox2', 'fox2', 'fox2', 'fox2'], 'fox2-rocket'), 'fox2-priority');
assert.strictEqual(derive(['fox1', 'fox1', 'fox1', 'fox1'], 'fox2-rocket'), 'fox1-priority');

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
        if (j.catalogBuild && j.catalogBuild !== BUILD) {
            throw new Error(`stale play-server catalogBuild=${j.catalogBuild} (restart with tools/ensure-dev-server.ps1 -Restart)`);
        }
        const liveUi = await httpGet(base + `/js/view/ui.js?v=${BUILD}`);
        assert.ok(!/match-a2g-rocket-/.test(liveUi.body), 'live ui has no A2G checkboxes');
        assert.ok(/match-pylon-red-1-4/.test(liveUi.body) || /match-pylon-\$\{def\.id\}/.test(liveUi.body), 'live ui serves pylon pickers');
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
