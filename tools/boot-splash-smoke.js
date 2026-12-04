#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const QR_REL = 'assets/interface/qr-code.png';

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function testQrAsset() {
    const abs = path.join(ROOT, QR_REL);
    assert.ok(fs.existsSync(abs), QR_REL + ' exists');
    assert.ok(fs.statSync(abs).size > 100, QR_REL + ' is a real image');
}

function testPackageDescription() {
    const pkg = JSON.parse(read('package.json'));
    assert.ok(/ACTIVE THEATER/.test(pkg.description), 'package.json description matches product');
}

function testMarkup() {
    const html = read('index.html');
    assert.ok(/<title>ACTIVE THEATER<\/title>/.test(html), 'document title is ACTIVE THEATER');
    assert.ok(!/垂直空域/.test(html), 'index.html has no 垂直空域');
    assert.ok(/id="startup-screen"[^>]*class="is-boot"/.test(html), 'startup screen starts in is-boot');
    assert.ok(!/class="is-entering"/.test(html), 'HTML does not start in is-entering');

    const titleAt = html.indexOf('class="boot-title-en');
    const subAt = html.indexOf('class="boot-title-zh"');
    const qrAt = html.indexOf('id="boot-qr"');
    const langAt = html.indexOf('id="boot-lang"');
    const enterAt = html.indexOf('id="btn-boot-enter"');
    const catalogAt = html.indexOf('id="match-setup-title"');
    assert.ok(titleAt > 0 && /ACTIVE<br>\s*THEATER/.test(html.slice(titleAt)), 'ACTIVE THEATER splash title');
    assert.ok(subAt > titleAt && /data-i18n="boot\.subtitle"/.test(html.slice(subAt, subAt + 120)),
        'boot subtitle uses i18n under English title');
    assert.ok(qrAt > subAt, 'QR sits below the two-line title');
    assert.ok(langAt > qrAt, 'language control sits below QR');
    assert.ok(enterAt > langAt, 'Enter sits below language');
    assert.ok(catalogAt > enterAt, '目錄 catalog is after Enter');
    assert.ok(/assets\/interface\/qr-code\.png\?v=boot2/.test(html), 'QR src is qr-code.png with cache-bust');
    assert.ok(/data-lang="zh"/.test(html) && /data-lang="en"/.test(html), '中 / 英 language buttons');
    assert.ok(/href="css\/style\.css\?v=/.test(html), 'stylesheet has cache-bust');
    assert.ok(/family=Rubik\+Glitch/.test(html), 'Google Fonts loads Rubik Glitch');
    assert.ok(/boot-title-en is-cyan/.test(html) && /boot-title-en is-red/.test(html),
        'boot ACTIVE THEATER has cyan/red glitch layers');
    assert.ok(/js\/core\/locale\.js\?v=cat4-a2g2/.test(html), 'locale cache-bust cat4-a2g2');
}

function testLocaleModule() {
    const store = {};
    global.localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };
    delete require.cache[require.resolve(path.join(ROOT, 'js/core/locale.js'))];
    const locale = require(path.join(ROOT, 'js/core/locale.js'));
    assert.strictEqual(locale.PRODUCT_TITLE, 'ACTIVE THEATER');
    assert.strictEqual(locale.STORAGE_KEY, 'airArenaLocale');
    assert.strictEqual(locale.get(), 'zh', 'default locale is zh');
    assert.strictEqual(locale.t('boot.enter'), '進入');
    assert.strictEqual(locale.t('boot.subtitle'), '戰術空域');
    locale.set('en');
    assert.strictEqual(locale.get(), 'en');
    assert.strictEqual(store.airArenaLocale, 'en', 'persists en in localStorage');
    assert.strictEqual(locale.t('boot.enter'), 'ENTER');
    assert.strictEqual(locale.t('boot.subtitle'), 'Tactical Airspace');
    assert.strictEqual(locale.t('catalog.title'), 'CATALOG');
    locale.set('zh');
    assert.strictEqual(store.airArenaLocale, 'zh');
    assert.strictEqual(locale.t('catalog.title'), '目錄');
}

