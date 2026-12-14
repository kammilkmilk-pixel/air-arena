#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BaseFlags = require(path.join(ROOT, 'js', 'logic', 'base-flags.js'));
const nycDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'maps', 'nyc_theater.json'), 'utf8'));

let passed = 0;
function test(name, fn) {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
}

console.log('Running base-flags-smoke...');

test('nyc_theater defines 2 runways with 3 checkpoints each + dual base-end AAA emplacements', () => {
    const runways = BaseFlags.getRunwaysForMap(nycDoc);
    assert.strictEqual(runways.length, 2);
    const redRwy = runways.find((r) => r.faction === 'red');
    const blueRwy = runways.find((r) => r.faction === 'blue');
    assert.ok(redRwy && blueRwy);
    assert.strictEqual(redRwy.checkpoints.length, 3, 'Red runway has 3 checkpoints (W, C, E)');
    assert.strictEqual(blueRwy.checkpoints.length, 3, 'Blue runway has 3 checkpoints (W, C, E)');
    assert.deepStrictEqual(redRwy.checkpoints.map((c) => c.x), [-64, 10, 84]);
    assert.deepStrictEqual(blueRwy.checkpoints.map((c) => c.x), [-64, 10, 84]);

    const aaas = (nycDoc.groundTargets || []).filter((g) => g.kind === 'aaa');
    const redAaas = aaas.filter((g) => g.faction === 'red');
    const blueAaas = aaas.filter((g) => g.faction === 'blue');
    assert.strictEqual(redAaas.length, 2, 'Red base has 2 AAA emplacements (both ends)');
    assert.strictEqual(blueAaas.length, 2, 'Blue base has 2 AAA emplacements (both ends)');
    assert.ok(redAaas.some((g) => g.x < -50) && redAaas.some((g) => g.x > 50), 'Red AAA at W and E ends');
    assert.ok(blueAaas.some((g) => g.x < -50) && blueAaas.some((g) => g.x > 50), 'Blue AAA at W and E ends');
    const combined = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    assert.ok(combined.every((g) => g.hp === 50), 'All nyc_theater ground targets and flags have 50 HP');
});

test('buildCombinedGroundTargets adds 6 flags only in base-flags mode', () => {
    const std = BaseFlags.buildCombinedGroundTargets(nycDoc, 'standard');
    const ctf = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    assert.strictEqual(std.filter((g) => g.kind === 'flag').length, 0);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag').length, 6);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag' && g.faction === 'red').length, 3);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag' && g.faction === 'blue').length, 3);
});

test('computeBaseSpawnSpots keeps all 8 jets over own airport runway with uniform right-90 deg headings and high/low 4v4 tiers', () => {
    const runways = BaseFlags.getRunwaysForMap(nycDoc);
    const redRwy = runways.find((r) => r.faction === 'red');
    const blueRwy = runways.find((r) => r.faction === 'blue');
    for (const mode of ['1v1', '2v2', '3v3', '4v4']) {
        const spots = BaseFlags.computeBaseSpawnSpots({ mapDoc: nycDoc, mode, altitude: 52 });
        for (const id of ['red', 'red2', 'red3', 'red4']) {
            assert.strictEqual(spots[id].yaw, -Math.PI / 2, `${mode} ${id} heading must be -PI/2 (West along Red runway)`);
            assert.ok(Math.abs(spots[id].x - redRwy.x) <= redRwy.halfW - 20, `${mode} ${id} x=${spots[id].x} must stay over Red runway`);
            assert.ok(Math.abs(spots[id].z - redRwy.z) <= 10, `${mode} ${id} z=${spots[id].z} must stay inside Red runway width`);
        }
        for (const id of ['blue', 'blue2', 'blue3', 'blue4']) {
            assert.strictEqual(spots[id].yaw, Math.PI / 2, `${mode} ${id} heading must be +PI/2 (East along Blue runway)`);
            assert.ok(Math.abs(spots[id].x - blueRwy.x) <= blueRwy.halfW - 20, `${mode} ${id} x=${spots[id].x} must stay over Blue runway`);
            assert.ok(Math.abs(spots[id].z - blueRwy.z) <= 10, `${mode} ${id} z=${spots[id].z} must stay inside Blue runway width`);
        }
    }
    const s4 = BaseFlags.computeBaseSpawnSpots({ mapDoc: nycDoc, mode: '4v4', altitude: 52 });
    assert.strictEqual(s4.red.y, 52, 'Element 1 low row');
    assert.strictEqual(s4.red2.y, 52, 'Element 1 low row');
    assert.strictEqual(s4.red3.y, 66, 'Element 2 high row (+14m)');
    assert.strictEqual(s4.red4.y, 66, 'Element 2 high row (+14m)');
    assert.strictEqual(s4.blue.y, 52);
    assert.strictEqual(s4.blue2.y, 52);
    assert.strictEqual(s4.blue3.y, 66);
    assert.strictEqual(s4.blue4.y, 66);
    const smSrc = fs.readFileSync(path.join(ROOT, 'js', 'core', 'state-machine.js'), 'utf8');
    const keepStart = smSrc.indexOf('keepSpawnFacing()');
    const keepSlice = keepStart >= 0 ? smSrc.slice(keepStart, smSrc.indexOf('faceOpponent(', keepStart)) : '';
    assert.ok(keepSlice.includes('return true;') && !keepSlice.includes('return false;'),
        'keepSpawnFacing() must always return true so setAIEnabled never snaps AI jets back to nose-on');
});

