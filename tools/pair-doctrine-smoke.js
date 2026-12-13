#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PairDoctrine = require(path.join(ROOT, 'js', 'ai', 'pair-doctrine.js'));

let passed = 0;
function test(name, fn) {
    PairDoctrine.resetMemory();
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
}

function makeUnit(x, y, z, opts = {}) {
    return {
        faction: opts.faction || 'red',
        hp: opts.hp != null ? opts.hp : 100,
        ap: opts.ap != null ? opts.ap : 120,
        isDestroyed: !!opts.isDestroyed,
        matchActive: opts.matchActive !== false,
        position: { x, y, z },
        forward: opts.forward || { x: 0, y: 0, z: 1 }
    };
}

console.log('Running pair-doctrine-smoke...');

test('resolvePartnerId pairs 2v2 and 4v4 two-ship elements cleanly', () => {
    const state = {
        turn: 1,
        teams: {
            red: makeUnit(-40, 60, -100, { faction: 'red' }),
            red2: makeUnit(-20, 60, -100, { faction: 'red' }),
            red3: makeUnit(20, 60, -100, { faction: 'red' }),
            red4: makeUnit(40, 60, -100, { faction: 'red' }),
            blue: makeUnit(-40, 60, 100, { faction: 'blue' }),
            blue2: makeUnit(-20, 60, 100, { faction: 'blue' }),
            blue3: makeUnit(20, 60, 100, { faction: 'blue' }),
            blue4: makeUnit(40, 60, 100, { faction: 'blue' })
        }
    };
    assert.strictEqual(PairDoctrine.resolvePartnerId('red', state, '4v4'), 'red2');
    assert.strictEqual(PairDoctrine.resolvePartnerId('red2', state, '4v4'), 'red');
    assert.strictEqual(PairDoctrine.resolvePartnerId('red3', state, '4v4'), 'red4');
    assert.strictEqual(PairDoctrine.resolvePartnerId('red4', state, '4v4'), 'red3');
    assert.strictEqual(PairDoctrine.resolvePartnerId('blue', state, '4v4'), 'blue2');
    assert.strictEqual(PairDoctrine.resolvePartnerId('blue3', state, '4v4'), 'blue4');

    // Fallback when element wingman is destroyed
    state.teams.red2.isDestroyed = true;
    assert.strictEqual(PairDoctrine.resolvePartnerId('red', state, '4v4'), 'red3');

    // Solo returns null
    state.teams.red3.isDestroyed = true;
    state.teams.red4.isDestroyed = true;
    assert.strictEqual(PairDoctrine.resolvePartnerId('red', state, '4v4'), null);
});

test('selectPairContract assigns optimal 1-to-1 split and holds for WE-GO window', () => {
    const state = {
        turn: 3,
        teams: {
            red: makeUnit(-80, 60, -90, { faction: 'red' }),
            red2: makeUnit(80, 60, -90, { faction: 'red' }),
            blue: makeUnit(-70, 60, 90, { faction: 'blue' }),
            blue2: makeUnit(70, 60, 90, { faction: 'blue' })
        }
    };
    const c1 = PairDoctrine.selectPairContract('red', state, { turnNo: 3, matchMode: '2v2' });
    const c2 = PairDoctrine.selectPairContract('red2', state, { turnNo: 3, matchMode: '2v2' });

    assert.strictEqual(c1.contract, 'split');
    assert.strictEqual(c2.contract, 'split');
    assert.strictEqual(c1.targetId, 'blue');
    assert.strictEqual(c2.targetId, 'blue2');
    assert.strictEqual(c1.held, false);
    assert.strictEqual(c2.held, true);

    // Held on Turn 4 & 5 even if enemies cross slightly
    state.teams.blue.position.x = 75;
    state.teams.blue2.position.x = -75;
    const c1Hold = PairDoctrine.selectPairContract('red', state, { turnNo: 5, matchMode: '2v2' });
    assert.strictEqual(c1Hold.held, true);
    assert.strictEqual(c1Hold.targetId, 'blue');

    // Recomputes on Turn 6 (past hold window)
    const c1Fresh = PairDoctrine.selectPairContract('red', state, { turnNo: 6, matchMode: '2v2' });
    assert.strictEqual(c1Fresh.held, false);
    assert.strictEqual(c1Fresh.targetId, 'blue2');
});