function testUiGating() {
    const uiSrc = read('js/view/ui.js');
    assert.ok(/function uiShowBootSplash/.test(uiSrc), 'uiShowBootSplash exists');
    assert.ok(/function uiBindBootSplashOnce/.test(uiSrc), 'boot splash binds once');
    assert.ok(/uiShowBootSplash\(\)/.test(uiSrc), 'boot splash is invoked');
    assert.ok(/uiBeginMatchOrShowSetup[\s\S]*uiShowBootSplash\(\)/.test(uiSrc), 'boot path starts on splash, not catalog');
    assert.ok(!/setTimeout\(\s*\(\)\s*=>\s*\{\s*uiShowMatchSetup\(\);\s*\},\s*1000\)/.test(uiSrc),
        'does not auto-skip into catalog after 1s');
    assert.ok(/#btn-boot-enter/.test(uiSrc), 'Enter button opens catalog');
    assert.ok(/airArenaLocale|AirArenaLocale\.set/.test(uiSrc), 'UI wires locale set');
    assert.ok(/ACTIVE THEATER/.test(uiSrc), 'UI keeps ACTIVE THEATER title');
}

function testCss() {
    const css = read('css/style.css');
    assert.ok(!/垂直空域/.test(css), 'style.css has no 垂直空域');
    assert.ok(/#startup-screen\.is-boot/.test(css), 'boot splash CSS');
    assert.ok(/#boot-qr/.test(css), 'QR image CSS');
    assert.ok(/\.boot-title-en/.test(css) && /\.boot-title-zh/.test(css), 'two-line title CSS');
    const enBlock = css.match(/\.boot-title-en \{[^}]+\}/);
    assert.ok(enBlock, 'boot-title-en rule exists');
    assert.ok(/Rubik Glitch/.test(enBlock[0]), 'boot ACTIVE THEATER uses Rubik Glitch');
    assert.ok(!/background:\s*#fff/.test(enBlock[0]) && !/color:\s*#000/.test(enBlock[0]),
        'boot title has no white plate or black Courier type');
    assert.ok(/\.boot-title-en\.is-cyan/.test(css) && /theater-glitch-cyan/.test(css),
        'boot title reuses clearance cyan/red slice jitter');
    assert.ok(/clamp\(22px,\s*5\.2vw,\s*32px\)/.test(css), '戰術空域 is enlarged');
    assert.ok(/clamp\(30px,\s*min\(12vw,\s*8vh\),\s*64px\)/.test(css), 'ACTIVE THEATER fills the splash panel');
    assert.ok(/\.boot-frame/.test(css), 'HUD boot frame');
}

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 3000 }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                resolve({ status: res.statusCode, body: buf.toString('utf8'), buf, headers: res.headers });
            });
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
        console.log('boot-splash-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/<title>ACTIVE THEATER<\/title>/.test(html.body), 'live title ACTIVE THEATER');
    assert.ok(/id="boot-qr"/.test(html.body), 'live boot QR');
    assert.ok(/id="btn-boot-enter"/.test(html.body), 'live Enter');
    assert.ok(/js\/core\/locale\.js\?v=cat4-a2g2/.test(html.body), 'live locale cache-bust');
    assert.ok(/boot-title-en/.test(html.body) && /戰術空域/.test(html.body), 'live splash has two-line title');
    assert.ok(/class="is-boot"/.test(html.body), 'live starts on boot splash');

    const qr = await httpGet(base + '/assets/interface/qr-code.png?v=boot2');
    assert.strictEqual(qr.status, 200, 'live QR image 200');
    assert.ok(qr.buf.length > 100, 'live QR has bytes');

    const locale = await httpGet(base + '/js/core/locale.js?v=cat4-a2g2');
    assert.strictEqual(locale.status, 200, 'locale.js 200');
    assert.ok(/airArenaLocale/.test(locale.body), 'live locale storage key');
    assert.ok(/ACTIVE THEATER/.test(locale.body), 'live locale product title');

    const ui = await httpGet(base + '/js/view/ui.js?v=wr2');
    assert.strictEqual(ui.status, 200, 'ui.js 200');
    assert.ok(/uiShowBootSplash/.test(ui.body), 'live ui serves boot splash');
    assert.ok(!/setTimeout\(\s*\(\)\s*=>\s*\{\s*uiShowMatchSetup\(\);\s*\},\s*1000\)/.test(ui.body),
        'live ui does not auto-skip into catalog');
    return true;
}

(async function main() {
    testQrAsset();
    testPackageDescription();
    testMarkup();
    testLocaleModule();
    testUiGating();
    testCss();
    const live = await testLiveServer();
    console.log('boot-splash-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('boot-splash-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