test('evaluateLandingTouchdown accepts safe friendly checkpoint landing and rejects enemy/steep/fast/inverted', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    const runways = BaseFlags.getRunwaysForMap(nycDoc);

    // Safe touchdown on Red middle flag (10, 0.8, -255)
    const ok = BaseFlags.evaluateLandingTouchdown(
        { x: 12, y: 0.8, z: -255 },
        { forwardY: -0.15, upY: 0.96 },
        { id: 'red', throttle: 2.0 },
        { teamId: 'red', minH: 0.5, groundTargets: gts, runways }
    );
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.checkpoint.id, 'flag_red_c');

    // Reject enemy Blue runway
    const wrongBase = BaseFlags.evaluateLandingTouchdown(
        { x: 10, y: 0.8, z: 255 },
        { forwardY: -0.1, upY: 0.98 },
        { id: 'red', throttle: 2.0 },
        { teamId: 'red', minH: 0.5, groundTargets: gts, runways }
    );
    assert.strictEqual(wrongBase.ok, false);

    // Reject steep lawn-dart dive
    const steep = BaseFlags.evaluateLandingTouchdown(
        { x: 10, y: 0.8, z: -255 },
        { forwardY: -0.82, upY: 0.5 },
        { id: 'red', throttle: 2.0 },
        { teamId: 'red', minH: 0.5, groundTargets: gts, runways }
    );
    assert.strictEqual(steep.ok, false);

    // Reject inverted attitude
    const inverted = BaseFlags.evaluateLandingTouchdown(
        { x: 10, y: 0.8, z: -255 },
        { forwardY: -0.1, upY: -0.5 },
        { id: 'red', throttle: 2.0 },
        { teamId: 'red', minH: 0.5, groundTargets: gts, runways }
    );
    assert.strictEqual(inverted.ok, false);

    // Reject full afterburner without landing assist
    const tooFast = BaseFlags.evaluateLandingTouchdown(
        { x: 10, y: 0.8, z: -255 },
        { forwardY: -0.1, upY: 0.98 },
        { id: 'red', throttle: 5.0, landingArmed: false },
        { teamId: 'red', minH: 0.5, groundTargets: gts, runways }
    );
    assert.strictEqual(tooFast.ok, false);
});

test('rearmTeamPylons replaces loadout, restores HP, flares, chaff, and rocket pod ammo', () => {
    const team = {
        hp: 32,
        flareAmmo: 0,
        chaffAmmo: 1,
        gunHeat: 85,
        stalled: true,
        pylons: [
            { id: 1, weaponType: 'fox1', state: 'empty' },
            { id: 2, weaponType: 'fox2', state: 'empty' },
            { id: 3, weaponType: 'fox2', state: 'empty' },
            { id: 4, weaponType: 'fox1', state: 'empty' }
        ]
    };
    const ok = BaseFlags.rearmTeamPylons(team, ['bomb', 'fox2', 'rocket', 'empty'], { maxHp: 100, flareAmmo: 3, chaffAmmo: 3, rocketPodAmmo: 6 });
    assert.strictEqual(ok, true);
    assert.strictEqual(team.hp, 100);
    assert.strictEqual(team.flareAmmo, 3);
    assert.strictEqual(team.chaffAmmo, 3);
    assert.strictEqual(team.gunHeat, 0);
    assert.strictEqual(team.stalled, false);
    assert.deepStrictEqual(team.pylons.map((p) => `${p.weaponType}:${p.state}`), ['bomb:standby', 'fox2:standby', 'rocket:standby', 'empty:empty']);
    assert.strictEqual(team.pylons[2].ammo, 6);
});