test('selectPairContract never hijacks weapon-committed or close-engaged jet onto a far enemy', () => {
    const state = {
        turn: 12,
        teams: {
            red: makeUnit(-30, 60, 0, { faction: 'red' }),
            red2: makeUnit(10, 60, 0, { faction: 'red' }),
            blue: makeUnit(-20, 60, 85, { faction: 'blue' }),     // ~86m from red
            blue2: makeUnit(210, 60, 120, { faction: 'blue' })    // ~268m from red
        }
    };
    // Even if split prefers assigning red elsewhere, weapon-committed red keeps blue!
    const committed = PairDoctrine.selectPairContract('red', state, {
        turnNo: 12,
        matchMode: '2v2',
        currentTargetId: 'blue',
        isWeaponCommitted: true
    });
    assert.strictEqual(committed.targetId, 'blue');

    // And because blue is isolated/close (<130m) while blue2 is far (>185m), pair pinches blue instead of splitting across the map!
    assert.strictEqual(committed.contract, 'pinch');
});

test('selectPairContract triggers 2-axis pinch on single exposed hostile', () => {
    const state = {
        turn: 5,
        teams: {
            red: makeUnit(-25, 60, -60, { faction: 'red' }),
            red2: makeUnit(60, 60, -110, { faction: 'red' }),
            blue: makeUnit(0, 60, 40, { faction: 'blue' }),
            blue2: makeUnit(0, 60, 80, { faction: 'blue', isDestroyed: true })
        }
    };
    const c1 = PairDoctrine.selectPairContract('red', state, { turnNo: 5, matchMode: '2v2' });
    const c2 = PairDoctrine.selectPairContract('red2', state, { turnNo: 5, matchMode: '2v2' });

    assert.strictEqual(c1.contract, 'pinch');
    assert.strictEqual(c2.contract, 'pinch');
    assert.strictEqual(c1.targetId, 'blue');
    assert.strictEqual(c2.targetId, 'blue');
    assert.strictEqual(c1.role, 'press');
    assert.strictEqual(c2.role, 'seek_angle');
    assert.strictEqual(c1.flankSide, -c2.flankSide);
    assert.ok(c1.flankSide === 1 || c1.flankSide === -1);
});

test('selectPairContract triggers urgent cover_engaged and pair_reset and solo_pressure', () => {
    const coverState = {
        turn: 7,
        teams: {
            red: makeUnit(-60, 60, -40, { faction: 'red', hp: 100 }),
            red2: makeUnit(40, 60, 10, { faction: 'red', hp: 50 }),
            blue: makeUnit(-60, 60, 90, { faction: 'blue' }),
            blue2: makeUnit(45, 60, 45, { faction: 'blue' }) // 35m from wounded red2
        }
    };
    const cover = PairDoctrine.selectPairContract('red', coverState, { turnNo: 7 });
    assert.strictEqual(cover.contract, 'cover_engaged');
    assert.strictEqual(cover.targetId, 'blue2');
    assert.strictEqual(cover.role, 'press');

    const resetState = {
        turn: 8,
        teams: {
            red: makeUnit(0, 60, 0, { faction: 'red', hp: 30, ap: 75 }),
            red2: makeUnit(30, 60, 0, { faction: 'red', hp: 35, ap: 80 }),
            blue: makeUnit(0, 60, 70, { faction: 'blue' })
        }
    };
    const reset = PairDoctrine.selectPairContract('red', resetState, { turnNo: 8 });
    assert.strictEqual(reset.contract, 'pair_reset');
    assert.strictEqual(reset.role, 'extend');

    const soloState = {
        turn: 9,
        teams: {
            red: makeUnit(0, 60, 0, { faction: 'red' }),
            blue: makeUnit(0, 60, 100, { faction: 'blue' })
        }
    };
    const solo = PairDoctrine.selectPairContract('red', soloState, { turnNo: 9 });
    assert.strictEqual(solo.contract, 'solo_pressure');
    assert.strictEqual(solo.partnerId, null);
    assert.strictEqual(solo.targetId, 'blue');
});

