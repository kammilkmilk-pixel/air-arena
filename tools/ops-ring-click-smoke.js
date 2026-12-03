'use strict';
/**
 * Repro: ops ring outside-close vs ghost-steer / classic panel collapse.
 * Usage: node tools/ops-ring-click-smoke.js
 */
const assert = require('assert');
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const LAB = `${BASE}/?lab=1&skipSetup=1&batchFast=0&autoExport=0&mode=2v2&arena=dense-urban&map=citymap&brains=test_01`;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
    const browser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--mute-audio', '--ignore-gpu-blocklist']
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(120000);

    await page.goto(LAB, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.AirArenaOpsRadial && window.GameContext), { timeout: 90000 });
    await sleep(1500);

    await page.evaluate(() => {
        try { localStorage.setItem('airarena.opsPanelCollapsed', '0'); } catch (_) { /* ignore */ }
        if (typeof selectTeam === 'function') selectTeam('red');
        window.AirArenaOpsRadial.toggle('red', 'aircraft');
        const hud = document.getElementById('ghost-steer-hud');
        if (hud) {
            hud.hidden = false;
            hud.classList.add('is-visible');
            hud.style.left = `${window.innerWidth * 0.5}px`;
            hud.style.top = `${window.innerHeight * 0.45}px`;
        }
    });
    await sleep(400);

    const afterOpen = await page.evaluate(() => ({
        ringOpen: window.AirArenaOpsRadial.isOpen(),
        panelCollapsed: document.getElementById('ui-wrapper')?.classList.contains('is-ops-collapsed'),
        ghostVisible: !document.getElementById('ghost-steer-hud')?.hidden
    }));
    assert.strictEqual(afterOpen.ringOpen, true, 'ring should open');
    assert.strictEqual(afterOpen.panelCollapsed, true, 'ring open collapses classic panel');

    const ghostClick = await page.evaluate(async () => {
        await new Promise((r) => setTimeout(r, 350));
        const grab = document.getElementById('ghost-grab-hit');
        const hud = document.getElementById('ghost-steer-hud');
        if (!grab || !hud) return { ok: false, reason: 'no ghost grab' };
        const r = grab.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true });
        grab.dispatchEvent(down);
        return {
            ok: true,
            ringOpenAfter: window.AirArenaOpsRadial.isOpen()
        };
    });
    assert(ghostClick.ok, ghostClick.reason || 'ghost click');

    await page.evaluate(() => window.AirArenaOpsRadial.open(false));
    await sleep(200);
    const afterClose = await page.evaluate(() => ({
        ringOpen: window.AirArenaOpsRadial.isOpen(),
        panelCollapsed: document.getElementById('ui-wrapper')?.classList.contains('is-ops-collapsed')
    }));

    console.log('ops-ring-click-smoke trace', JSON.stringify({ ghostClick, afterClose }));

    assert.strictEqual(ghostClick.ringOpenAfter, true, 'ghost steer pointerdown must not dismiss the ops ring');
    assert.strictEqual(afterClose.ringOpen, false);
    assert.strictEqual(afterClose.panelCollapsed, false, 'closing ring should restore classic panel pref');

    console.log('PASS ops-ring-click-smoke');
    await browser.close();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});