test('evaluateFlagVictory triggers defeat only when all 3 flags of a team are destroyed', () => {
    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    assert.strictEqual(BaseFlags.evaluateFlagVictory(gts).gameOver, false);

    // Destroy 2 Red flags -> still alive
    const redFlags = gts.filter((g) => g.kind === 'flag' && g.faction === 'red');
    redFlags[0].destroyed = true; redFlags[0].hp = 0;
    redFlags[1].destroyed = true; redFlags[1].hp = 0;
    const twoDown = BaseFlags.evaluateFlagVictory(gts);
    assert.strictEqual(twoDown.gameOver, false);
    assert.strictEqual(twoDown.redAlive, 1);

    // Destroy 3rd Red flag -> Blue wins!
    redFlags[2].destroyed = true; redFlags[2].hp = 0;
    const redWiped = BaseFlags.evaluateFlagVictory(gts);
    assert.strictEqual(redWiped.gameOver, true);
    assert.strictEqual(redWiped.reason, 'red_flags_destroyed');
    assert.ok(redWiped.winner.includes('BLUE'));

    // Destroy all 3 Blue flags on same turn -> Draw
    gts.filter((g) => g.kind === 'flag' && g.faction === 'blue').forEach((f) => { f.destroyed = true; f.hp = 0; });
    const draw = BaseFlags.evaluateFlagVictory(gts);
    assert.strictEqual(draw.gameOver, true);
    assert.strictEqual(draw.reason, 'flags_draw');
});

test('planAaaFireForTurn uses 125m range, slightly reduced 6-dmg hits, and mandatory fire-1-turn / pause-1-turn cycle', () => {
    assert.strictEqual(BaseFlags.AAA_CONFIG.damagePerHit, 6, 'AAA damagePerHit should be reduced to 6');
    assert.strictEqual(BaseFlags.AAA_CONFIG.fireOneCoolOne, true, 'AAA fireOneCoolOne must be enabled');
    const gts = nycDoc.groundTargets.map((g) => Object.assign({}, g, { gunHeat: 0, cooldownTurns: 0 }));

    // 1) Shorter range (125m): enemy at 145m from Red West AAA (-96, -205) is out of range (0 shots)
    const outOfRange = BaseFlags.planAaaFireForTurn({
        turnNo: 1,
        stepsPerTurn: 100,
        groundTargets: gts,
        aircrafts: [{ id: 'blue', faction: 'blue', alive: true, samplePos: () => ({ x: -96, y: 35, z: -60 }) }] // 148m away
    });
    assert.strictEqual(outOfRange.shots.length, 0, 'target beyond 125m must be out of AAA range');

    // 2) Mandatory 1-turn fire / 1-turn pause cycle: T1 fires -> T2 pauses -> T3 fires -> T4 pauses!
    const freshGts = nycDoc.groundTargets.map((g) => Object.assign({}, g, { gunHeat: 0, cooldownTurns: 0 }));
    const acInRange = [
        { id: 'blue', faction: 'blue', alive: true, samplePos: (r) => ({ x: -115 + r * 35, y: 32, z: -155 }) },
        { id: 'red',  faction: 'red',  alive: true, samplePos: () => ({ x: -96, y: 20, z: -200 }) }
    ];
    const redWest = freshGts.find((g) => g.id === 'gt_red_aaa');
    let totalHits = 0;
    for (let t = 1; t <= 4; t++) {
        const res = BaseFlags.planAaaFireForTurn({ turnNo: t, stepsPerTurn: 100, groundTargets: freshGts, aircrafts: acInRange });
        const redShots = res.shots.filter((s) => s.aaaId === 'gt_red_aaa');
        assert.strictEqual(res.hitsByTeam.red, undefined, 'Red AAA must never hit friendly Red');
        if (t % 2 === 1) {
            assert.ok(redShots.length > 0, `Turn ${t} (odd) must fire`);
            assert.strictEqual(redWest.cooldownTurns, 1, `Turn ${t} firing must arm 1-turn mandatory cooldown`);
            assert.strictEqual(redWest.gunHeat, 1, `Turn ${t} firing must raise gunHeat to 1`);
            const blueHits = res.hitsByTeam.blue || [];
            blueHits.forEach((h) => assert.strictEqual(h.damage, 6, 'each AAA hit must deal 6 damage'));
            totalHits += blueHits.length;
        } else {
            assert.strictEqual(redShots.length, 0, `Turn ${t} (even) must hold fire during mandatory 1-turn pause`);
            assert.strictEqual(redWest.cooldownTurns, 0, `Turn ${t} pause must clear cooldown for next turn`);
            assert.strictEqual(redWest.gunHeat, 0, `Turn ${t} pause must cool gunHeat back to 0`);
        }
    }
    assert.ok(totalHits >= 2, `accurate AAA should still score >=2 hits across 2 active bursts, got ${totalHits}`);

    // 5) LOS blocked by building -> 0 shots
    const losGts = nycDoc.groundTargets.map((g) => Object.assign({}, g, { gunHeat: 0 }));
    const blocked = BaseFlags.planAaaFireForTurn({
        turnNo: 1,
        stepsPerTurn: 100,
        groundTargets: losGts,
        aircrafts: [{ id: 'blue', faction: 'blue', alive: true, samplePos: () => ({ x: -96, y: 30, z: -160 }) }],
        isLosBlocked: () => true
    });
    assert.strictEqual(blocked.shots.length, 0, 'LOS-blocked AAA must not fire through skyscrapers');
});

