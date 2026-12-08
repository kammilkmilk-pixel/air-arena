'use strict';
/**
 * Playtest: per-pane BR camera buttons + clickable mode chips.
 * Do not commit. Usage: node tools/tmp-split-pane-camera-picker-playtest.js
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const OUT_DIR = process.env.OUT_DIR
    || path.join(process.env.LOCALAPPDATA, 'Cursor', 'AgentStores', 'cursor_agent_stores',
        'bc-88103e04-7276-4e99-a9f8-2483c56ff46c', 'files', 'media');
const PLAY = process.env.PLAY
    || 'http://127.0.0.1:8080/?lab=1&skipSetup=1&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=panecam2';
const REPORT = path.join(OUT_DIR, '..', 'docs', 'split-pane-camera-picker.md');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio', '--window-size=1400,900']
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(120000);
    await page.setViewport({ width: 1400, height: 900 });
    const logs = [];
    page.on('console', (m) => {
        if (m.type() === 'error') logs.push(['err', m.text()]);
    });
    page.on('pageerror', (e) => logs.push(['pageerror', String(e && e.message || e)]));

    console.log('open', PLAY);
    await page.goto(PLAY, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.GameContext && window.GameContext.state && window.AirArenaMultiView), { timeout: 90000 });
    await sleep(2500);

    const boot = await page.evaluate(() => {
        const mv = window.AirArenaMultiView;
        const ids = ['red', 'red2', 'blue', 'blue2'];
        for (let i = 0; i < ids.length; i++) {
            if (mv.open) mv.open(ids[i]);
        }
        if (mv.syncOverlayLabels) mv.syncOverlayLabels();
        const btns = Array.from(document.querySelectorAll('[data-pane-cam-toggle]')).map((b) => ({
            id: b.getAttribute('data-pane-cam-toggle'),
            text: (b.innerText || b.textContent || '').trim()
        }));
        const shared = document.getElementById('multi-view-cam-picker');
        return {
            openIds: mv.getOpenIds ? mv.getOpenIds() : [],
            isSplit: !!(mv.isSplit && mv.isSplit()),
            paneBtnCount: btns.length,
            paneBtns: btns,
            sharedPickerGone: !shared,
            defaultModes: ids.map((id) => ({ id, mode: mv.getPaneCamMode(id) }))
        };
    });
    console.log('BOOT', JSON.stringify(boot));
    await page.screenshot({ path: path.join(OUT_DIR, 'pane-cam-01-split-default.png'), fullPage: false });

    // Open RED pane menu via its own BR button
    const opened = await page.evaluate(() => {
        const btn = document.querySelector('[data-pane-cam-toggle="red"]');
        if (btn) btn.click();
        const menu = document.querySelector('[data-pane-cam-menu="red"]');
        const chips = menu ? menu.querySelectorAll('[data-pane-cam-set]').length : 0;
        const paneBtns = document.querySelectorAll('[data-pane-cam-toggle]').length;
        return { open: !!menu, chips, paneBtns };
    });
    console.log('OPEN_RED', JSON.stringify(opened));
    await sleep(350);
    await page.screenshot({ path: path.join(OUT_DIR, 'pane-cam-02-picker-open.png'), fullPage: false });

    // Click 越肩 chip for red — must stick after several frames (DOM not destroyed)
    const switched = await page.evaluate(async () => {
        const mv = window.AirArenaMultiView;
        const chip = document.querySelector('[data-pane-cam-menu="red"] [data-pane-cam-set="over_shoulder"]');
        if (chip) chip.click();
        // Wait a few animation frames to ensure soft-sync doesn't wipe the mode
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => setTimeout(r, 120));
        const mode = mv.getPaneCamMode('red');
        const btn = document.querySelector('[data-pane-cam-toggle="red"]');
        const active = document.querySelector('[data-pane-cam-menu="red"] [data-pane-cam-set="over_shoulder"]');
        return {
            mode,
            btnText: btn ? (btn.innerText || '').trim() : '',
            chipActive: !!(active && active.classList.contains('is-active')),
            menuStillOpen: !!document.querySelector('[data-pane-cam-menu="red"]')
        };
    });
    console.log('SWITCH_RED', JSON.stringify(switched));
    await sleep(250);
    await page.screenshot({ path: path.join(OUT_DIR, 'pane-cam-03-modes-mixed.png'), fullPage: false });

    // Open blue2 and set flyby via UI
    const multi = await page.evaluate(async () => {
        const mv = window.AirArenaMultiView;
        const b2 = document.querySelector('[data-pane-cam-toggle="blue2"]');
        if (b2) b2.click();
        await new Promise((r) => setTimeout(r, 40));
        const chip = document.querySelector('[data-pane-cam-menu="blue2"] [data-pane-cam-set="flyby_hero"]');
        if (chip) chip.click();
        await new Promise((r) => setTimeout(r, 80));
        // Also set red2 via API while UI stays for blue2
        mv.setPaneCamMode('red2', 'chase_cinematic');
        mv.setPaneCamMode('blue', 'auto');
        if (mv.updateCameras) mv.updateCameras();
        if (mv.syncOverlayLabels) mv.syncOverlayLabels();
        return {
            red: mv.getPaneCamMode('red'),
            red2: mv.getPaneCamMode('red2'),
            blue: mv.getPaneCamMode('blue'),
            blue2: mv.getPaneCamMode('blue2'),
            paneBtnCount: document.querySelectorAll('[data-pane-cam-toggle]').length,
            labels: Array.from(document.querySelectorAll('[data-pane-cam-toggle]')).map((el) => ({
                id: el.getAttribute('data-pane-cam-toggle'),
                text: (el.innerText || '').trim()
            }))
        };
    });
    console.log('MULTI', JSON.stringify(multi));
    await sleep(300);
    await page.screenshot({ path: path.join(OUT_DIR, 'pane-cam-04-cycle-red.png'), fullPage: false });

    // Stability: after 20 frames, red mode still over_shoulder
    const stable = await page.evaluate(async () => {
        const mv = window.AirArenaMultiView;
        for (let i = 0; i < 20; i++) {
            if (mv.syncOverlayLabels) mv.syncOverlayLabels();
            await new Promise((r) => requestAnimationFrame(r));
        }
        return {
            red: mv.getPaneCamMode('red'),
            blue2: mv.getPaneCamMode('blue2'),
            btnCount: document.querySelectorAll('[data-pane-cam-toggle]').length
        };
    });
    console.log('STABLE', JSON.stringify(stable));

    const pass = !!(
        boot.isSplit
        && boot.paneBtnCount === 4
        && boot.sharedPickerGone
        && opened.open
        && opened.chips === 5
        && switched.mode === 'over_shoulder'
        && switched.chipActive
        && multi.blue2 === 'flyby_hero'
        && multi.red === 'over_shoulder'
        && stable.red === 'over_shoulder'
        && stable.blue2 === 'flyby_hero'
        && stable.btnCount === 4
    );

    const md = [];
    md.push('---');
    md.push('cursor:');
    md.push('  subagentId: "bc-dbe73faf-04cf-5781-b5c9-6c72ce195d5e"');
    md.push('---');
    md.push('');
    md.push('# 分屏各窗右下角鏡頭按鈕');
    md.push('');
    md.push(`- **時間：** 2026-12-02 21:10 Asia/Hong_Kong（UTC+8）`);
    md.push('- **分支：** `cursor/split-pane-camera-picker-5d5e`');
    md.push('- **PR：** https://github.com/kammilkmilk-pixel/air-arena/pull/37');
    md.push('- **Play `?v=`：** `?v=panecam2`');
    md.push(`- **試玩：** \`${PLAY}\``);
    md.push(`- **驗收：** ${pass ? 'PASS' : 'FAIL'}`);
    md.push('- **未合併**');
    md.push('');
    md.push('## 修正');
    md.push('');
    md.push('- 根因：animate 迴圈每幀 `syncOverlayLabels` 重建選單 DOM，點選被沖掉。');
    md.push('- 改為**每個分屏窗自己的右下角**「鏡頭·…」按鈕（不再共用整塊畫面一個按鈕）。');
    md.push('- 選單結構只在分屏集合／開關改變時重建；每幀只軟更新位置與標籤。');
    md.push('');
    md.push('## 截圖');
    md.push('');
    md.push('- `media/pane-cam-01-split-default.png` — 各窗右下角鏡頭鈕');
    md.push('- `media/pane-cam-02-picker-open.png` — 單窗開啟顯示／選擇');
    md.push('- `media/pane-cam-03-modes-mixed.png` — 點選越肩後仍維持');
    md.push('- `media/pane-cam-04-cycle-red.png` — 多窗各自模式');
    md.push('');
    md.push('## 腳本結果');
    md.push('');
    md.push('```json');
    md.push(JSON.stringify({ boot, opened, switched, multi, stable, pass, logs }, null, 2));
    md.push('```');
    md.push('');

    fs.writeFileSync(REPORT, md.join('\n'), 'utf8');
    console.log('REPORT', REPORT);
    console.log(pass ? 'PASS' : 'FAIL');
    await browser.close();
    process.exit(pass ? 0 : 1);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
