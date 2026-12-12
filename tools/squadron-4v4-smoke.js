#!/usr/bin/env node
'use strict';
// ============================================================================
// squadron-4v4-smoke.js — 1v1/2v2/3v3/4v4 roster, two 2-ship elements,
// and friendly-only top-bar roster verification
// ============================================================================
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 1) Markup checks: 1v1 / 2v2 / 3v3 / 4v4 mode buttons + all 8 seat cols in top roster
{
    const html = read('index.html');
    ['1v1', '2v2', '3v3', '4v4'].forEach((m) => {
        assert.ok(new RegExp(`data-mode="${m}"`).test(html), `mode button ${m} present`);
    });
    ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4'].forEach((id) => {
        assert.ok(new RegExp(`data-team-id="${id}"`).test(html), `top roster col ${id} present`);
        assert.ok(new RegExp(`id="btn-sel-${id}"`).test(html), `seat select btn ${id} present`);
        assert.ok(new RegExp(`id="seat-hp-${id}"`).test(html), `seat HP bar ${id} present`);
        assert.ok(new RegExp(`id="btn-engage-${id}"`).test(html), `seat engage btn ${id} present`);
    });
}

// 2) CSS checks: friendly-only hidden seats collapse (display: none) + 4v4 element divider
{
    const css = read('css/style.css');
    assert.ok(/\.replay-team-roster\s+\.team-seat-col\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(css),
        'hidden top roster seats must collapse via display: none !important');
    assert.ok(/\.replay-team-roster\[data-visible-count="4"\]/.test(css), '4-col visible-count CSS present');
    assert.ok(/\.replay-team-roster\.is-4v4/.test(css), '4v4 element divider CSS present');
}

// 3) GameContext 4-per-side roster & 4v4 two-element pairing
{
    const sandbox = { window: {}, console };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('js/core/context.js'), sandbox);
    const GC = sandbox.window.GameContext;

    assert.deepStrictEqual(
        Array.from(GC.getRosterIds()),
        ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4'],
        'rosterIds must contain 8 aircraft (4 per faction)'
    );
    assert.strictEqual(GC.sanitizeMatchMode('1v1'), '1v1');
    assert.strictEqual(GC.sanitizeMatchMode('2v2'), '2v2');
    assert.strictEqual(GC.sanitizeMatchMode('3v3'), '3v3');
    assert.strictEqual(GC.sanitizeMatchMode('4v4'), '4v4');
    assert.strictEqual(GC.getTeamSizeForMode('3v3'), 3);
    assert.strictEqual(GC.getTeamSizeForMode('4v4'), 4);

    const cfg3 = GC.createDefaultMatchConfig('3v3');
    assert.strictEqual(cfg3.seats['red-3'].deferred, false, '3v3 activates red-3');
    assert.strictEqual(cfg3.seats['red-4'].deferred, true, '3v3 defers red-4');

    const cfg4 = GC.createDefaultMatchConfig('4v4');
    assert.strictEqual(Object.keys(cfg4.seats).length, 8, '4v4 has 8 seats');
    assert.strictEqual(cfg4.seats['red-4'].deferred, false, '4v4 activates red-4');
    assert.strictEqual(cfg4.seats['blue-4'].deferred, false, '4v4 activates blue-4');

    // 4v4 two 2-ship elements per faction
    const plain = (o) => JSON.parse(JSON.stringify(o));
    assert.deepStrictEqual(plain(GC.getElementInfo('red', '4v4')), { elementId: 1, elementRole: 'lead', elementLeadId: 'red' });
    assert.deepStrictEqual(plain(GC.getElementInfo('red2', '4v4')), { elementId: 1, elementRole: 'wing', elementLeadId: 'red' });
    assert.deepStrictEqual(plain(GC.getElementInfo('red3', '4v4')), { elementId: 2, elementRole: 'lead', elementLeadId: 'red3' });
    assert.deepStrictEqual(plain(GC.getElementInfo('red4', '4v4')), { elementId: 2, elementRole: 'wing', elementLeadId: 'red3' });
    assert.deepStrictEqual(plain(GC.getElementInfo('blue3', '4v4')), { elementId: 2, elementRole: 'lead', elementLeadId: 'blue3' });
    assert.deepStrictEqual(plain(GC.getElementInfo('blue4', '4v4')), { elementId: 2, elementRole: 'wing', elementLeadId: 'blue3' });
}

// 4) PilotRoster has 8+ distinct callsigns for 4v4
{
    const roster = require(path.join(ROOT, 'js/core/pilot-roster.js'));
    const seats = {
        'red-1': { control: 'human' },
        'red-2': { control: 'ai' },
        'red-3': { control: 'ai' },
        'red-4': { control: 'ai' },
        'blue-1': { control: 'ai' },
        'blue-2': { control: 'ai' },
        'blue-3': { control: 'ai' },
        'blue-4': { control: 'ai' }
    };
    const ids = Object.keys(seats);
    roster.assignCatalogPilots(seats, ids);
    const assigned = ids.map((k) => seats[k].pilotId);
    assert.strictEqual(new Set(assigned).size, 8, `all 8 seats in 4v4 must have unique pilots, got ${assigned.join(',')}`);
}

// 5) Locale & UI wiring checks (friendly-only top bar + 3v3/4v4 PvP/PvE hints)
{
    const locale = require(path.join(ROOT, 'js/core/locale.js'));
    ['hintPve3v3', 'hintPve4v4', 'hintPvp3v3', 'hintPvp4v4', 'hintLab3v3', 'hintLab4v4'].forEach((k) => {
        assert.ok(locale.t('catalog.' + k).length > 8, `locale zh catalog.${k} present`);
    });
    const uiSrc = read('js/view/ui.js');
    assert.ok(/function uiVisibleRosterFaction\(\)/.test(uiSrc), 'uiVisibleRosterFaction helper exists');
    assert.ok(/const showInBar = live && faction === friendlyFaction/.test(uiSrc), 'top bar filters to friendly faction only');
    assert.ok(/match-seat-element-hdr/.test(uiSrc), '4v4 setup renders element headers');

    const aiSrc = read('js/ai/pilot-ai.js');
    assert.ok(/cfg\.mode === '4v4' && \(teamId === 'red4' \|\| teamId === 'blue4'\)/.test(aiSrc),
        'Element 2 wing pairs with Element 2 lead in 4v4');
}

console.log('squadron-4v4-smoke: PASS (5/5 groups)');
