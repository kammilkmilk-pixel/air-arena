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
    assert.ok(/<title>ACTIVE THEATER<\/title>/.test(html), 'document title stays ACTIVE THEATER');
    const titleAt = html.indexOf('id="match-setup-title"');
    const versionAt = html.indexOf('id="match-setup-version"');
    const playAt = html.indexOf('id="catalog-play-mode"');
    const challengeAt = html.indexOf('id="catalog-challenge-section"');
    assert.ok(titleAt > 0, '目錄 title present');
    assert.ok(versionAt > titleAt, 'version sits under 目錄');
    assert.ok(playAt > versionAt, 'PVP/PVE/測試 tabs sit under version');
    assert.ok(challengeAt > playAt, 'challenge section sits after mode tabs');
    assert.ok(/data-play-mode="pvp"/.test(html) && /data-play-mode="pve"/.test(html)
        && /data-play-mode="coop"[^>]*\bhidden\b/.test(html), 'co-op tab present but hidden');
    assert.ok(/data-play-mode="lab"/.test(html), 'lab tab present');
    assert.ok(/data-i18n="catalog.playModePvp"/.test(html) && />PVP</.test(html), 'PVP label');
    assert.ok(/data-i18n="catalog.playModePve"/.test(html) && />PVE</.test(html), 'PVE label');
    assert.ok(/data-i18n="catalog.playModeLab"/.test(html) && />測試</.test(html), '測試 label');
    assert.ok(/data-catalog-modes="pve"/.test(html) && /id="catalog-challenge-section"/.test(html),
        'challenge list is PVE-only');
    assert.ok(/id="catalog-net-block"[^>]*data-catalog-modes="[^"]*pvp[^"]*coop/.test(html)
        || /data-catalog-modes="pvp coop"/.test(html),
        'netplay block is PVP + coop');
    assert.ok(/id="btn-match-host"/.test(html) && /id="btn-match-engage"/.test(html),
        'host + ENGAGE still exist');
    assert.ok(/id="boot-qr"/.test(html) && /id="btn-boot-enter"/.test(html), 'boot splash kept');
    assert.ok(/js\/core\/locale\.js\?v=cat4-a2g2/.test(html), 'locale cache-bust cat4-a2g2');
    assert.ok(/js\/view\/ui\.js\?v=cat4-pylon2/.test(html), 'ui cache-bust cat4-pylon2');
    assert.ok(/data-catalog-build="cat4-pylon2"/.test(html), 'catalog build marker');
    assert.ok(!/match-crew-a2g-hint/.test(html), 'crew A2G hint removed');
    assert.ok(!/id="match-spawn-alt"/.test(html), 'catalog spawn altitude picker removed');
    assert.ok(!/id="match-spawn-sep"/.test(html), 'catalog spawn separation picker removed');
    assert.ok(/js\/core\/match-challenges\.js\?v=modes2/.test(html), 'challenges cache-bust modes2');
}

function testLocale() {
    const store = {};
    global.localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };
    delete require.cache[require.resolve(path.join(ROOT, 'js/core/locale.js'))];
    const locale = require(path.join(ROOT, 'js/core/locale.js'));
    assert.strictEqual(locale.get(), 'zh', 'default locale is zh');
    assert.strictEqual(locale.t('catalog.playModePvp'), 'PVP');
    assert.strictEqual(locale.t('catalog.playModePve'), 'PVE');
    assert.strictEqual(locale.t('catalog.playModeLab'), '測試');
    assert.ok(locale.t('catalog.hintPve1v1').length > 8, 'PVE catalog hint zh');
    assert.ok(locale.t('catalog.hintPvp1v1').length > 8, 'PVP catalog hint zh');
    locale.set('en');
    assert.strictEqual(locale.t('catalog.playModePvp'), 'PVP');
    assert.strictEqual(locale.t('catalog.playModePve'), 'PVE');
    assert.strictEqual(locale.t('catalog.playModeLab'), 'Lab');
    assert.strictEqual(locale.t('catalog.title'), 'CATALOG');
    locale.set('zh');
    assert.strictEqual(locale.t('catalog.title'), '目錄');
    assert.strictEqual(locale.PRODUCT_TITLE, 'ACTIVE THEATER');
}

function testChallenges() {
    delete require.cache[require.resolve(path.join(ROOT, 'js/core/match-challenges.js'))];
    const ch = require(path.join(ROOT, 'js/core/match-challenges.js'));
    const pve = ch.listForPlayMode('pve').map((c) => c.id);
    const lab = ch.listForPlayMode('lab').map((c) => c.id);
    const pvp = ch.listForPlayMode('pvp').map((c) => c.id);
    assert.deepStrictEqual(pve, ['skirmish', 'city-1v1', 'city-2v2', 'survive-t80']);
    const coop = ch.listForPlayMode('coop').map((c) => c.id);
    assert.deepStrictEqual(coop, ['coop-2v2']);
    assert.deepStrictEqual(lab, ['lab']);
    assert.deepStrictEqual(pvp, []);
    assert.ok(ch.list().some((c) => c.id === 'lab'), '測試 challenge is not dropped from the catalog');
}

