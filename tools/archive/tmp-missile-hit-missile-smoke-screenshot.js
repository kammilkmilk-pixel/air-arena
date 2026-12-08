'use strict';
/**
 * Capture FOX-2 airframe-hit stills showing BOTH fireball and missilePos smoke.
 * Do not commit.
 * Usage: node tools/tmp-missile-hit-missile-smoke-screenshot.js
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const OUT_DIR = process.env.OUT_DIR
    || path.join(process.env.LOCALAPPDATA, 'Cursor', 'AgentStores', 'cursor_agent_stores',
        'bc-88103e04-7276-4e99-a9f8-2483c56ff46c', 'files', 'media');
const PLAY = process.env.PLAY
    || 'http://127.0.0.1:8080/?lab=1&skipSetup=1&mode=1v1&arena=blank&loadout=fox2-priority&sep=90&alt=80&spawnFacing=chase&brains=test_01&maxTurns=12&batchFast=0&v=msmoke3';

function probeHit() {
    const st = window.GameContext && window.GameContext.state;
    if (!st) return null;
    const logs = Array.isArray(st.battleLog) ? st.battleLog : [];
    const log = logs.length ? logs[logs.length - 1] : null;
    const trigs = log && Array.isArray(log.vfxTriggers) ? log.vfxTriggers : [];
    const liveHit = (st.isAnimating && trigs.find((t) => t && t.type === 'missile_hit')) || null;
    let histHits = 0;
    for (let i = 0; i < logs.length; i++) {
        const ts = logs[i] && logs[i].vfxTriggers;
        if (!Array.isArray(ts)) continue;
        if (ts.some((t) => t && t.type === 'missile_hit')) histHits++;
    }
    const hit = liveHit || (function findHist() {
        for (let i = logs.length - 1; i >= 0; i--) {
            const ts = logs[i] && logs[i].vfxTriggers;
            if (!Array.isArray(ts)) continue;
            const h = ts.find((t) => t && t.type === 'missile_hit');
            if (h) return h;
        }
        return null;
    }());
    if (!hit) {
        return {
            turn: st.currentTurn,
            anim: !!st.isAnimating,
            nTrig: trigs.length,
            types: trigs.map((t) => t && t.type).filter(Boolean).slice(0, 12),
            nLog: logs.length,
            histHits
        };
    }
    const mp = hit.missilePos || null;
    const pos = hit.pos || null;
    const victimId = hit.victimId || null;
    const hitStep = Number(hit.step);
    const track = Number(st.animProgress) || 0;
    const age = Number.isFinite(hitStep) ? (track * 100) - hitStep : null;
    let dist = null;
    if (mp && pos) {
        const dx = (mp.x || 0) - (pos.x || 0);
        const dy = (mp.y || 0) - (pos.y || 0);
        const dz = (mp.z || 0) - (pos.z || 0);
        dist = Math.hypot(dx, dy, dz);
    }
    let tinted = 0;
    let fireball = false;
    let flash = false;
    try {
        const three = window.GameContext && window.GameContext.three;
        const scene = (three && three.scene) || window.scene;
        if (scene) {
            const glow = scene.getObjectByName && scene.getObjectByName('missileHitFireball');
            const fl = scene.getObjectByName && scene.getObjectByName('missileHitFlash');
            fireball = !!(glow && glow.visible);
            flash = !!(fl && fl.visible);
            scene.traverse((obj) => {
                if (!obj || !obj.visible || !obj.material || !obj.material.color) return;
                if (!obj.material.transparent) return;
                const c = obj.material.color;
                const r = c.r != null ? c.r : 1;
                const g = c.g != null ? c.g : 1;
                const b = c.b != null ? c.b : 1;
                const op = obj.material.opacity;
                if (r < 0.18 && g < 0.18 && b < 0.18 && op > 0.2) tinted++;
            });
        }
    } catch (e) { /* ignore */ }
    const dual = !!(fireball && tinted > 0);
    return {
        turn: st.currentTurn,
        anim: !!st.isAnimating,
        live: !!(liveHit && st.isAnimating),
        track,
        age,
        hasMissilePos: !!mp,
        dist,
        mp,
        pos,
        victimId,
        hitStep: Number.isFinite(hitStep) ? hitStep : null,
        tinted,
        fireball,
        flash,
        dual,
        histHits
    };
}

