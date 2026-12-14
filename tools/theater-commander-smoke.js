#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const Cmd = require(path.join(ROOT, 'js', 'ai', 'theater-commander.js'));
const BaseFlags = require(path.join(ROOT, 'js', 'logic', 'base-flags.js'));
const nycDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'maps', 'nyc_theater.json'), 'utf8'));

let passed = 0;
function test(name, fn) {
    Cmd.resetMemory();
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
        forward: opts.forward || { x: 0, y: 0, z: 1 },
        pylons: opts.pylons || [
            { weaponType: 'fox1', state: 'standby' },
            { weaponType: 'fox2', state: 'standby' },
            { weaponType: 'fox2', state: 'standby' },
            { weaponType: 'fox1', state: 'standby' }
        ]
    };
}

const A2A = [{ weaponType: 'fox1', state: 'standby' }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'fox1', state: 'standby' }];
const RKT = [{ weaponType: 'rocket', state: 'standby', ammo: 6 }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'rocket', state: 'standby', ammo: 6 }];
const BOMB = [{ weaponType: 'bomb', state: 'standby' }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'fox2', state: 'standby' }, { weaponType: 'rocket', state: 'standby', ammo: 6 }];
const DRY = [{ weaponType: 'fox1', state: 'empty' }, { weaponType: 'fox2', state: 'empty' }, { weaponType: 'fox2', state: 'empty' }, { weaponType: 'fox1', state: 'empty' }];

console.log('Running theater-commander-smoke...');

test('4v4 combined arms splits Element 1 into CAP_SWEEP and A2G Element 2 into SEAD/STRIKE_FLAGS', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const state = {
        turn: 2,
        teams: {
            red:   makeUnit(-30, 55, -200, { faction: 'red', pylons: A2A }),
            red2:  makeUnit(-15, 55, -205, { faction: 'red', pylons: A2A }),
            red3:  makeUnit(25,  55, -200, { faction: 'red', pylons: RKT }),
            red4:  makeUnit(40,  55, -205, { faction: 'red', pylons: RKT }),
            blue:  makeUnit(-30, 55, 190,  { faction: 'blue', pylons: A2A }),
            blue2: makeUnit(-15, 55, 195,  { faction: 'blue', pylons: A2A }),
            blue3: makeUnit(25,  55, 190,  { faction: 'blue', pylons: BOMB }),
            blue4: makeUnit(40,  55, 195,  { faction: 'blue', pylons: A2A })
        }
    };
    const plan = Cmd.planFactionStrategy('red', state, { turnNo: 2, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(plan.elements[1].mission, 'CAP_SWEEP', 'A2A Element 1 owns CAP_SWEEP');
    assert.strictEqual(plan.elements[2].mission, 'SEAD', 'Rocket Element 2 suppresses enemy AAA first before flags');
    assert.strictEqual(plan.elements[2].groundTargetKind, 'aaa');
    // CAP prioritizes enemy bomber blue3!
    assert.strictEqual(plan.elements[1].preferredAirTargetId, 'blue3');
});

test('AAA vs Flag priority: SEAD with rockets when >=2 flags + AAA, STRIKE_FLAGS with bombs or last flag', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const enemyGts = gts.filter((g) => g.faction === 'blue');
    const teamsMap = {
        red3: makeUnit(10, 55, -180, { faction: 'red', pylons: RKT }),
        red4: makeUnit(25, 55, -180, { faction: 'red', pylons: RKT })
    };

    // 1) 3 flags + 2 AAA + rockets only -> SEAD enemy AAA first
    const rktObj = Cmd.selectGroundObjective(['red3', 'red4'], teamsMap, null, enemyGts);
    assert.strictEqual(rktObj.mission, 'SEAD');
    assert.strictEqual(rktObj.targetKind, 'aaa');

    // 2) 3 flags + 2 AAA + bombs -> STRIKE_FLAGS direct stand-off bomb run
    teamsMap.red3.pylons = BOMB;
    const bombObj = Cmd.selectGroundObjective(['red3', 'red4'], teamsMap, null, enemyGts);
    assert.strictEqual(bombObj.mission, 'STRIKE_FLAGS');
    assert.strictEqual(bombObj.targetKind, 'flag');

    // 3) Only 1 enemy flag remaining (finishing blow!) -> STRIKE_FLAGS even with rockets + living AAA!
    teamsMap.red3.pylons = RKT;
    const blueFlags = enemyGts.filter((g) => g.kind === 'flag');
    blueFlags[0].destroyed = true; blueFlags[0].hp = 0;
    blueFlags[1].destroyed = true; blueFlags[1].hp = 0;
    const finishObj = Cmd.selectGroundObjective(['red3', 'red4'], teamsMap, null, enemyGts);
    assert.strictEqual(finishObj.mission, 'STRIKE_FLAGS');
    assert.strictEqual(finishObj.why, 'finish_last_flag');
});