test('scorePressureCandidate strictly yields on any survival or energy hazard', () => {
    const safeEval = {
        buildingHit: false,
        twoTurnBuildingHit: false,
        twoTurnTrap: false,
        midairHit: false,
        minAltitude: 45,
        finalAP: 112,
        finalAngleDeg: 8
    };
    const cand = { state: 'tacticalLeadIntercept', joyX: 0.4 };
    const safeCtx = {
        distance: 110,
        angleDeg: 32,
        coverInfo: { collisionRisk: 'low' },
        _pairContract: { contract: 'split', role: 'press', flankSide: 1 }
    };

    // Sanity: safe candidate gets strong positive delta
    const safeScored = PairDoctrine.scorePressureCandidate(50, safeEval, cand, Object.assign({}, safeCtx));
    assert.ok(safeScored > 70, `expected safeScored > 70, got ${safeScored}`);

    // Every hard hazard MUST return exact base score unchanged
    const hazards = [
        { eval: Object.assign({}, safeEval, { buildingHit: true }), ctx: safeCtx, label: 'buildingHit' },
        { eval: Object.assign({}, safeEval, { twoTurnBuildingHit: true }), ctx: safeCtx, label: 'twoTurnBuildingHit' },
        { eval: Object.assign({}, safeEval, { twoTurnTrap: true }), ctx: safeCtx, label: 'twoTurnTrap' },
        { eval: Object.assign({}, safeEval, { midairHit: true }), ctx: safeCtx, label: 'midairHit' },
        { eval: Object.assign({}, safeEval, { minAltitude: 12 }), ctx: safeCtx, label: 'lowMinAltitude' },
        { eval: Object.assign({}, safeEval, { finalAP: 72 }), ctx: safeCtx, label: 'lowFinalAP' },
        { eval: safeEval, ctx: Object.assign({}, safeCtx, { hardContact: true }), label: 'hardContact' },
        { eval: safeEval, ctx: Object.assign({}, safeCtx, { hardBuilding: true }), label: 'hardBuilding' },
        { eval: safeEval, ctx: Object.assign({}, safeCtx, { groundRisk: true }), label: 'groundRisk' },
        { eval: safeEval, ctx: Object.assign({}, safeCtx, { energyCritical: true }), label: 'energyCritical' },
        { eval: safeEval, ctx: Object.assign({}, safeCtx, { coverInfo: { collisionRisk: 'high' } }), label: 'highCollisionRisk' }
    ];
    for (const h of hazards) {
        const out = PairDoctrine.scorePressureCandidate(50, h.eval, cand, Object.assign({}, h.ctx));
        assert.strictEqual(out, 50, `hazard ${h.label} must not be boosted (got ${out})`);
    }
});

test('scorePressureCandidate boosts lead-intercept, penalizes passive cruise, respects pinch flank & caps delta', () => {
    const baseEval = {
        minAltitude: 50,
        finalAP: 115,
        finalAngleDeg: 9
    };

    // 1) Lead intercept + closing angle + split contract -> +20 + 8 + 6 = +34 (at cap)
    const ctx1 = {
        distance: 120,
        angleDeg: 30,
        coverInfo: { collisionRisk: 'low' },
        _pairContract: { contract: 'split', role: 'press', flankSide: 1 }
    };
    const s1 = PairDoctrine.scorePressureCandidate(100, baseEval, { state: 'tacticalLeadIntercept', joyX: 0.5 }, ctx1);
    assert.strictEqual(s1, 134);
    assert.ok(ctx1._pairDoctrineNote && ctx1._pairDoctrineNote.includes('contract=split'), `missing note: ${ctx1._pairDoctrineNote}`);

    // 2) Passive outer energy cruise with high AP in clear airspace -> -12
    const ctx2 = {
        distance: 140,
        angleDeg: 35,
        coverInfo: { collisionRisk: 'low' }
    };
    const s2 = PairDoctrine.scorePressureCandidate(100, baseEval, { state: 'tacticalEnergyCruise', joyX: 0 }, ctx2);
    assert.strictEqual(s2, 88);

    // 3) Pinch flanker prefers assigned flankSide (+12) and penalizes wrong side (-8)
    const pinchCtxGood = {
        distance: 100,
        angleDeg: 40,
        coverInfo: { collisionRisk: 'low' },
        _pairContract: { contract: 'pinch', role: 'seek_angle', flankSide: 1 }
    };
    const pinchCtxBad = Object.assign({}, pinchCtxGood);
    const sGood = PairDoctrine.scorePressureCandidate(
        100,
        { minAltitude: 50, finalAP: 110, finalAngleDeg: 36 },
        { state: 'tacticalBeamReposition', joyX: 0.6 },
        pinchCtxGood
    );
    const sBad = PairDoctrine.scorePressureCandidate(
        100,
        { minAltitude: 50, finalAP: 110, finalAngleDeg: 36 },
        { state: 'tacticalBeamReposition', joyX: -0.6 },
        pinchCtxBad
    );
    assert.strictEqual(sGood, 112);
    assert.strictEqual(sBad, 92);

    // 4) Hard cap check (even with cover_engaged + lead + closing = +40 raw, must cap at +34)
    const capCtx = {
        distance: 110,
        angleDeg: 35,
        coverInfo: { collisionRisk: 'low' },
        _pairContract: { contract: 'cover_engaged', role: 'press', flankSide: -1 }
    };
    const sCap = PairDoctrine.scorePressureCandidate(100, baseEval, { state: 'tacticalLeadIntercept', joyX: -0.5 }, capCtx);
    assert.strictEqual(sCap, 134);
});

