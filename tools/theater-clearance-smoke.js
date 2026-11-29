#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED = 'AIRSPACE CLEARANCE GRANTED\nENTER THE THEATER';

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function testMarkup() {
    const html = read('index.html');
    assert.ok(/<title>ACTIVE THEATER<\/title>/.test(html), 'document title stays ACTIVE THEATER');
    assert.ok(/id="theater-clearance"/.test(html), 'theater-clearance overlay exists');
    assert.ok(/id="theater-clearance-text"/.test(html), 'typewriter text node exists');
    assert.ok(/id="theater-clearance-cyan"/.test(html) && /id="theater-clearance-red"/.test(html),
        'chromatic glitch layers exist');
    assert.ok(/family=Rubik\+Glitch/.test(html), 'Google Fonts loads Rubik Glitch');
    assert.ok(/id="boot-splash"/.test(html) && /id="btn-boot-enter"/.test(html), 'boot splash kept');
    assert.ok(/id="catalog-play-mode"/.test(html), 'catalog play-mode tabs kept');
    assert.ok(/js\/view\/hud\.js\?v=gun1/.test(html), 'GUN reticle cache-bust unchanged');
    assert.ok(/js\/view\/theater-clearance\.js\?v=clear6/.test(html), 'theater-clearance cache-bust clear6');
    assert.ok(/js\/view\/ui\.js\?v=clear1/.test(html), 'ui cache-bust clear1');
    assert.ok(/css\/style\.css\?v=clear6/.test(html), 'style cache-bust clear6');
    const overlayAt = html.indexOf('id="theater-clearance"');
    const splashAt = html.indexOf('id="boot-splash"');
    const catalogAt = html.indexOf('id="match-setup-title"');
    assert.ok(overlayAt > splashAt && overlayAt > catalogAt, 'typewriter overlay is not on boot/catalog markup');
}

function testScript() {
    const src = read('js/view/theater-clearance.js');
    assert.ok(src.indexOf("AIRSPACE CLEARANCE GRANTED\\nENTER THE THEATER") >= 0,
        'exact two-line clearance text');
    const quoted = src.match(/const TEXT = '([^']*)'/);
    assert.ok(quoted, 'TEXT constant');
    const text = quoted[1].replace(/\\n/g, '\n');
    assert.strictEqual(text, EXPECTED, 'TEXT matches both lines with no periods or indent');
    const lines = text.split('\n');
    assert.strictEqual(lines[0], 'AIRSPACE CLEARANCE GRANTED');
    assert.strictEqual(lines[1], 'ENTER THE THEATER');
    assert.ok(!/\./.test(text), 'no periods');
    assert.strictEqual((lines[1].match(/^ */) || [''])[0].length, 0, 'second line has no leading spaces');
    assert.ok(/TYPE_MS = 2000/.test(src), 'types both lines in 2s');
    assert.ok(/HOLD_MS = 2000/.test(src), 'holds full text 2s');
    assert.ok(/FADE_MS = 1000/.test(src), 'fades out in 1s');
    assert.ok(/function startFade/.test(src) && /FADE_MS/.test(src), 'fade-out then clear');
    const css = read('css/style.css');
    const overlayCss = css.slice(css.indexOf('#theater-clearance'));
    assert.ok(/pointer-events:\s*none/.test(overlayCss), 'overlay does not capture clicks');
    assert.ok(/align-items:\s*center/.test(overlayCss) && /justify-content:\s*center/.test(overlayCss),
        'block is centered on the battlefield');
    assert.ok(/text-align:\s*center/.test(overlayCss), 'lines are centered');
    assert.ok(/Rubik Glitch/.test(overlayCss), 'uses Rubik Glitch');
    assert.ok(/theater-glitch-cyan/.test(overlayCss) && /clip-path/.test(overlayCss),
        'chromatic slice jitter');
    assert.ok(/transition:\s*opacity\s+1s/.test(overlayCss), '1s fade-out');
    assert.ok(/AirArenaTheaterClearance/.test(src), 'AirArena* id');
    assert.ok(/AirArenaBatchRun/.test(src), 'batch matches skip the player intro');
}

function testWiring() {
    const ui = read('js/view/ui.js');
    assert.ok(/function uiPlayTheaterClearanceOnEntry/.test(ui), 'entry helper exists');
    assert.ok(/uiDismissStartupScreen[\s\S]*uiPlayTheaterClearanceOnEntry\(\)/.test(ui),
        'plays after startup screen leaves');
    assert.ok(/uiShowBootSplash\(\)/.test(ui), 'boot splash still gates 目錄');
    assert.ok(/function uiSetCatalogPlayMode/.test(ui), 'catalog modes untouched');
    const hud = read('js/view/hud.js');
    assert.ok(/name = 'GUN'/.test(hud), 'aiming-ring GUN label untouched');
    assert.ok(!/name = '準星'/.test(hud), 'GUN was not reverted');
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
        html = await httpGet(base + '/?v=clear6');
    } catch (err) {
        console.log('theater-clearance-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/id="theater-clearance"/.test(html.body), 'live overlay');
    assert.ok(/js\/view\/theater-clearance\.js\?v=clear6/.test(html.body), 'live clearance cache-bust');
    assert.ok(/family=Rubik\+Glitch/.test(html.body), 'live HTML loads Rubik Glitch');
    assert.ok(/js\/view\/hud\.js\?v=gun1/.test(html.body), 'live GUN cache-bust kept');
    const js = await httpGet(base + '/js/view/theater-clearance.js?v=clear6');
    assert.strictEqual(js.status, 200, 'theater-clearance.js 200');
    assert.ok(js.body.indexOf('AIRSPACE CLEARANCE GRANTED\\nENTER THE THEATER') >= 0, 'live serves both lines');
    assert.ok(!/GRANTED\./.test(js.body) && !/THEATER\./.test(js.body), 'live has no periods');
    return true;
}

(async function main() {
    testMarkup();
    testScript();
    testWiring();
    const live = await testLiveServer();
    console.log('theater-clearance-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('theater-clearance-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