test('simultaneous Air vs Ground arbitration: close bandit (<85m) or incoming missile overrides ground strike', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const state = {
        turn: 5,
        teams: {
            red:   makeUnit(-30, 55, -100, { faction: 'red', pylons: A2A }),
            red2:  makeUnit(-10, 55, -100, { faction: 'red', pylons: A2A }),
            red3:  makeUnit(20,  55, 60,   { faction: 'red', pylons: BOMB }),
            red4:  makeUnit(35,  55, 55,   { faction: 'red', pylons: A2A }),
            blue:  makeUnit(25,  55, 220,  { faction: 'blue', pylons: A2A }) // 160m away
        }
    };

    // Far bandit (160m) -> bomb-armed red3 stays on ground strike
    const farOrder = Cmd.getUnitOrder('red3', state, { turnNo: 5, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(farOrder.priorityMode, 'ground');
    assert.strictEqual(farOrder.mission, 'STRIKE_FLAGS');

    // Close bandit (< 85m) -> red3 MUST switch to air survival/defense!
    state.teams.blue.position = { x: 25, y: 55, z: 120 }; // 60m away
    const closeOrder = Cmd.getUnitOrder('red3', state, { turnNo: 5, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(closeOrder.priorityMode, 'air');
    assert.strictEqual(closeOrder.preferredAirTargetId, 'blue');

    // Incoming missile at far distance -> MUST switch to air!
    state.teams.blue.position = { x: 25, y: 55, z: 220 };
    const mslOrder = Cmd.getUnitOrder('red3', state, { turnNo: 5, gameRule: 'base-flags', groundTargets: gts, underMissileThreat: true });
    assert.strictEqual(mslOrder.priorityMode, 'air');
});

test('DEFEND_BASE triggers when enemy intrudes near friendly base or 1 flag remains', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const state = {
        turn: 8,
        teams: {
            red:   makeUnit(0,   55, -180, { faction: 'red', pylons: A2A }),
            red2:  makeUnit(20,  55, -185, { faction: 'red', pylons: A2A }),
            red3:  makeUnit(10,  55, 90,   { faction: 'red', pylons: BOMB }),
            red4:  makeUnit(30,  55, 85,   { faction: 'red', pylons: A2A }),
            blue:  makeUnit(10,  55, -130, { faction: 'blue', pylons: BOMB }), // 125m from Red Base!
            blue2: makeUnit(40,  55, 190,  { faction: 'blue', pylons: A2A })
        }
    };
    const plan = Cmd.planFactionStrategy('red', state, { turnNo: 8, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(plan.baseCrisis, true);
    assert.strictEqual(plan.elements[1].mission, 'DEFEND_BASE', 'Closer Element 1 defends Red Base');
    assert.strictEqual(plan.elements[1].preferredAirTargetId, 'blue', 'DEFEND_BASE targets intruder blue');
    assert.strictEqual(plan.elements[2].mission, 'STRIKE_FLAGS', 'Far Element 2 counter-strikes Blue flags');
});

test('RTB_REARM triggers when dry or low HP in base-flags mode with safe airspace and gives adaptive loadout', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const state = {
        turn: 12,
        teams: {
            red:  makeUnit(10, 45, -190, { faction: 'red', hp: 100, pylons: DRY }),
            red2: makeUnit(25, 45, -180, { faction: 'red', hp: 38,  pylons: A2A }),
            blue: makeUnit(10, 55, 160,  { faction: 'blue', hp: 100, pylons: A2A }) // 350m away (safe!)
        }
    };
    const rtbDry = Cmd.getUnitOrder('red', state, { turnNo: 12, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(rtbDry.mission, 'RTB_REARM');
    assert.strictEqual(rtbDry.priorityMode, 'rtb');
    assert.strictEqual(rtbDry.rearmPylons.length, 4);

    const rtbLowHp = Cmd.getUnitOrder('red2', state, { turnNo: 12, gameRule: 'base-flags', groundTargets: gts });
    assert.strictEqual(rtbLowHp.mission, 'RTB_REARM');

    // If enemy closes within 100m, refuse RTB and fight!
    state.teams.blue.position = { x: 10, y: 45, z: -110 }; // 80m away
    const noRtb = Cmd.getUnitOrder('red', state, { turnNo: 12, gameRule: 'base-flags', groundTargets: gts });
    assert.notStrictEqual(noRtb.mission, 'RTB_REARM');
});

test('pure A2A 4v4 splits Element 1 CAP_SWEEP and Element 2 FLANK_SWEEP on distinct enemies', () => {
    const state = {
        turn: 3,
        teams: {
            red:   makeUnit(-40, 60, -100, { faction: 'red' }),
            red2:  makeUnit(-20, 60, -100, { faction: 'red' }),
            red3:  makeUnit(20,  60, -100, { faction: 'red' }),
            red4:  makeUnit(40,  60, -100, { faction: 'red' }),
            blue:  makeUnit(-40, 60, 100,  { faction: 'blue' }),
            blue2: makeUnit(40,  60, 100,  { faction: 'blue' })
        }
    };
    const plan = Cmd.planFactionStrategy('red', state, { turnNo: 3, gameRule: 'standard', groundTargets: [] });
    assert.strictEqual(plan.elements[1].mission, 'CAP_SWEEP');
    assert.strictEqual(plan.elements[2].mission, 'FLANK_SWEEP');
    assert.notStrictEqual(plan.elements[1].preferredAirTargetId, plan.elements[2].preferredAirTargetId);
});

test('frozen Asuke_01 baseline is isolated (enableTheaterCommander=false) while live Asuke_02 hooks Theater Commander', () => {
    const asuke01Path = path.join(ROOT, 'js', 'ai', 'baselines', 'asuke_01-pilot-ai.js');
    assert.ok(fs.existsSync(asuke01Path), 'asuke_01-pilot-ai.js must exist');
    const asuke01Src = fs.readFileSync(asuke01Path, 'utf8');
    const pilotSrc = fs.readFileSync(path.join(ROOT, 'js', 'ai', 'pilot-ai.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

    assert.ok(html.includes('js/ai/theater-commander.js'), 'index.html loads theater-commander.js');
    assert.ok(html.includes('js/ai/baselines/asuke_01-pilot-ai.js'), 'index.html loads frozen asuke_01-pilot-ai.js');
    assert.ok(pilotSrc.includes('AirArenaTheaterCommander.getUnitOrder'), 'live Asuke_02 hooks AirArenaTheaterCommander');
    assert.ok(!asuke01Src.includes('AirArenaTheaterCommander.getUnitOrder'), 'frozen Asuke_01 must NOT invoke Theater Commander');

    const sandbox = {
        window: {}, console, Math, Number, Array, Object, Set, Map, JSON,
        THREE: { Raycaster: class {}, Vector3: class {}, Box3: class {}, Quaternion: class {} }
    };
    sandbox.globalThis = sandbox;
    const liveRef = { tag: 'live_Asuke_02', enableTheaterCommander: true };
    sandbox.window.AirArenaAI = liveRef;
    vm.runInNewContext(asuke01Src, sandbox);
    assert.strictEqual(sandbox.window.AirArenaAI, liveRef, 'Asuke_01 wrapper restores live Asuke_02');
    assert.ok(sandbox.window.AirArenaAIModels.Asuke_01, 'Asuke_01 registered');
    assert.strictEqual(sandbox.window.AirArenaAIModels.Asuke_01.modelId, 'Asuke_01');
    assert.strictEqual(sandbox.window.AirArenaAIModels.Asuke_01.enableTheaterCommander, false);
});

test('Asuke_03 asset-loss doctrine shifts posture (PROTECT_LEAD vs PRESS_ASSETS), prioritizes wounded 100pt kills and high-EV ground assets', () => {
    Cmd.resetMemory();
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));

    // Case A: Red leads by +100 (Blue lost blue2) -> PROTECT_LEAD: wounded red2 (hp=50) triggers RTB_REARM early
    const leadState = {
        turn: 20,
        teams: {
            red:   makeUnit(-10, 55, -170, { faction: 'red', hp: 100, pylons: A2A }),
            red2:  makeUnit(10,  55, -170, { faction: 'red', hp: 50,  pylons: A2A }),
            blue:  makeUnit(0,   55, 140,  { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } }
        }
    };
    const rtbLead = Cmd.getUnitOrder('red2', leadState, {
        turnNo: 20, maxTurns: 60, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true
    });
    assert.strictEqual(rtbLead.posture, 'PROTECT_LEAD');
    assert.strictEqual(rtbLead.mission, 'RTB_REARM', 'wounded jet (50 HP) preserves 100pt airframe via early RTB when protecting lead');
    // Same scenario under Asuke_02 (assetLossDoctrine: false) does NOT RTB at 50 HP
    const v2Order = Cmd.getUnitOrder('red2', leadState, {
        turnNo: 20, maxTurns: 60, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: false
    });
    assert.notStrictEqual(v2Order.mission, 'RTB_REARM');

    // Case B: Red trails (red lost 1 jet) -> PRESS_ASSETS: prioritizes finishing damaged enemy flag/target & wounded enemy fighter
    Cmd.resetMemory();
    const gtsB = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));
    const blueFlag = gtsB.find((g) => g.faction === 'blue' && g.kind === 'flag');
    blueFlag.hp = 15; // damaged 60pt flag!
    // Clear enemy AAA so unguarded flag is top EV
    gtsB.filter((g) => g.faction === 'blue' && g.kind === 'aaa').forEach((a) => { a.destroyed = true; a.hp = 0; });
    const trailState = {
        turn: 22,
        teams: {
            red:   makeUnit(-20, 55, -100, { faction: 'red', hp: 100, pylons: A2A }),
            red2:  { faction: 'red', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } },
            red3:  makeUnit(20,  55, 140,  { faction: 'red', hp: 90,  pylons: A2A }),
            red4:  makeUnit(35,  55, 145,  { faction: 'red', hp: 90,  pylons: A2A }),
            blue:  makeUnit(-25, 55, -10,  { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: makeUnit(15,  55, -40,  { faction: 'blue', hp: 35,  pylons: A2A }) // wounded 100pt kill target!
        }
    };
    const capOrder = Cmd.getUnitOrder('red', trailState, {
        turnNo: 22, maxTurns: 60, gameRule: 'base-flags', groundTargets: gtsB, assetLossDoctrine: true
    });
    assert.strictEqual(capOrder.preferredAirTargetId, 'blue2', 'Asuke_03 CAP focus-fires wounded 35-HP enemy fighter for +100pt kill');
    const strikeOrder = Cmd.getUnitOrder('red3', trailState, {
        turnNo: 22, maxTurns: 60, gameRule: 'base-flags', groundTargets: gtsB, assetLossDoctrine: true
    });
    assert.strictEqual(strikeOrder.priorityMode, 'ground', 'Asuke_03 Element 2 harvests unguarded damaged 60pt flag via safe gun strafe');
    assert.strictEqual(strikeOrder.preferredGroundTargetId, blueFlag.id);
    assert.strictEqual(strikeOrder.allowGunStrafe, true);
});

test('Asuke_03 long-match tuning keeps mid-match lethality, unlocks rocket SEAD/strike with air advantage, and preserves airframes in endgame', () => {
    Cmd.resetMemory();
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));

    // Mid-match wounded jet with A2A stores stays lethal (preserveAirframe === false)
    const midState = {
        turn: 40,
        teams: {
            red:   makeUnit(-10, 55, -20, { faction: 'red', hp: 100, pylons: A2A }),
            red2:  makeUnit(10,  55, -10, { faction: 'red', hp: 48,  pylons: A2A }),
            red3:  makeUnit(30,  55, 110, { faction: 'red', hp: 90,  pylons: RKT }),
            blue:  makeUnit(-20, 55, -60, { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } },
            blue3: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } }
        }
    };
    const midRed2 = Cmd.getUnitOrder('red2', midState, {
        turnNo: 40, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true
    });
    assert.strictEqual(midRed2.preserveAirframe, false, 'mid-match wounded jet with missiles must not turn passive');

    // Healthy rocket Element 2 with air advantage (3v1) runs ground SEAD/STRIKE instead of staying idle
    const advState = {
        turn: 50,
        teams: {
            red:   makeUnit(-10, 55, -80, { faction: 'red', hp: 100, pylons: A2A }),
            red2:  makeUnit(10,  55, -70, { faction: 'red', hp: 100, pylons: A2A }),
            red3:  makeUnit(10,  55, 120, { faction: 'red', hp: 90,  pylons: RKT }),
            red4:  makeUnit(25,  55, 125, { faction: 'red', hp: 90,  pylons: RKT }),
            blue:  makeUnit(-20, 55, -120, { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } },
            blue3: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } },
            blue4: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } }
        }
    };
    Cmd.resetMemory();
    const seadOrder = Cmd.getUnitOrder('red3', advState, {
        turnNo: 50, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true
    });
    assert.strictEqual(seadOrder.priorityMode, 'ground', 'Asuke_03 healthy rocket element conducts SEAD/strike once air advantage + clear lane opens');

    // Endgame PROTECT_LEAD wounded jet activates preserveAirframe
    Cmd.resetMemory();
    const endgameState = {
        turn: 135,
        teams: {
            red:   makeUnit(-10, 55, -10, { faction: 'red', hp: 55,  pylons: A2A }),
            blue:  makeUnit(20,  55, 20,  { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: { faction: 'blue', isDestroyed: true, hp: 0, matchActive: true, position: { x: 0, y: 0, z: 0 } }
        }
    };
    const endOrder = Cmd.getUnitOrder('red', endgameState, {
        turnNo: 135, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true
    });
    assert.strictEqual(endOrder.posture, 'PROTECT_LEAD');
    assert.strictEqual(endOrder.preserveAirframe, true, 'endgame PROTECT_LEAD wounded jet preserves 100pt airframe');
});

