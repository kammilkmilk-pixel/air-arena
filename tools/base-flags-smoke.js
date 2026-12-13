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
});

test('buildCombinedGroundTargets adds 6 flags only in base-flags mode', () => {
    const std = BaseFlags.buildCombinedGroundTargets(nycDoc, 'standard');
    const ctf = BaseFlags.buildCombinedGroundTargets(nycDoc, 'base-flags');
    assert.strictEqual(std.filter((g) => g.kind === 'flag').length, 0);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag').length, 6);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag' && g.faction === 'red').length, 3);
    assert.strictEqual(ctf.filter((g) => g.kind === 'flag' && g.faction === 'blue').length, 3);
});

test('computeBaseSpawnSpots spawns each team above its own base facing enemy across 1v1..4v4', () => {
    for (const mode of ['1v1', '2v2', '3v3', '4v4']) {
        const spots = BaseFlags.computeBaseSpawnSpots({ mapDoc: nycDoc, mode, altitude: 52 });
        assert.ok(spots.red.z < -230 && spots.red.z > -275, `${mode} red spawns over Red base (${spots.red.z})`);
        assert.ok(spots.blue.z > 230 && spots.blue.z < 275, `${mode} blue spawns over Blue base (${spots.blue.z})`);
        assert.strictEqual(spots.red.yaw, 0, 'Red faces South toward Blue base');
        assert.strictEqual(spots.blue.yaw, Math.PI, 'Blue faces North toward Red base');
        assert.strictEqual(spots.red4.y, 52);
        assert.strictEqual(spots.blue4.y, 52);
    }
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

test('planAaaFireForTurn fires weakened-aim bursts at nearby enemies, ignores friendlies & LOS-blocked targets', () => {
    const gts = nycDoc.groundTargets;
    // Blue aircraft flying laterally past Red West AAA (-96, -205) at ~65m distance
    let totalShots = 0;
    let totalHits = 0;
    for (let turn = 1; turn <= 30; turn++) {
        const res = BaseFlags.planAaaFireForTurn({
            turnNo: turn,
            stepsPerTurn: 100,
            groundTargets: gts,
            aircrafts: [
                {
                    id: 'blue',
                    faction: 'blue',
                    alive: true,
                    samplePos: (r) => ({ x: -130 + r * 60, y: 38 + Math.sin(r * 3) * 6, z: -155 })
                },
                {
                    id: 'red',
                    faction: 'red',
                    alive: true,
                    samplePos: () => ({ x: -96, y: 20, z: -200 }) // friendly right on top of Red AAA
                }
            ]
        });
        assert.ok(res.shots.length > 0, 'Red AAA should fire at hostile Blue in range');
        assert.strictEqual(res.hitsByTeam.red, undefined, 'Red AAA must never hit friendly Red');
        totalShots += res.shots.length;
        const bHits = res.hitsByTeam.blue || [];
        assert.ok(bHits.length <= BaseFlags.AAA_CONFIG.maxHitsPerGunPerTurn * 2, 'hits capped per gun');
        totalHits += bHits.length;
    }
    const hitRate = totalHits / Math.max(1, totalShots);
    assert.ok(hitRate < 0.28, `AAA aim must be appropriately weakened (<28% hit rate), got ${(hitRate * 100).toFixed(1)}%`);

    // LOS blocked by building -> 0 shots
    const blocked = BaseFlags.planAaaFireForTurn({
        turnNo: 1,
        stepsPerTurn: 100,
        groundTargets: gts,
        aircrafts: [{ id: 'blue', faction: 'blue', alive: true, samplePos: () => ({ x: -96, y: 30, z: -160 }) }],
        isLosBlocked: () => true
    });
    assert.strictEqual(blocked.shots.length, 0, 'LOS-blocked AAA must not fire through skyscrapers');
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
    assert.ok(rend.includes('_aaaTracerPool'), 'render.js renders AAA tracers');
});

console.log(`base-flags-smoke: ${passed} passed, 0 failed`);