test('AAA manual turret slew rate is capped at 15 deg/turn (blind-side flank delays fire; high crossing speed evades)', () => {
    assert.strictEqual(BaseFlags.AAA_CONFIG.slewMaxDegPerTurn, 15, 'AAA slewMaxDegPerTurn must be 15');

    // 1) Blind-side flank target (~85 deg East of Red West AAA initial South-facing bore):
    //    AAA must crank 15 deg/turn with 0 shots on Turns 1..4 before finally aligning & firing around Turn 5-6!
    const gts = nycDoc.groundTargets.map((g) => Object.assign({}, g, { gunHeat: 0, cooldownTurns: 0, aimDir: null }));
    const flankAc = [{ id: 'blue', faction: 'blue', alive: true, samplePos: () => ({ x: -96 + 60, y: 25, z: -205 }) }];
    const redWest = gts.find((g) => g.id === 'gt_red_aaa');
    let firstFireTurn = null;
    for (let t = 1; t <= 8; t++) {
        const before = redWest.aimDir ? Object.assign({}, redWest.aimDir) : BaseFlags.defaultAaaAimDir('red');
        const res = BaseFlags.planAaaFireForTurn({ turnNo: t, stepsPerTurn: 100, groundTargets: gts, aircrafts: flankAc });
        const after = redWest.aimDir;
        const dot = Math.max(-1, Math.min(1, before.x * after.x + before.y * after.y + before.z * after.z));
        const movedDeg = Math.acos(dot) * 180 / Math.PI;
        assert.ok(movedDeg <= 15.05, `Turn ${t} AAA slew ${movedDeg.toFixed(2)} deg must not exceed 15 deg/turn`);
        const fired = res.shots.some((s) => s.aaaId === 'gt_red_aaa');
        if (fired && firstFireTurn == null) firstFireTurn = t;
    }
    assert.ok(firstFireTurn >= 5 && firstFireTurn <= 7, `90-deg blind-side target should take 5-7 turns of 15 deg/turn cranking before first fire (got T${firstFireTurn})`);

    // 2) Fast crossing fighter right overhead/beam (~35 deg/turn angular speed > 15 deg/turn slew) evades hits!
    const fastGts = nycDoc.groundTargets.map((g) => Object.assign({}, g, { gunHeat: 0, cooldownTurns: 0, aimDir: null }));
    const crossingAc = [{
        id: 'blue', faction: 'blue', alive: true,
        samplePos: (r) => ({ x: -96 - 18 + r * 36, y: 22, z: -175 }) // ~55 deg angular sweep across 1 turn!
    }];
    const resFast = BaseFlags.planAaaFireForTurn({ turnNo: 1, stepsPerTurn: 100, groundTargets: fastGts, aircrafts: crossingAc });
    const fastHits = (resFast.hitsByTeam.blue || []).length;
    assert.strictEqual(fastHits, 0, `fast crossing jet (~55 deg/turn) must out-turn 15 deg/turn manual AAA (got ${fastHits} hits)`);
});