test('Asuke_03 dual playbooks: BASE_RAID commits bomb striker at tight 56m/36m while AIR_FIRST holds 4v4 air superiority', () => {
    Cmd.resetMemory();
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));
    const parity4v4 = {
        turn: 12,
        teams: {
            red:   makeUnit(-20, 55, -110, { faction: 'red', hp: 100, pylons: A2A }),
            red2:  makeUnit(15,  55, -105, { faction: 'red', hp: 100, pylons: A2A }),
            red3:  makeUnit(-5,  72, 10,   { faction: 'red', hp: 100, pylons: BOMB }),
            red4:  makeUnit(20,  68, 5,    { faction: 'red', hp: 100, pylons: RKT }),
            blue:  makeUnit(-25, 55, 85,   { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: makeUnit(25,  55, 95,   { faction: 'blue', hp: 100, pylons: A2A }),
            blue3: makeUnit(-15, 55, 160,  { faction: 'blue', hp: 100, pylons: BOMB }),
            blue4: makeUnit(20,  55, 165,  { faction: 'blue', hp: 100, pylons: RKT })
        }
    };

    // Explicit AIR_FIRST holds red3 in air superiority at 4v4 parity
    const afOrder = Cmd.getUnitOrder('red3', parity4v4, {
        turnNo: 12, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'air-first'
    });
    assert.strictEqual(afOrder.playbook, 'AIR_FIRST');
    assert.strictEqual(afOrder.priorityMode, 'air', 'AIR_FIRST holds bomb striker in air combat at 4v4 parity');

    // Explicit BASE_RAID commits bomb-carrying red3 straight to STRIKE_FLAGS even with enemy 79m away (>56m transit threshold),
    // while non-bomb escort red4 switches to air cover (79m < 110m escort threshold)!
    Cmd.resetMemory();
    const brBomber = Cmd.getUnitOrder('red3', parity4v4, {
        turnNo: 12, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'base-raid'
    });
    const brEscort = Cmd.getUnitOrder('red4', parity4v4, {
        turnNo: 12, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'base-raid'
    });
    assert.strictEqual(brBomber.playbook, 'BASE_RAID');
    assert.strictEqual(brBomber.priorityMode, 'ground', 'BASE_RAID commits bomb carrier past 79m bandit toward enemy flag');
    assert.strictEqual(brBomber.bomberCommit, true);
    assert.strictEqual(brBomber.groundTargetKind, 'flag');
    assert.strictEqual(brEscort.priorityMode, 'air', 'BASE_RAID escort wingman peels off bandit at 79m (<110m)');

    // Auto playbook deterministically mixes AIR_FIRST (even seed) and BASE_RAID (odd seed) on Turn 1
    Cmd.resetMemory();
    const autoEven = Cmd.getUnitOrder('red3', parity4v4, {
        turnNo: 1, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'auto', playbookSeed: 2
    });
    Cmd.resetMemory();
    const autoOdd = Cmd.getUnitOrder('red3', parity4v4, {
        turnNo: 1, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'auto', playbookSeed: 3
    });
    assert.strictEqual(autoEven.playbook, 'AIR_FIRST');
    assert.strictEqual(autoOdd.playbook, 'BASE_RAID');
});

