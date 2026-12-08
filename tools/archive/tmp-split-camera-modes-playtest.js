'use strict';
/**
 * Playtest: split panes + replay director angle cycle (auto / chase / over-shoulder / flyby).
 * Do not commit. Usage: node tools/tmp-split-camera-modes-playtest.js
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const OUT_DIR = process.env.OUT_DIR
    || path.join(process.env.LOCALAPPDATA, 'Cursor', 'AgentStores', 'cursor_agent_stores',
        'bc-88103e04-7276-4e99-a9f8-2483c56ff46c', 'files', 'media');
const PLAY = process.env.PLAY
    || 'http://127.0.0.1:8080/?lab=1&skipSetup=1&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=wakebake1';
const REPORT = path.join(OUT_DIR, '..', 'internal', 'split-camera-modes-playtest.md');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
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
        const opened = [];
        for (let i = 0; i < ids.length; i++) {
            if (mv.open) mv.open(ids[i]);
            opened.push(ids[i]);
        }
        return {
            openIds: mv.getOpenIds ? mv.getOpenIds() : [],
            isSplit: !!(mv.isSplit && mv.isSplit()),
            hasHuman: !!(window.GameContext.getLivingTeamIds && window.GameContext.getLivingTeamIds().some((id) => {
                const t = window.GameContext.getTeam(id);
                return t && !t.aiEnabled;
            })),
            angleBtn: (function () {
                const b = document.getElementById('btn-rep-angle');
                if (!b) return { present: false };
                return { present: true, display: b.style.display || '', text: b.innerText || '', title: b.title || '' };
            }()),
            directorBtn: (function () {
                const b = document.getElementById('btn-rep-director');
                if (!b) return { present: false };
                return { present: true, display: b.style.display || '', text: b.innerText || '' };
            }()),
            seatBtns: ids.map((id) => !!document.getElementById('btn-sel-' + id)),
            phase: window.GameContext.state && window.GameContext.state.phase,
            anim: !!(window.GameContext.isAnimating && window.GameContext.isAnimating()),
            logLen: (window.GameContext.state.battleLog || []).length
        };
    });
    console.log('BOOT', JSON.stringify(boot));
    await page.screenshot({ path: path.join(OUT_DIR, 'split-cam-01-live-split.png'), fullPage: false });

    // Kick a few AI turns so battleLog exists for ACMI.
    const progress = await page.evaluate(async () => {
        const out = { turns: 0, errors: [] };
        for (let i = 0; i < 4; i++) {
            try {
                if (typeof window.uiRunPendingAIAndMaybeResolve === 'function') {
                    window.uiRunPendingAIAndMaybeResolve();
                } else if (typeof window.executeTurnSimultaneously === 'function') {
                    window.executeTurnSimultaneously();
                }
                out.turns += 1;
            } catch (e) {
                out.errors.push(String(e && e.message || e));
            }
            // wait briefly for resolve/anim start
            await new Promise((r) => setTimeout(r, 800));
            if (window.AirArenaMultiView) {
                ['red', 'red2', 'blue', 'blue2'].forEach((id) => {
                    try { window.AirArenaMultiView.open(id); } catch (e) { /* ignore */ }
                });
            }
        }
        return {
            ...out,
            openIds: window.AirArenaMultiView.getOpenIds(),
            isSplit: window.AirArenaMultiView.isSplit(),
            anim: !!(window.GameContext.isAnimating && window.GameContext.isAnimating()),
            logLen: (window.GameContext.state.battleLog || []).length,
            bodySplitClass: !!(document.body && document.body.classList.contains('is-split-panes'))
        };
    });
    console.log('COMBAT', JSON.stringify(progress));
    await sleep(1200);
    await page.screenshot({ path: path.join(OUT_DIR, 'split-cam-02-combat-split.png'), fullPage: false });

    // Enter replay
    const replayEnter = await page.evaluate(() => {
        if (typeof window.enterReplayMode === 'function') window.enterReplayMode();
        else if (typeof enterReplayMode === 'function') enterReplayMode();
        const mv = window.AirArenaMultiView;
        const dir = window.AirArenaReplayDirector;
        const angleBtn = document.getElementById('btn-rep-angle');
        const dirBtn = document.getElementById('btn-rep-director');
        return {
            isReplay: !!(window.GameContext.isReplayMode && window.GameContext.isReplayMode()),
            openIds: mv && mv.getOpenIds ? mv.getOpenIds() : [],
            isSplit: !!(mv && mv.isSplit && mv.isSplit()),
            bodySplitClass: !!(document.body && document.body.classList.contains('is-split-panes')),
            angleBtn: angleBtn ? { display: angleBtn.style.display, text: angleBtn.innerText, title: angleBtn.title } : null,
            dirBtn: dirBtn ? { display: dirBtn.style.display, text: dirBtn.innerText } : null,
            angleOverride: dir && dir.getAngleOverride ? dir.getAngleOverride() : null,
            modes: dir && dir.CAMERA_MODES ? dir.CAMERA_MODES.slice() : null,
            labels: dir && dir.MODE_LABELS ? dir.MODE_LABELS : null
        };
    });
    console.log('REPLAY_ENTER', JSON.stringify(replayEnter));
    await sleep(600);
    await page.screenshot({ path: path.join(OUT_DIR, 'split-cam-03-replay-auto.png'), fullPage: false });

    // Cycle angles: null -> chase -> over_shoulder -> dogfight -> flyby -> tactical -> null
    const cycles = [];
    for (let i = 0; i < 6; i++) {
        const row = await page.evaluate(() => {
            const before = window.AirArenaReplayDirector.getAngleOverride
                ? window.AirArenaReplayDirector.getAngleOverride()
                : null;
            const after = window.AirArenaReplayDirector.cycleAngleOverride
                ? window.AirArenaReplayDirector.cycleAngleOverride()
                : null;
            // force a director camera update if possible
            try {
                if (typeof window.refreshReplayDirectorFrame === 'function') window.refreshReplayDirectorFrame();
            } catch (e) { /* ignore */ }
            const btn = document.getElementById('btn-rep-angle');
            const snap = window.AirArenaReplayDirector.getRuntimeSnapshot
                ? window.AirArenaReplayDirector.getRuntimeSnapshot()
                : null;
            return {
                before,
                after,
                btnText: btn ? btn.innerText : null,
                btnDisplay: btn ? btn.style.display : null,
                isSplit: window.AirArenaMultiView.isSplit(),
                openIds: window.AirArenaMultiView.getOpenIds(),
                mode: snap && (snap.activeMode || snap.mode || null),
                enabled: snap && snap.enabled
            };
        });
        cycles.push(row);
        console.log('CYCLE', i, JSON.stringify(row));
        const slug = String(row.after || 'auto').replace(/[^a-z0-9_]+/gi, '-');
        await sleep(350);
        await page.screenshot({
            path: path.join(OUT_DIR, `split-cam-04-angle-${i}-${slug}.png`),
            fullPage: false
        });
    }

    // Click path via UI button once more for entry proof
    const clickPath = await page.evaluate(() => {
        const btn = document.getElementById('btn-rep-angle');
        if (!btn) return { ok: false, why: 'no-btn' };
        btn.click();
        return {
            ok: true,
            text: btn.innerText,
            override: window.AirArenaReplayDirector.getAngleOverride()
        };
    });
    console.log('CLICK', JSON.stringify(clickPath));

    const summary = {
        play: PLAY,
        boot,
        progress,
        replayEnter,
        cycles,
        clickPath,
        consoleErrors: logs.slice(0, 20),
        findings: {
            liveSplitOpen: !!(boot && boot.isSplit),
            liveAngleEntryVisible: !!(boot && boot.angleBtn && boot.angleBtn.display !== 'none' && boot.angleBtn.display !== ''),
            replayAngleEntryVisible: !!(replayEnter && replayEnter.angleBtn && replayEnter.angleBtn.display !== 'none'),
            replayKeepsSplit: !!(replayEnter && replayEnter.isSplit),
            cycledChase: cycles.some((c) => c.after === 'chase_cinematic'),
            cycledOverShoulder: cycles.some((c) => c.after === 'over_shoulder'),
            cycledFlyby: cycles.some((c) => c.after === 'flyby_hero')
        }
    };

    fs.writeFileSync(path.join(OUT_DIR, 'split-cam-playtest.json'), JSON.stringify(summary, null, 2));

    const md = [];
    md.push('---');
    md.push('cursor:');
    md.push('  subagentId: "bc-dbe73faf-04cf-5781-b5c9-6c72ce195d5e"');
    md.push('---');
    md.push('');
    md.push('# 分屏 × 越肩／機側／尾隨鏡頭 playtest');
    md.push('');
    md.push(`- **時間：** Asia/Hong_Kong ${new Date().toISOString()}`);
    md.push(`- **URL：** \`${PLAY}\``);
    md.push(`- **截圖目錄：** \`media/split-cam-*.png\``);
    md.push('');
    md.push('## 怎麼開分屏');
    md.push('- 2v2 對局中，點座位鈕（`btn-sel-red` 等）呼叫 `AirArenaMultiView.toggleFromSeatButton`／`open`，開超過 1 個 pane 即分屏。');
    md.push('- 本測以腳本 `AirArenaMultiView.open` 開啟 red／red2／blue／blue2。');
    md.push('');
    md.push('## 鏡頭如何選（越肩／機側／尾隨）');
    md.push('- **入口只在 ACMI 重播列：** `#btn-rep-angle`（🎥 視角），循環：自動 → 尾隨追擊 → 越肩鎖定 → 纏鬥雙機 → 機側掠影 → 戰術全景。');
    md.push('- 「自動」= 導播隨機／依劇情選鏡；其餘為手動鎖定 archetype。');
    md.push('- **實戰分屏 chase pane 沒有**越肩／機側／尾隨選單——多視窗都是座位尾隨 chase。');
    md.push('');
    md.push('## 實際結果');
    md.push(`- 實戰開分屏：${summary.findings.liveSplitOpen ? '正常' : '失敗'}（openIds=${JSON.stringify(boot.openIds)}）`);
    md.push(`- 實戰時視角按鈕：${summary.findings.liveAngleEntryVisible ? '可見' : '隱藏／無入口'}（預期隱藏）`);
    md.push(`- 進重播後視角按鈕：${summary.findings.replayAngleEntryVisible ? '可見' : '缺入口'}`);
    md.push(`- 重播是否仍分屏：${summary.findings.replayKeepsSplit ? '仍分屏' : '單畫面導播（預期）'}`);
    md.push(`- 可切到尾隨：${summary.findings.cycledChase ? '正常' : '壞掉'}`);
    md.push(`- 可切到越肩：${summary.findings.cycledOverShoulder ? '正常' : '壞掉'}`);
    md.push(`- 可切到機側掠影：${summary.findings.cycledFlyby ? '正常' : '壞掉'}`);
    md.push('');
    md.push('## 循環紀錄');
    cycles.forEach((c, i) => {
        md.push(`- #${i}: ${c.before} → ${c.after} | btn=\`${c.btnText}\` | split=${c.isSplit}`);
    });
    md.push('');
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, md.join('\n'));
    console.log('REPORT', REPORT);
    await browser.close();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