test('selectPairContract triggers drag_trap when low-energy jet is chased within partner ambush range', () => {
    const state = {
        turn: 15,
        teams: {
            red: makeUnit(0, 60, 0, { faction: 'red', hp: 78, ap: 96 }),       // pressed & lower energy
            red2: makeUnit(95, 60, 45, { faction: 'red', hp: 100, ap: 128 }),  // healthy & ~100m from blue
            blue: makeUnit(-10, 60, 55, { faction: 'blue' }),                  // 56m from red, ~105m from red2
            blue2: makeUnit(-180, 60, 140, { faction: 'blue' })
        }
    };
    const cDrag = PairDoctrine.selectPairContract('red', state, { turnNo: 15, matchMode: '2v2' });
    const cTrap = PairDoctrine.selectPairContract('red2', state, { turnNo: 15, matchMode: '2v2' });

    assert.strictEqual(cDrag.contract, 'drag_trap');
    assert.strictEqual(cTrap.contract, 'drag_trap');
    assert.strictEqual(cDrag.role, 'extend');
    assert.strictEqual(cTrap.role, 'recommit');
    assert.strictEqual(cDrag.targetId, 'blue');
    assert.strictEqual(cTrap.targetId, 'blue');
});

test('shouldYieldAlignToTap yields only in clear wide airspace and never near hazards or locks', () => {
    const baseCtx = {
        coverInfo: { collisionRisk: 'low' },
        hardBuildingContact: false,
        lineOfSightBlocked: false,
        hasArmedMissileLock: false,
        altitude: 55,
        ap: 118,
        distance: 120,
        angleDeg: 58
    };
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, baseCtx), true);
    assert.strictEqual(
        PairDoctrine.shouldYieldAlignToTap({ contract: 'pinch', role: 'seek_angle', flankSide: 1 }, Object.assign({}, baseCtx, { distance: 90, angleDeg: 45 })),
        true
    );
    assert.strictEqual(
        PairDoctrine.shouldYieldAlignToTap({ contract: 'drag_trap', role: 'recommit', flankSide: -1 }, Object.assign({}, baseCtx, { distance: 92, angleDeg: 44 })),
        true
    );
    // Rejections
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, Object.assign({}, baseCtx, { coverInfo: { collisionRisk: 'medium' } })), false);
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, Object.assign({}, baseCtx, { altitude: 22 })), false);
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, Object.assign({}, baseCtx, { hasArmedMissileLock: true })), false);
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, Object.assign({}, baseCtx, { angleDeg: 28 })), false);
    assert.strictEqual(PairDoctrine.shouldYieldAlignToTap(null, Object.assign({}, baseCtx, { ap: 92 })), false);
});