test('Asuke_03 2-ship Bait & Flank SEAD splits element into flank_striker + bait and defers RTB inside 165m final drop', () => {
    Cmd.resetMemory();
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));
    const raidState = {
        turn: 28,
        teams: {
            red:   makeUnit(-30, 55, -80,  { faction: 'red', hp: 100, pylons: A2A }),
            red2:  makeUnit(30,  55, -80,  { faction: 'red', hp: 100, pylons: A2A }),
            red3:  makeUnit(-110, 65, 110, { faction: 'red', hp: 38,  pylons: BOMB }), // wounded inside 165m of Blue West flag/AAA!
            red4:  makeUnit(-40,  55, 120, { faction: 'red', hp: 85,  pylons: RKT }),
            blue:  makeUnit(-20, 55, -70,  { faction: 'blue', hp: 100, pylons: A2A }),
            blue2: makeUnit(20,  55, -60,  { faction: 'blue', hp: 100, pylons: A2A }),
            blue3: makeUnit(150, 55, -30,  { faction: 'blue', hp: 100, pylons: BOMB }),
            blue4: makeUnit(160, 55, -20,  { faction: 'blue', hp: 100, pylons: RKT })
        }
    };
    const striker = Cmd.getUnitOrder('red3', raidState, {
        turnNo: 28, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'base-raid'
    });
    const bait = Cmd.getUnitOrder('red4', raidState, {
        turnNo: 28, maxTurns: 150, gameRule: 'base-flags', groundTargets: gts, assetLossDoctrine: true, playbook: 'base-raid'
    });
    assert.strictEqual(striker.priorityMode, 'ground', 'flank_striker at 38 HP inside 165m defers RTB to complete drop');
    assert.strictEqual(striker.seadRole, 'flank_striker', 'bomb carrier assigned flank_striker');
    assert.strictEqual(striker.seadPartnerId, 'red4');
    assert.ok(striker.guardAaaId && striker.guardAaaId.includes('blue_aaa'), `guardAaaId populated (${striker.guardAaaId})`);
    assert.strictEqual(bait.priorityMode, 'ground', 'partner executes Wild Weasel bait when no enemy within 95m');
    assert.strictEqual(bait.seadRole, 'bait', 'partner assigned Wild Weasel bait');
    assert.strictEqual(bait.seadPartnerId, 'red3');
    assert.strictEqual(bait.guardAaaId, striker.guardAaaId);
});

console.log(`theater-commander-smoke: ${passed} passed, 0 failed`);
