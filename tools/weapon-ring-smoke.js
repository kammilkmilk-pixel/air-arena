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

function testOpsRingCssSize() {
    const css = read('css/style.css');
    const ops = read('js/view/ops-radial-ui.js');
    assert.ok(/#ops-radial-ring\s*\{[^}]*width:\s*600px/.test(css), 'ops radial ring width is 600px');
    assert.ok(/#ops-radial-ring\s*\{[^}]*height:\s*600px/.test(css), 'ops radial ring height is 600px');
    assert.ok(/#ops-radial-ring\s*\{[^}]*min-width:\s*600px/.test(css), 'ops radial ring min-width 600px');
    assert.ok(/\.ops-radial-ok\s*\{[^}]*width:\s*80\.17%/.test(css), 'OK chord scales with ring');
    assert.ok(/function opsRadialViewportScale/.test(ops), 'viewport-uniform ring scale');
    assert.ok(/OPS_RING_CHORD_UI_ENABLED\s*=\s*false/.test(ops), 'OK + tactical strip temporarily off');
    assert.ok(/restoreClassicPanelAfterRing/.test(ops), 'restore classic HUD when ring closes');
    assert.ok(/_classicPanelCollapsedBeforeRing/.test(ops), 'remember panel state before ring auto-collapse');
    assert.ok(/OpsRadial\.open && el\.closest\('#ghost-steer-hud'\)/.test(ops), 'ghost steer counts as ops chrome while open');
    assert.ok(!/min\(92vw,\s*446px\)/.test(css), 'removed 446px ring shrink at 720px');
    assert.ok(!/@media \(max-width: 620px\)[\s\S]*#ops-radial-ring/.test(css), 'no narrow ring box shrink');
}

function testCitymapCity1Center() {
    const map = JSON.parse(read('assets/maps/citymap.json'));
    const city1 = (map.objects || []).find((o) => o.src && String(o.src).includes('city1.glb'));
    assert.ok(city1, 'citymap must include city1.glb');
    assert.strictEqual(city1.x, 12, 'city1.x restored to map center');
    assert.strictEqual(city1.z, 21.5, 'city1.z restored to map center');
}

function testMarkup() {
    const html = read('index.html');
    assert.ok(/js\/view\/ops-radial-ui\.js\?v=wr5/.test(html), 'ops-radial cache-bust wr5');
    assert.ok(/css\/style\.css\?v=opsring-603/.test(html), 'style.css cache-bust opsring-603');
    assert.ok(/data-pylon="1"[\s\S]*data-pylon="2"[\s\S]*data-pylon="3"[\s\S]*data-pylon="4"/.test(html),
        '戰術電腦 pylons are 1–4 left to right');
}

function testToggleCutsOrangeNotGreen() {
    const src = read('js/core/state-machine.js');
    const fnAt = src.indexOf('togglePylonPower(teamId, pylonId)');
    assert.ok(fnAt > 0, 'togglePylonPower exists');
    const fn = src.slice(fnAt, fnAt + 1800);
    assert.ok(/if \(p\.state === 'powering'\)/.test(fn), 'orange/powering can be clicked');
    assert.ok(/p\.state = 'standby'/.test(fn), 'orange click cuts power to standby');
    assert.ok(/armed: 已通電/.test(fn) || /return p\.state/.test(fn), 'armed path returns current state');
    assert.ok(!/second press does not cut power/.test(fn), 'old one-way lock comment is gone');
}

function testRingOrderMatchesComputer() {
    const src = read('js/view/ops-radial-ui.js');
    assert.ok(/function pylonRingSpans/.test(src), 'shared ring span helper');
    const m = src.match(/function pylonRingSpans\(\) \{\s*return \[([\s\S]*?)\];/);
    assert.ok(m, 'pylonRingSpans returns a span table');
    const rows = [...m[1].matchAll(/\[([^,\]]+),\s*([^,\]]+),\s*(\d+)\]/g)]
        .map((r) => ({ a0: Number(r[1]), a1: Number(r[2]), id: Number(r[3]) }));
    assert.strictEqual(rows.length, 4, 'four pylon wedges');
    const byLeft = rows.slice().sort((a, b) => {
        const mid = (s) => {
            const a0 = ((s.a0 % 360) + 360) % 360;
            const a1 = ((s.a1 % 360) + 360) % 360;
            const mAng = (a0 + ((a1 - a0 + 360) % 360) / 2) % 360;
            const rad = (mAng - 90) * Math.PI / 180;
            return Math.cos(rad);
        };
        return mid(a) - mid(b);
    });
    assert.deepStrictEqual(byLeft.map((r) => r.id), [1, 2, 3, 4],
        'ring screen-left → right is pylon 1 → 4');
}

function testCopy() {
    const ui = read('js/view/ui.js');
    assert.ok(/uiTf\('sms\.pylonPowering'/.test(ui), 'orange SMS via locale');
    assert.ok(/uiTf\('sms\.pylonCut'/.test(ui), 'cut-power SMS via locale');
    assert.ok(/uiTf\('sms\.pylonArmed'/.test(ui), 'armed SMS via locale');
    const help = read('js/view/hover-help.js');
    assert.ok(/help\.pylonClick/.test(help), 'pylon hover: locale pylonClick');
    assert.ok(/help\.pylonRing/.test(help), 'pylon hover: locale pylonRing');
    assert.ok(!/而且不能中途斷電/.test(help), 'old lock-while-powering copy is gone');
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
        html = await httpGet(base + '/?v=wr5');
    } catch (err) {
        console.log('weapon-ring-smoke: :8080 not reachable (' + err.message + ') — skip live check');
        return false;
    }
    assert.strictEqual(html.status, 200, 'index.html 200');
    assert.ok(/ops-radial-ui\.js\?v=wr5/.test(html.body), 'live ops-radial wr5');
    assert.ok(/ops-radial-ui\.js\?v=wr5/.test(html.body), 'live ops-radial wr5');
    const sm = await httpGet(base + '/js/core/state-machine.js?v=wr5');
    assert.strictEqual(sm.status, 200, 'state-machine.js 200');
    assert.ok(/if \(p\.state === 'powering'\)/.test(sm.body), 'live toggle cuts orange');
    const ops = await httpGet(base + '/js/view/ops-radial-ui.js?v=wr5');
    assert.ok(/function pylonRingSpans/.test(ops.body), 'live ring spans helper');
    return true;
}

(async function main() {
    testMarkup();
    testOpsRingCssSize();
    testCitymapCity1Center();
    testToggleCutsOrangeNotGreen();
    testRingOrderMatchesComputer();
    testCopy();
    const live = await testLiveServer();
    console.log('weapon-ring-smoke: PASS' + (live ? ' (live :8080)' : ' (files only)'));
})().catch((err) => {
    console.error('weapon-ring-smoke: FAIL', err && err.message ? err.message : err);
    process.exit(1);
});
