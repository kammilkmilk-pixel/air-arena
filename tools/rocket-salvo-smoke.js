// ============================================================================
// rocket-salvo-smoke.js — human 1–3 per nest, ammo cap, AI default 3, persist
// ============================================================================
'use strict';

const path = require('path');
const assert = require('assert');

const store = {};
global.localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
};

global.CONFIG = require(path.join(__dirname, '../js/core/config.js'));
require(path.join(__dirname, '../js/logic/rocket.js'));
const R = global.AirArenaRocket;
assert(R, 'AirArenaRocket missing');

assert.strictEqual(R.salvoPerTurn(), 3, 'CONFIG default salvo remains 3 (AI fallback)');
assert.strictEqual(R.salvoPickerMax(), 3, 'picker max is 3 per nest per turn');
assert.strictEqual(R.sanitizeSalvoCount(0), 1);
assert.strictEqual(R.sanitizeSalvoCount(99), 3);
assert.strictEqual(R.sanitizeSalvoCount(2, 7), 2);
assert.strictEqual(R.sanitizeSalvoCount(9, 7), 3, '7 left still caps at 3/nest');
assert.strictEqual(R.sanitizeSalvoCount('x', 4), 3);

const human = {
    id: 'red',
    aiEnabled: false,
    matchSeatId: 'red-1',
    matchLoadout: 'fox2-rocket',
    rocketSalvoCount: 3,
    pylons: [{ id: 4, weaponType: 'rocket', state: 'armed', ammo: 7, ammoMax: 9 }]
};
assert.strictEqual(R.remainingFiringPodAmmo(human), 7);
assert.strictEqual(R.getTeamSalvoCount(human), 3);
human.rocketSalvoCount = 9;
assert.strictEqual(R.getTeamSalvoCount(human), 3, 'human pick 9 with 7 ammo still fires 3/nest');
assert.strictEqual(R.setTeamSalvoCount(human, 5), 3);
assert.strictEqual(human.rocketSalvoCount, 3);
assert.strictEqual(R.loadPersistedSalvo('red-1', 'fox2-rocket'), 3, 'persist clamps 5→3 per nest');
assert.strictEqual(R.loadPersistedSalvo('red-1', 'strike'), null, 'other loadout stays default');

const ai = {
    id: 'blue',
    aiEnabled: true,
    rocketSalvoCount: 9,
    pylons: [{ id: 4, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 }]
};
assert.strictEqual(R.getTeamSalvoCount(ai), 3, 'AI ignores picker and keeps default 3');
ai.pylons[0].ammo = 2;
assert.strictEqual(R.getTeamSalvoCount(ai), 2, 'AI uses remaining when less than 3');

const delay = R.launchDelaySteps();
assert.strictEqual(R.launchStepForIndex(0, 3), delay);
assert.strictEqual(R.launchStepForIndex(1, 3), delay + R.intervalSteps());
assert.strictEqual(R.launchStepForIndex(2, 3), delay + 2 * R.intervalSteps());
const last9 = R.launchStepForIndex(8, 9);
assert.ok(last9 <= 100, '9-round salvo must fit in the turn, last=' + last9);
assert.ok(R.launchStepForIndex(1, 9) < R.launchStepForIndex(2, 9), 'compressed salvo stays ordered');

const fs = require('fs');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
assert.ok(/id="sms-salvo-picker"/.test(html) && /id="ops-wpn-salvo"/.test(html), 'stepper roots present');
assert.ok(/data-salvo-delta="-1"/.test(html) && /data-salvo-delta="1"/.test(html), 'minus/plus stepper');
assert.ok(!/sms-salvo-grid|ops-wpn-salvo-grid|data-salvo="9"/.test(html), '1–9 grid must be gone');
assert.strictEqual((html.match(/class="sms-salvo-step"/g) || []).length, 2);
assert.strictEqual((html.match(/class="ops-salvo-step"/g) || []).length, 2);