function parkOnFuse(info) {
    const st = window.GameContext && window.GameContext.state;
    if (!st) return { ok: false, why: 'no-state' };
    st.cameraSoftFollow = false;
    st.cameraFollowOverrideId = null;
    st.cameraZoomUntil = 0;
    st.cameraZoomToken = (st.cameraZoomToken || 0) + 1;

    let hideStyle = document.getElementById('aa-screenshot-hide');
    if (!hideStyle) {
        hideStyle = document.createElement('style');
        hideStyle.id = 'aa-screenshot-hide';
        hideStyle.textContent = [
            '#ui-wrapper, #combat-hud-mobile, #btn-ops-panel-toggle, #phase-banner, #theater-clearance,',
            '#startup-screen, #sensor-panel, #dynamic-hud, #replay-control-bar, #stall-screen,',
            '#wingman-order-hud, #arena-mode-panel, #ai-debug-panel, #temp-score-panel,',
            '#ghost-steer-hud, #ops-weapon-detail, #radio-hud, #ops-radial-root,',
            '#alt-label-red, #alt-label-red2, #alt-label-blue, #alt-label-blue2, #alt-label-ghost,',
            '#replay-tag-red, #replay-tag-blue, #combat-lock-screen, #lcos-overlay, #tactical-computer-module',
            '{ display: none !important; visibility: hidden !important; opacity: 0 !important; }'
        ].join(' ');
        document.head.appendChild(hideStyle);
    }

    const mp = info && info.mp;
    const pos = info && info.pos;
    if (!mp && !pos) return { ok: false, why: 'no-pos' };
    const look = {
        x: ((mp && mp.x) || (pos && pos.x) || 0) * 0.55 + ((pos && pos.x) || (mp && mp.x) || 0) * 0.45,
        y: ((mp && mp.y) || (pos && pos.y) || 0) * 0.55 + ((pos && pos.y) || (mp && mp.y) || 0) * 0.45,
        z: ((mp && mp.z) || (pos && pos.z) || 0) * 0.55 + ((pos && pos.z) || (mp && mp.z) || 0) * 0.45
    };
    const three = window.GameContext.three;
    const cam = (three && three.camera) || window.camera;
    if (!cam) return { ok: false, why: 'no-cam' };
    const cx = look.x + 3.8;
    const cy = look.y + 1.15;
    const cz = look.z + 4.6;
    cam.position.set(cx, cy, cz);
    if (cam.up && cam.up.set) cam.up.set(0, 1, 0);
    if (cam.lookAt) cam.lookAt(look.x, look.y + 0.05, look.z);
    const ctl = three && three.controls;
    if (ctl && ctl.target && ctl.target.set) {
        ctl.target.set(look.x, look.y + 0.05, look.z);
        if (typeof ctl.update === 'function') ctl.update();
    }
    return { ok: true, look, cam: { x: cx, y: cy, z: cz } };
}

(async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio']
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(120000);
    await page.setViewport({ width: 1280, height: 720 });
    console.log('open', PLAY);
    await page.goto(PLAY, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.GameContext && window.GameContext.state), { timeout: 60000 });

    const deadline = Date.now() + 180000;
    let hitInfo = null;
    while (Date.now() < deadline) {
        hitInfo = await page.evaluate(probeHit);
        const age = hitInfo && Number(hitInfo.age);
        // Capture while fireball (life 22) and smoke are both on: age 3–12.
        if (hitInfo && hitInfo.live && hitInfo.hasMissilePos && Number.isFinite(age) && age >= 3 && age <= 12) {
            break;
        }
        hitInfo = (hitInfo && hitInfo.live && hitInfo.hasMissilePos) ? hitInfo : hitInfo;
        await new Promise((r) => setTimeout(r, 30));
    }
    if (!hitInfo || !hitInfo.hasMissilePos) {
        console.log('NO HIT', JSON.stringify(hitInfo));
        await page.screenshot({ path: path.join(OUT_DIR, 'missile-hit-missile-smoke-miss.png') });
        await browser.close();
        process.exit(2);
    }
    console.log('HIT', JSON.stringify(hitInfo));

    const park = await page.evaluate(parkOnFuse, hitInfo);
    console.log('PARK', JSON.stringify(park));

    const canvas = await page.$('canvas');
    const frames = [];
    for (let i = 0; i < 10; i++) {
        await page.evaluate(parkOnFuse, hitInfo);
        await new Promise((r) => setTimeout(r, 50));
        const info = await page.evaluate(probeHit);
        const file = path.join(OUT_DIR, `missile-hit-missile-smoke-f${String(i).padStart(2, '0')}.png`);
        if (canvas) await canvas.screenshot({ path: file });
        else await page.screenshot({ path: file });
        frames.push({ file, info });
        console.log('frame', i, JSON.stringify(info));
    }
    const duals = frames.filter((f) => f.info && f.info.dual);
    const withFire = frames.filter((f) => f.info && f.info.fireball && f.info.tinted > 0);
    const pick = duals[0] || withFire[0] || frames[0];
    const dest = path.join(OUT_DIR, 'missile-hit-missile-smoke.png');
    fs.copyFileSync(pick.file, dest);
    console.log('picked', pick.file, '->', dest, 'dual', !!(pick.info && pick.info.dual));
    await browser.close();
    if (!(pick.info && pick.info.dual)) process.exit(3);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