test('resolveGunsForStep strafing enemy ground flag executes cleanly with no TDZ ReferenceError', () => {
    const vm = require('vm');
    class Vec3 {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
        clone() { return new Vec3(this.x, this.y, this.z); }
        sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
        add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
        addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
        dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
        distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
        normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
        applyQuaternion() { return this; }
    }
    const flag = { id: 'flag_blue_c', faction: 'blue', kind: 'flag', x: 10, y: 0, z: 255, radius: 11, hp: 100, destroyed: false };
    let dmgCalled = 0;
    const sandbox = {
        THREE: { Vector3: Vec3, Quaternion: class Q {} },
        CONFIG: { weapons: { gun: { elevation: 0, gravityMult: 1 } }, rules: { gravity: 9.8, stepsPerTurn: 100 }, aircrafts: { mig21: { throttleStats: { 3: { gunAngleMult: 1, gunRangeMult: 1 } } } } },
        GUN_RANGE: 45,
        GUN_ANGLE: Math.PI / 12,
        combatActiveIds: () => ['red'],
        combatFactionOf: (id) => (id.startsWith('blue') ? 'blue' : 'red'),
        getPosAt: () => new Vec3(10, 2.0, 235),
        getQuatAt: () => ({}),
        teams: {
            red: {
                id: 'red',
                type: 'mig21',
                isDestroyed: false,
                throttle: 3,
                chain: [{ fire: 'gun', throttle: 3 }],
                pathPoints: [new Vec3(10, 2, 235), new Vec3(10, 2, 240)],
                pathQuats: [{}, {}]
            }
        },
        AirArenaGroundTargets: {
            list: () => [flag],
            applyBlastDamage: (pos, rad, dmg) => {
                dmgCalled += dmg;
                flag.hp -= dmg;
                return [{ id: flag.id, damage: dmg, destroyed: flag.hp <= 0, hp: flag.hp }];
            }
        }
    };
    const crSrc = fs.readFileSync(path.join(ROOT, 'js', 'logic', 'combat-resolution.js'), 'utf8');
    vm.runInNewContext(crSrc, sandbox);
    const ctx = { death: { red: -1 }, hp: { red: 100 }, log: { red: {}, vfxTriggers: [] } };
    sandbox.resolveGunsForStep(5, 0.05, ctx);
    assert.ok(dmgCalled > 0, `expected gun strafing to damage enemy flag, got dmg=${dmgCalled}`);
});

test('base-flags turn limit is 300 turns (standard stays 150) and breaks ties by surviving flags', () => {
    assert.strictEqual(BaseFlags.BASE_FLAGS_MAX_TURNS, 300);
    assert.strictEqual(BaseFlags.getMaxTurnsForRule('base-flags', 150), 300);
    assert.strictEqual(BaseFlags.getMaxTurnsForRule('standard', 150), 150);

    const gts = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    assert.ok(BaseFlags.evaluateTimeLimitWinner(gts, 300).includes('DRAW'));
    const blueFlag = gts.find((g) => g.kind === 'flag' && g.faction === 'blue');
    blueFlag.destroyed = true; blueFlag.hp = 0;
    const redLead = BaseFlags.evaluateTimeLimitWinner(gts, 300);
    assert.ok(redLead.includes('RED TEAM 勝利') && redLead.includes('300'), `expected RED win at 300, got ${redLead}`);
});