const hudSrc = fs.readFileSync(path.join(__dirname, '../js/view/hud.js'), 'utf8');
assert.ok(!/lcos-rocket-commit-x/.test(hudSrc), 'no commit X in the VT circle');
assert.ok(!/齊射×\$\{salvoN\}·鎖定/.test(hudSrc), 'rocket HUD must not keep 鎖定 after commit');
assert.ok(/paintPipperColor\(false, '#d0d0d0'\)/.test(hudSrc), 'enclose-without-ENT is darker white');
assert.ok(!/lcosPipper\.style\.opacity = '0\.4'/.test(hudSrc), 'enclose must not lower opacity');
assert.ok(/if \(queued && vtHit\) \{\s*paintPipperColor\(true\)/.test(hudSrc), 'ENT + enclose goes red');

const rocketSrc = fs.readFileSync(path.join(__dirname, '../js/logic/rocket.js'), 'utf8');
assert.ok(/ATAroocket\.glb/.test(fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8')),
    'rocket mesh is ATAroocket.glb');
assert.ok(/if \(typeof rocketMeshBase !== 'undefined' && rocketMeshBase\) \{\s*body = rocketMeshBase\.clone\(\)/.test(rocketSrc),
    'in-flight rocket prefers ATAroocket over FOX-2 mesh');
assert.ok(/body\.scale\.multiplyScalar\(bodyScale\)/.test(rocketSrc),
    'flightBodyScale multiplies store scale so ATAroocket matches FOX-2 world size');
assert.ok(!/body\.scale\.set\(bodyScale, bodyScale, bodyScale\)/.test(rocketSrc),
    'does not overwrite unit-normalized store scale');
assert.ok(!/intensity = 0\.45 \+ 0\.25 \* Math\.sin/.test(rocketSrc), 'no nest idle glow at commit');
assert.ok(/Nest flame waits for actual launch/.test(rocketSrc), 'flame comment documents launch-only');
assert.ok(/commitHot \? 0xff0055 : \(enclosed \? 0xd0d0d0/.test(rocketSrc), '3D VT ring darker white until ENT');
assert.ok(!/showCommitX/.test(rocketSrc), '3D VT disc has no commit X');
assert.ok(/function rocketTrailColor/.test(rocketSrc), 'trail yellow-brown then black smoke');
assert.ok(/function rocketTrailSoftMap/.test(rocketSrc), 'soft/smoky trail map');
assert.ok(/function makeTrailSoftMap/.test(rocketSrc), 'shared trail-feather map for FOX + rockets');
assert.ok(/tailFade/.test(rocketSrc), 'trail tail feathers out (not uniform)');
assert.ok(/tailFeather/.test(rocketSrc), 'trail rebuilds with tail feather map');
const renderSrc = fs.readFileSync(path.join(__dirname, '../js/view/render.js'), 'utf8');
assert.ok(!/mBody\.scale\.set\(2\.5, 2\.5, 2\.5\)/.test(renderSrc), 'FOX in-flight must not scale.set overwrite');
assert.ok(/applyWeaponFlightVisualScale\(mBody/.test(renderSrc), 'FOX in-flight uses flight scale helper');
assert.ok(/makeTrailSoftMap\(\{ rgbFromAlpha: true \}\)/.test(renderSrc), 'FOX-1/FOX-2 trails use the same tail-feather map');
assert.ok(/userData\.tailFeather = true/.test(renderSrc), 'FOX trail meshes rebuild with tail feather');
assert.ok(!/createLinearGradient\(0, 0, 128, 0\)/.test(renderSrc), 'FOX trail must not use the old hard ribbon gradient');
assert.ok(/flightTrailPts: 16/.test(fs.readFileSync(path.join(__dirname, '../js/core/config.js'), 'utf8')), 'short exhaust ribbon');
assert.ok(!/armExclusivePod/.test(rocketSrc), 'nests may be armed together');

const smSrc = fs.readFileSync(path.join(__dirname, '../js/core/state-machine.js'), 'utf8');
assert.ok(!/if \(t\.weapon === 'rocket'\) AirArenaRocket\.armRocketPylons/.test(smSrc),
    'entering rocket mode must not mass-arm both nests');
assert.ok(/t\.aiEnabled && typeof AirArenaRocket !== 'undefined' && AirArenaRocket\.armRocketPylons/.test(smSrc),
    'AI may still arm nests when it queues rockets');

const dual = {
    id: 'red',
    aiEnabled: false,
    rocketSalvoCount: 9,
    pylons: [
        { id: 1, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 },
        { id: 4, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 }
    ]
};
assert.strictEqual(R.firingPods(dual).length, 0, 'standby nests stay unused until clicked');
assert.strictEqual(R.aimPods(dual).length, 2, 'aim/preview uses ammo-bearing standby nests');
R.armRocketPylons(dual);
assert.strictEqual(dual.pylons.filter((p) => p.state === 'armed').length, 2, 'armRocketPylons may arm both (optional)');
assert.strictEqual(R.firingPods(dual).length, 2);
assert.strictEqual(R.remainingFiringPodAmmo(dual), 9, 'magazines stay 9 each — cap is not 18');
assert.strictEqual(R.getTeamSalvoCount(dual), 3, 'picker 9 still 3 per nest');
dual.pylons[0].state = 'standby';
assert.strictEqual(R.firingPods(dual).length, 1, 'standby nest is not used');
assert.strictEqual(R.firingPod(dual).id, 4);
dual.pylons[1].ammo = 4;
assert.strictEqual(R.getTeamSalvoCount(dual), 3, '4 remaining still caps at 3/nest');
dual.pylons[0].state = 'armed';
dual.pylons[0].ammo = 9;
assert.strictEqual(R.firingPods(dual).length, 2, 'both nests may stay armed');
assert.strictEqual(R.remainingFiringPodAmmo(dual), 9, 'stepper cap is max remaining among armed nests');

global.THREE = {
    Vector3: function Vector3() { this.x = 0; this.y = 0; this.z = 0; },
    Quaternion: function Quaternion() {}
};
const oneNest = {
    id: 'red',
    aiEnabled: false,
    weapon: 'rocket',
    wpnQueued: true,
    queuedAction: 'rocket',
    rocketSalvoCount: 3,
    pylons: [
        { id: 1, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 },
        { id: 4, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 }
    ],
    activeRockets: []
};
global.teams = { red: oneNest };
R.processRocketSalvos({ log: {} });
assert.strictEqual(oneNest.pylons[0].ammo, 9, 'standby nest magazine is independent');
assert.strictEqual(oneNest.pylons[1].ammo, 6, 'armed nest spent only its own rounds');
assert.strictEqual(oneNest.activeRockets.length, 3);
assert.ok(oneNest.activeRockets.every((r) => r.pylonId === 4), 'shots come from the armed nest only');

const split = {
    id: 'blue',
    aiEnabled: false,
    weapon: 'rocket',
    wpnQueued: true,
    queuedAction: 'rocket',
    rocketSalvoCount: 5,
    pylons: [
        { id: 1, weaponType: 'rocket', state: 'armed', ammo: 2, ammoMax: 9 },
        { id: 4, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 }
    ],
    activeRockets: []
};
global.teams = { blue: split };
R.processRocketSalvos({ log: {} });
assert.strictEqual(split.pylons[0].ammo, 0, 'short nest empties its own 2');
assert.strictEqual(split.pylons[0].state, 'empty');
assert.strictEqual(split.pylons[1].ammo, 6, 'other nest spent 3 (not 5) from its own magazine');
assert.strictEqual(split.activeRockets.filter((r) => r.pylonId === 1).length, 2);
assert.strictEqual(split.activeRockets.filter((r) => r.pylonId === 4).length, 3, 'each nest ≤3/turn');

const dualFire = {
    id: 'red2',
    aiEnabled: false,
    weapon: 'rocket',
    wpnQueued: true,
    queuedAction: 'rocket',
    rocketSalvoCount: 9,
    pylons: [
        { id: 1, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 },
        { id: 4, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 }
    ],
    activeRockets: []
};
global.teams = { red2: dualFire };
R.processRocketSalvos({ log: {} });
assert.strictEqual(dualFire.pylons[0].ammo, 6, 'nest 1 spent 3');
assert.strictEqual(dualFire.pylons[1].ammo, 6, 'nest 2 spent 3');
assert.strictEqual(dualFire.activeRockets.filter((r) => r.pylonId === 1).length, 3);
assert.strictEqual(dualFire.activeRockets.filter((r) => r.pylonId === 4).length, 3);
assert.strictEqual(dualFire.activeRockets.length, 6, 'two nests × 3 = 6, not 18');

assert.strictEqual(R.loadPersistedSalvo('legacy', 'fox2-rocket'), null);
R.savePersistedSalvo('legacy', 'fox2-rocket', 9);
assert.strictEqual(R.loadPersistedSalvo('legacy', 'fox2-rocket'), 3, 'legacy persisted 9 clamps to 3');

console.log('rocket-salvo-smoke: PASS');
