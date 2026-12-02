'use strict';
/**
 * Smoke: live split per-pane camera modes + auto hold 4–7 turns.
 * Node + puppeteer against local play server.
 * Usage: node tools/split-pane-camera-smoke.js
 */
const assert = require('assert');
const puppeteer = require('puppeteer');

const PLAY = process.env.PLAY
    || 'http://127.0.0.1:8080/?lab=1&skipSetup=1&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=panecam6';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio']
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(120000);
    await page.goto(PLAY, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.AirArenaMultiView && window.GameContext), { timeout: 90000 });
    await sleep(1500);

    const out = await page.evaluate(() => {
        const mv = window.AirArenaMultiView;
        ['red', 'red2', 'blue', 'blue2'].forEach((id) => mv.open && mv.open(id));
        mv.syncOverlayLabels && mv.syncOverlayLabels();

        const btns = document.querySelectorAll('[data-pane-cam-toggle]').length;
        mv.setPaneCamMode('red', 'over_shoulder');
        mv.setPaneCamMode('blue2', 'auto');
        GameContext.state.viewPaneCamAutoHold.blue2 = 4;
        const first = mv.resolveEffectivePaneCamMode('blue2');
        const picks = [first];
        for (let i = 0; i < 4; i++) {
            mv.rerollAutoPaneCameras();
            picks.push(mv.resolveEffectivePaneCamMode('blue2'));
        }
        const holdOk = picks[0] === picks[1] && picks[1] === picks[2] && picks[2] === picks[3]
            && picks[3] !== picks[4];

        // Replay must clear buttons
        if (!GameContext.state.battleLog || !GameContext.state.battleLog.length) {
            GameContext.state.battleLog = [{
                turn: 1,
                red: { pts: [{ x: 0, y: 20, z: 0 }, { x: 0, y: 20, z: 10 }], quats: [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: 1 }], chain: [{ fire: 'none', throttle: 4 }] },
                blue: { pts: [{ x: 10, y: 20, z: 40 }, { x: 10, y: 20, z: 30 }], quats: [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: 1 }], chain: [{ fire: 'none', throttle: 4 }] },
                vfxTriggers: []
            }];
        }
        if (typeof window.battleLog === 'undefined' || !window.battleLog || !window.battleLog.length) {
            window.battleLog = GameContext.state.battleLog;
        }
        if (typeof window.enterReplayMode === 'function') window.enterReplayMode();
        mv.syncCamControls && mv.syncCamControls(true);
        const afterReplay = document.querySelectorAll('[data-pane-cam-toggle]').length;

        return {
            btns,
            redMode: mv.getPaneCamMode('red'),
            holdOk,
            afterReplay,
            replay: !!(GameContext.isReplayMode && GameContext.isReplayMode()),
            holdMin: mv.paneCamAutoHoldMin,
            holdMax: mv.paneCamAutoHoldMax
        };
    });

    assert.strictEqual(out.btns, 4, 'split should show 4 pane cam buttons');
    assert.strictEqual(out.redMode, 'over_shoulder');
    assert.strictEqual(out.holdMin, 4);
    assert.strictEqual(out.holdMax, 7);
    assert(out.holdOk, 'auto hold should keep angle for 4 ticks then switch');
    assert(out.replay, 'enterReplayMode should set replay');
    assert.strictEqual(out.afterReplay, 0, 'replay must hide pane cam buttons');

    console.log('PASS split-pane-camera-smoke', JSON.stringify(out));
    await browser.close();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