test('computeFox2FrontOffsetStick replaces dead-straight overshoot in clear sky and yields to urban/safety', () => {
    const straightAction = { joyX: 0.1, joyY: 0.02, throttle: 5 };
    const safeCtx = {
        teamId: 'red',
        contract: { contract: 'split', role: 'press', flankSide: -1 },
        collisionRisk: 'low',
        coverDistance: 75,
        altitude: 58,
        ap: 120,
        distance: 68,
        lineOfSightBlocked: false,
        safetyOverride: false
    };
    const cut = PairDoctrine.computeFox2FrontOffsetStick(straightAction, safeCtx);
    assert.ok(cut, 'expected front offset cut in clear airspace');
    assert.strictEqual(cut.side, -1);
    assert.strictEqual(cut.joyX, -0.52);
    assert.strictEqual(cut.throttle, 4);
    assert.strictEqual(cut.powerPylons, true);
    assert.ok(cut.note.includes('fox2FrontOffset side=R'));

    // Must return null under any hazard, safety override, or existing hard turn
    assert.strictEqual(PairDoctrine.computeFox2FrontOffsetStick(straightAction, Object.assign({}, safeCtx, { collisionRisk: 'medium' })), null);
    assert.strictEqual(PairDoctrine.computeFox2FrontOffsetStick(straightAction, Object.assign({}, safeCtx, { coverDistance: 25 })), null);
    assert.strictEqual(PairDoctrine.computeFox2FrontOffsetStick(straightAction, Object.assign({}, safeCtx, { altitude: 20 })), null);
    assert.strictEqual(PairDoctrine.computeFox2FrontOffsetStick(straightAction, Object.assign({}, safeCtx, { safetyOverride: true })), null);
    assert.strictEqual(PairDoctrine.computeFox2FrontOffsetStick({ joyX: 0.6, joyY: 0, throttle: 4 }, safeCtx), null);
});

test('selectPairContract triggers strike_cover only with living hostile ground targets + A2G stores, and yields if bandit < 70m', () => {
    const a2gPylons = [{ weaponType: 'bomb', state: 'armed' }, { weaponType: 'fox2', state: 'armed' }];
    const a2aPylons = [{ weaponType: 'fox1', state: 'armed' }, { weaponType: 'fox2', state: 'armed' }];
    const state = {
        turn: 10,
        teams: {
            red: makeUnit(-40, 60, -140, { faction: 'red' }),
            red2: makeUnit(20, 60, -150, { faction: 'red' }),
            blue: makeUnit(-30, 60, 40, { faction: 'blue' }),     // ~180m from red (nearest to striker)
            blue2: makeUnit(190, 60, 90, { faction: 'blue' })     // farther from red
        }
    };
    const liveMix = {
        red: { pylons: a2gPylons },
        red2: { pylons: a2aPylons }
    };
    const friendlyOnlyGts = [{ id: 'gt_red_sam', faction: 'red', alive: true, hp: 100, x: 0, y: 0, z: -200 }];
    const hostileGts = [{ id: 'gt_blue_aaa', faction: 'blue', alive: true, hp: 100, x: -20, y: 0, z: 220 }];

    // 1) Never triggers without hostile ground targets
    const noGt = PairDoctrine.selectPairContract('red', state, { turnNo: 10, liveTeamsById: liveMix, groundTargets: friendlyOnlyGts });
    assert.notStrictEqual(noGt.contract, 'strike_cover');

    // 2) Single A2G jet -> red is strike_run, red2 is escort_cover targeting bandit nearest red (blue)
    PairDoctrine.resetMemory();
    const cStr = PairDoctrine.selectPairContract('red', state, { turnNo: 10, liveTeamsById: liveMix, groundTargets: hostileGts });
    const cEsc = PairDoctrine.selectPairContract('red2', state, { turnNo: 10, liveTeamsById: liveMix, groundTargets: hostileGts });
    assert.strictEqual(cStr.contract, 'strike_cover');
    assert.strictEqual(cEsc.contract, 'strike_cover');
    assert.strictEqual(cStr.role, 'strike_run');
    assert.strictEqual(cStr.strikeTargetId, 'gt_blue_aaa');
    assert.strictEqual(cEsc.role, 'escort_cover');
    assert.strictEqual(cEsc.targetId, 'blue');

    // 3) Both have A2G stores (loadout=strike) -> closer jet strikes, partner escorts
    PairDoctrine.resetMemory();
    const liveBoth = { red: { pylons: a2gPylons }, red2: { pylons: a2gPylons } };
    const b1 = PairDoctrine.selectPairContract('red', state, { turnNo: 10, liveTeamsById: liveBoth, groundTargets: hostileGts });
    const b2 = PairDoctrine.selectPairContract('red2', state, { turnNo: 10, liveTeamsById: liveBoth, groundTargets: hostileGts });
    assert.strictEqual(b1.contract, 'strike_cover');
    assert.strictEqual(b2.contract, 'strike_cover');
    assert.notStrictEqual(b1.role, b2.role);

    // 4) Knife-close bandit (< 70m to striker) -> yields back to A2A defense
    PairDoctrine.resetMemory();
    state.teams.blue.position = { x: -35, y: 60, z: -90 }; // 50m from red
    const knifeYield = PairDoctrine.selectPairContract('red', state, { turnNo: 10, liveTeamsById: liveMix, groundTargets: hostileGts });
    assert.notStrictEqual(knifeYield.contract, 'strike_cover');

    // 5) scorePressureCandidate boosts escort_cover intercept
    const escScore = PairDoctrine.scorePressureCandidate(
        100,
        { minAltitude: 50, finalAP: 112, finalAngleDeg: 18 },
        { state: 'tacticalCorridorCut', joyX: 0.4 },
        { distance: 120, angleDeg: 35, coverInfo: { collisionRisk: 'low' }, _pairContract: cEsc }
    );
    assert.ok(escScore >= 130, `expected escort_cover bonus >= 130, got ${escScore}`);
});