function testCoopWiring() {
    const html = read('index.html');
    const ui = read('js/view/ui.js');
    const ha = read('js/core/host-authority.js');
    const ctx = read('js/core/context.js');
    assert.ok(/id="catalog-coop-layout-section"/.test(html), 'co-op layout section');
    assert.ok(/data-coop-layout="wing"/.test(html) && /data-coop-layout="duo"/.test(html), 'co-op layouts');
    assert.ok(/function uiMirrorCoopDuoAiLoadout/.test(ui), 'duo AI mirror helper');
    assert.ok(/function applyCoopNetplaySeats/.test(ha), 'co-op netplay seat map');
    assert.ok(/base\.coop =/.test(ctx), 'matchConfig.coop persisted');
    assert.ok(/cfg && cfg\.coop && cfg\.coopLayout === 'duo'/.test(ctx), 'duo hostile/ally rules');
}

function testUiAndCss() {
    const ui = read('js/view/ui.js');
    const css = read('css/style.css');
    assert.ok(/function uiSetCatalogPlayMode/.test(ui), 'mode switcher exists');
    assert.ok(/function uiApplyCatalogPlayMode/.test(ui), 'play-mode chrome apply exists');
    assert.ok(/function uiCatalogVisibleSeatDefs/.test(ui), 'PVP/PVE seat filter exists');
    assert.ok(/function uiMirrorPveEnemyLoadout/.test(ui), 'PVE enemy loadout mirror exists');
    assert.ok(/function uiIsCoopCatalog/.test(ui), 'co-op catalog helper exists');
    assert.ok(/function uiAllowedCatalogMapIds/.test(ui), 'catalog map rule filter exists');
    assert.ok(/'citymap',\s*'nyc_theater',\s*'open-sky'/.test(ui), 'standard combat keeps only citymap/nyc_theater/open-sky');
    assert.ok(/const showControlSelect = true;/.test(ui), 'AI/Human control select enabled across all catalog modes');
    assert.ok(/spawnAltitude:\s*60/.test(ui) && /spawnSeparation:\s*200/.test(ui), 'catalog default spawn fixed to 60m / 200m');
    const ctx = read('js/core/context.js');
    assert.ok(/spawnAltitude:\s*60/.test(ctx) && /spawnSeparation:\s*200/.test(ctx), 'context default spawn fixed to 60m / 200m');
    assert.ok(/function uiCoopCatalogExposed/.test(ui), 'co-op catalog exposure gate');
    assert.ok(/data-coop-catalog-exposed/.test(css), 'co-op tab hidden via CSS when not exposed');
    assert.ok(/listForPlayMode/.test(ui), 'challenge select filters by play mode');
    assert.ok(/uiShowBootSplash\(\)/.test(ui), 'boot splash still gates 目錄');
    assert.ok(/CONFIG\.getDisplayVersion/.test(ui), 'version still from CONFIG');
    assert.ok(/#startup-screen\[data-play-mode="pvp"\]/.test(css), 'CSS hides non-PVP items');
    assert.ok(/#startup-screen\[data-play-mode="pve"\]/.test(css), 'CSS hides non-PVE items');
    assert.ok(/#startup-screen\[data-play-mode="coop"\]/.test(css), 'CSS hides non-coop items');
    assert.ok(/#startup-screen\[data-play-mode="lab"\]/.test(css), 'CSS hides non-測試 items');
    assert.ok(/\.catalog-play-mode-btn/.test(css), 'mode tab CSS');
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
        console.log('catalog-modes-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/id="catalog-play-mode"/.test(html.body), 'live HTML has play-mode tabs');
    assert.ok(/id="match-setup-version"/.test(html.body), 'live HTML has version slot');
    assert.ok(/id="btn-boot-enter"/.test(html.body), 'live HTML still has Enter');
    assert.ok(/js\/view\/ui\.js\?v=cat4-pylon2/.test(html.body), 'live ui cache-bust cat4-pylon2');
    assert.ok(/data-catalog-build="cat4-pylon2"/.test(html.body), 'live catalog build marker');

    const ui = await httpGet(base + '/js/view/ui.js?v=cat4-pylon2');
    assert.strictEqual(ui.status, 200, 'ui.js 200');
    assert.ok(/uiSetCatalogPlayMode/.test(ui.body), 'live ui serves mode switcher');
    assert.ok(/match-pylon-/.test(ui.body), 'live ui has pylon pickers');

    const locale = await httpGet(base + '/js/core/locale.js?v=cat4-a2g2');
    assert.strictEqual(locale.status, 200, 'locale.js 200');
    assert.ok(/catalog\.playModeLab/.test(locale.body), 'live locale has 測試/Lab keys');
    return true;
}

(async function main() {
    testMarkup();
    testLocale();
    testChallenges();
    testCoopWiring();
    testUiAndCss();
    const live = await testLiveServer();
    console.log('catalog-modes-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('catalog-modes-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
