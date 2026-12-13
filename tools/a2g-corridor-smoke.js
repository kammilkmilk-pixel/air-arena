#!/usr/bin/env node
'use strict';
// ============================================================================
// a2g-corridor-smoke.js — Phase B A2G bake approach corridor + faction targeting
// ============================================================================
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
global.CONFIG = require(path.join(ROOT, 'js/core/config.js'));
const AiMap = require(path.join(ROOT, 'js/ai/ai-map.js'));
const GT = require(path.join(ROOT, 'js/logic/ground-targets.js'));
const Doc = require(path.join(ROOT, 'js/ai/a2g-stores-doctrine.js'));

global.AirArenaAiMap = AiMap;
global.AirArenaGroundTargets = GT;

// 1) Load real nyc_theater.json + baked sidecar
const nycDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/maps/nyc_theater.json'), 'utf8'));
const nycAiRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/maps/nyc_theater.ai-map.json'), 'utf8'));
const nycAiMap = AiMap.hydrate(nycAiRaw);
assert.ok(nycAiMap && nycAiMap.roofMax, 'nyc_theater ai-map must hydrate');

GT.loadFromMapDoc(nycDoc);
assert.strictEqual(GT.list().length, 8, 'nyc_theater has 8 ground targets (4 red + 4 blue incl. dual base-end AAA)');

// 2) Faction-aware resolution: Red jet right next to Red base must target Blue, never friendly Red
const redNearOwnBase = { x: 10, y: 45, z: -220 };
const redTgt = GT.resolveStrikeTarget('red', null, redNearOwnBase);
assert.ok(redTgt && redTgt.faction === 'blue', `Red must target blue ground target, got ${redTgt && redTgt.id}`);

const blueNearOwnBase = { x: 10, y: 45, z: 220 };
const blueTgt = GT.resolveStrikeTarget('blue', null, blueNearOwnBase);
assert.ok(blueTgt && blueTgt.faction === 'red', `Blue must target red ground target, got ${blueTgt && blueTgt.id}`);

// 3) Bake A* corridor across Manhattan to enemy airbase target avoids 61m skyscraper peaks
const corr = AiMap.findBakeCorridorToPoint(nycAiMap, 10, -220, redTgt.x, redTgt.z, 42, { ipDist: 52, margin: 10 });
assert.strictEqual(corr.ok, true, 'corridor must succeed');
assert.strictEqual(corr.source, 'a2g-bake', 'corridor must use a2g-bake');
assert.ok(corr.ipPoint && Number.isFinite(corr.ipPoint.x), 'IP point computed');
assert.ok(corr.waypoints.length >= 8, `expected multi-step corridor, got ${corr.waypoints.length}`);
assert.ok(corr.ipPoint.maxRoof < 25, `IP spoke should be low-roof, got ${corr.ipPoint.maxRoof}`);
assert.ok(corr.maxRoofAlongPath < 50, `corridor should route around 61m Midtown towers, got maxRoof=${corr.maxRoofAlongPath}`);

// 4) planStrikeApproach 4 phases: transit -> ip_align -> attack_run -> egress
const transit = Doc.planStrikeApproach({ x: 10, y: 44, z: -220 }, { x: 0, y: 0, z: 1 }, redTgt, nycAiMap);
assert.strictEqual(transit.phase, 'transit', 'far distance must enter transit phase');
assert.strictEqual(transit.corridorSource, 'a2g-bake', 'transit must use a2g-bake');
assert.ok(transit.aimPos.y >= 38, 'transit safe altitude >= 38m');
assert.ok(transit.needle.includes('a2gCorridor: phase=transit'), 'transit needle present');

const ipAlign = Doc.planStrikeApproach(
    { x: redTgt.x, y: 44, z: redTgt.z - 68 },
    { x: 0, y: 0, z: 1 },
    redTgt,
    nycAiMap
);
assert.strictEqual(ipAlign.phase, 'ip_align', '68m must enter ip_align phase');
assert.ok(ipAlign.aimPos.y >= 36, 'ip_align altitude >= 36m');

const attackRun = Doc.planStrikeApproach(
    { x: redTgt.x, y: 38, z: redTgt.z - 34 },
    { x: 0, y: 0, z: 1 },
    redTgt,
    nycAiMap
);
assert.strictEqual(attackRun.phase, 'attack_run', '34m aligned must enter attack_run phase');
assert.strictEqual(attackRun.throttle, 3, 'attack_run uses controlled throttle 3');
assert.ok(attackRun.diveCue < 0, 'attack_run applies shallow dive cue');

const egress = Doc.planStrikeApproach(
    { x: redTgt.x, y: 20, z: redTgt.z + 10 },
    { x: 0, y: 0, z: 1 },
    redTgt,
    nycAiMap
);
assert.strictEqual(egress.phase, 'egress', 'past target < 18m must enter egress phase');
assert.strictEqual(egress.throttle, 5, 'egress climbs at throttle 5');
assert.ok(egress.aimPos.y >= 42, 'egress climbs to safe alt >= 42m');

// 5) shouldAutoStrikeGround gate: preserves Stage A A2A, activates for pure A2G, yields to close air threat
const stdA2aTeam = {
    id: 'red',
    pylons: [
        { id: 1, weaponType: 'fox1', state: 'standby' },
        { id: 2, weaponType: 'fox2', state: 'standby' }
    ],
    wrapper: { position: { x: 10, y: 45, z: -220 } }
};
const pureA2gTeam = {
    id: 'red',
    pylons: [
        { id: 1, weaponType: 'bomb', state: 'standby' },
        { id: 2, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 }
    ],
    wrapper: { position: { x: 10, y: 45, z: -220 } }
};
const strikeLoadoutTeam = {
    id: 'red',
    pylons: [
        { id: 1, weaponType: 'bomb', state: 'standby' },
        { id: 2, weaponType: 'fox2', state: 'standby' },
        { id: 3, weaponType: 'fox2', state: 'standby' },
        { id: 4, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 }
    ],
    wrapper: { position: { x: 10, y: 45, z: -220 } }
};
const battleFar = {
    teams: {
        red: { position: { x: 10, y: 45, z: -220 }, faction: 'red', isDestroyed: false },
        blue: { position: { x: 10, y: 45, z: 220 }, faction: 'blue', isDestroyed: false }
    }
};
const battleClose = {
    teams: {
        red: { position: { x: 10, y: 45, z: -220 }, faction: 'red', isDestroyed: false },
        blue: { position: { x: 10, y: 45, z: -180 }, faction: 'blue', isDestroyed: false }
    }
};
assert.strictEqual(Doc.shouldAutoStrikeGround(stdA2aTeam, battleFar), false, 'standard FOX loadout must not auto-strike');
assert.strictEqual(Doc.shouldAutoStrikeGround(pureA2gTeam, battleFar), true, 'pure A2G loadout with far air foes must auto-strike');
assert.strictEqual(Doc.shouldAutoStrikeGround(strikeLoadoutTeam, battleFar), true, 'strike loadout (bomb+fox2+rocket) must auto-strike when air foes are far');
assert.strictEqual(Doc.shouldAutoStrikeGround(pureA2gTeam, battleClose), false, 'pure A2G must yield when air enemy <= 75m');
assert.strictEqual(Doc.shouldAutoStrikeGround(strikeLoadoutTeam, battleClose), false, 'strike loadout must yield when air enemy <= 75m');

console.log(
    `a2g-corridor-smoke: PASS (nyc target=${redTgt.id}, wp=${corr.waypoints.length}, maxRoof=${corr.maxRoofAlongPath}m, ipRoof=${corr.ipPoint.maxRoof}m)`
);