test('4v4 two-ship elements deconflict split targets across Element 1 and Element 2', () => {
    const state = {
        turn: 4,
        teams: {
            red: makeUnit(-60, 60, -100, { faction: 'red' }),
            red2: makeUnit(-20, 60, -100, { faction: 'red' }),
            red3: makeUnit(20, 60, -100, { faction: 'red' }),
            red4: makeUnit(60, 60, -100, { faction: 'red' }),
            blue: makeUnit(-60, 60, 100, { faction: 'blue' }),
            blue2: makeUnit(-20, 60, 100, { faction: 'blue' }),
            blue3: makeUnit(20, 60, 100, { faction: 'blue' }),
            blue4: makeUnit(60, 60, 100, { faction: 'blue' })
        }
    };
    const r1 = PairDoctrine.selectPairContract('red', state, { turnNo: 4, matchMode: '4v4' });
    const r2 = PairDoctrine.selectPairContract('red2', state, { turnNo: 4, matchMode: '4v4' });
    const r3 = PairDoctrine.selectPairContract('red3', state, { turnNo: 4, matchMode: '4v4' });
    const r4 = PairDoctrine.selectPairContract('red4', state, { turnNo: 4, matchMode: '4v4' });

    const targets = new Set([r1.targetId, r2.targetId, r3.targetId, r4.targetId]);
    assert.strictEqual(targets.size, 4, `all 4 Red jets should cover all 4 distinct Blue jets, got ${[...targets]}`);
});

test('source wiring hooks Asuke_01 only and keeps frozen baselines untouched', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const stateMatch = fs.readFileSync(path.join(ROOT, 'js', 'core', 'state-machine-match.js'), 'utf8');
    const pilotAi = fs.readFileSync(path.join(ROOT, 'js', 'ai', 'pilot-ai.js'), 'utf8');
    const rei04 = fs.readFileSync(path.join(ROOT, 'js', 'ai', 'baselines', 'rei_04-pilot-ai.js'), 'utf8');
    const rei03 = fs.readFileSync(path.join(ROOT, 'js', 'ai', 'baselines', 'rei_03-pilot-ai.js'), 'utf8');

    assert.ok(indexHtml.includes('js/ai/pair-doctrine.js'), 'index.html must load js/ai/pair-doctrine.js');
    assert.ok(stateMatch.includes('AirArenaPairDoctrine.resetMemory'), 'state-machine-match.js must reset pair doctrine memory');
    assert.ok(pilotAi.includes('AirArenaPairDoctrine.selectPairContract'), 'pilot-ai.js must hook selectPairContract');
    assert.ok(pilotAi.includes('AirArenaPairDoctrine.scorePressureCandidate'), 'pilot-ai.js must hook scorePressureCandidate');
    assert.ok(pilotAi.includes('AirArenaPairDoctrine.shouldYieldAlignToTap'), 'pilot-ai.js must hook shouldYieldAlignToTap');
    assert.ok(pilotAi.includes('AirArenaPairDoctrine.computeFox2FrontOffsetStick'), 'pilot-ai.js must hook computeFox2FrontOffsetStick');
    assert.ok(pilotAi.includes('AirArenaGroundTargets.list('), 'pilot-ai.js must query AirArenaGroundTargets.list(...) for strike_cover');
    assert.ok(!rei04.includes('AirArenaPairDoctrine'), 'frozen Rei_04 baseline must NOT reference AirArenaPairDoctrine');
    assert.ok(!rei03.includes('AirArenaPairDoctrine'), 'frozen Rei_03 baseline must NOT reference AirArenaPairDoctrine');
});

console.log(`pair-doctrine-smoke: ${passed} passed, 0 failed`);