test('evaluateAssetLossWinner settles non-complete endings by higher combined aircraft + ground facility loss losing', () => {
    const mkGts = () => BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags').map((g) => ({ ...g, hpMax: g.hp, destroyed: false }));

    // 1. Red loses 1 fighter (100), Blue loses 1 AAA (40) -> Red loss higher -> Blue wins
    const gts1 = mkGts();
    gts1.find((g) => g.faction === 'blue' && g.kind === 'aaa').destroyed = true;
    const teams1 = {
        red:   { matchActive: true, hp: 0, isDestroyed: true },
        red2:  { matchActive: true, hp: 100, isDestroyed: false },
        blue:  { matchActive: true, hp: 100, isDestroyed: false },
        blue2: { matchActive: true, hp: 100, isDestroyed: false }
    };
    const r1 = BaseFlags.evaluateAssetLossWinner({ teams: teams1, groundTargets: gts1, contextLabel: '回合上限 300' });
    assert.strictEqual(r1.winnerFaction, 'blue');
    assert.strictEqual(r1.decidedBy, 'asset_loss');
    assert.strictEqual(r1.red.totalLoss, 100);
    assert.strictEqual(r1.blue.totalLoss, 40);
    assert.ok(r1.winnerText.includes('BLUE TEAM 勝利'));

    // 2. Both lose 1 fighter (100 each), Blue also loses 1 radar (50) + 1 flag (60) -> Blue loss 210 > Red 100 -> Red wins
    const gts2 = mkGts();
    gts2.find((g) => g.faction === 'blue' && g.kind === 'radar').destroyed = true;
    gts2.find((g) => g.faction === 'blue' && g.kind === 'flag').destroyed = true;
    const teams2 = {
        red:   { matchActive: true, hp: 0, isDestroyed: true },
        red2:  { matchActive: true, hp: 100, isDestroyed: false },
        blue:  { matchActive: true, hp: 0, isDestroyed: true },
        blue2: { matchActive: true, hp: 100, isDestroyed: false }
    };
    const r2 = BaseFlags.evaluateAssetLossWinner({ teams: teams2, groundTargets: gts2 });
    assert.strictEqual(r2.winnerFaction, 'red');
    assert.strictEqual(r2.red.totalLoss, 100);
    assert.strictEqual(r2.blue.totalLoss, 210);

    // 3. Mutual aircraft wipeout (both lost all 2 jets = 200), Red also lost depot (50) -> Red 250 > Blue 200 -> Blue wins
    const gts3 = mkGts();
    gts3.find((g) => g.faction === 'red' && g.kind === 'depot').destroyed = true;
    const teams3 = {
        red:   { matchActive: true, hp: 0, isDestroyed: true },
        red2:  { matchActive: true, hp: 0, isDestroyed: true },
        blue:  { matchActive: true, hp: 0, isDestroyed: true },
        blue2: { matchActive: true, hp: 0, isDestroyed: true }
    };
    const r3 = BaseFlags.evaluateAssetLossWinner({ teams: teams3, groundTargets: gts3, contextLabel: '雙方全滅' });
    assert.strictEqual(r3.winnerFaction, 'blue');
    assert.strictEqual(r3.red.totalLoss, 250);
    assert.strictEqual(r3.blue.totalLoss, 200);

    // 4. Zero destroyed assets: tie broken by cumulative HP damage taken
    const gts4 = mkGts();
    const teams4 = {
        red:  { matchActive: true, hp: 55, isDestroyed: false },
        blue: { matchActive: true, hp: 90, isDestroyed: false }
    };
    const r4 = BaseFlags.evaluateAssetLossWinner({ teams: teams4, groundTargets: gts4 });
    assert.strictEqual(r4.winnerFaction, 'blue');
    assert.strictEqual(r4.decidedBy, 'hp_damage');
    assert.strictEqual(r4.red.totalHpLost, 45);
    assert.strictEqual(r4.blue.totalHpLost, 10);

    // 5. Truly identical losses & HP -> DRAW
    const gts5 = mkGts();
    const teams5 = {
        red:  { matchActive: true, hp: 100, isDestroyed: false },
        blue: { matchActive: true, hp: 100, isDestroyed: false }
    };
    const r5 = BaseFlags.evaluateAssetLossWinner({ teams: teams5, groundTargets: gts5 });
    assert.strictEqual(r5.winnerFaction, 'draw');
    assert.strictEqual(r5.decidedBy, 'draw');
});

test('source wiring connects index.html, combat, render, and ui cleanly', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const cr = fs.readFileSync(path.join(ROOT, 'js', 'logic', 'combat-resolution.js'), 'utf8');
    const ct = fs.readFileSync(path.join(ROOT, 'js', 'logic', 'combat-turn.js'), 'utf8');
    const rend = fs.readFileSync(path.join(ROOT, 'js', 'view', 'render.js'), 'utf8');

    assert.ok(html.includes('js/logic/base-flags.js'), 'index.html loads base-flags.js');
    assert.ok(html.includes('id="catalog-rule-section"'), 'index.html has rule selector');
    assert.ok(html.includes('id="base-flags-hud"'), 'index.html has top flag HUD');
    assert.ok(html.includes('id="rearm-modal"'), 'index.html has rearm modal');
    assert.ok(cr.includes('AirArenaBaseFlags.evaluateLandingTouchdown'), 'combat-resolution hooks landing touchdown');
    assert.ok(ct.includes('AirArenaBaseFlags.planAaaFireForTurn'), 'combat-turn hooks AAA autocannon');
    assert.ok(ct.includes('AirArenaBaseFlags.evaluateFlagVictory'), 'combat-turn hooks 3-flag victory');
    assert.ok(ct.includes('AirArenaBaseFlags.evaluateAssetLossWinner'), 'combat-turn hooks asset-loss non-complete settlement');
    assert.ok(rend.includes('_aaaTracerPool'), 'render.js renders AAA tracers');
});

console.log(`base-flags-smoke: ${passed} passed, 0 failed`);
