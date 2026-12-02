#!/usr/bin/env node
// ============================================================================
// ai-rocket-aim-smoke.js — AAE-28: AI VT aim/fire from standby pods (no FOX-2)
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');

function makeFakeTHREE() {
    class Vector3 {
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
        clone() { return new Vector3(this.x, this.y, this.z); }
        copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
        set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
        add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
        sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
        subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
        addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
        multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
        lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
        length() { return Math.sqrt(this.lengthSq()); }
        normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
        dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
        distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
        applyQuaternion(q) {
            const x = this.x, y = this.y, z = this.z;
            const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
            const ix = qw * x + qy * z - qz * y;
            const iy = qw * y + qz * x - qx * z;
            const iz = qw * z + qx * y - qy * x;
            const iw = -qx * x - qy * y - qz * z;
            this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
            this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
            this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
            return this;
        }
    }
    class Quaternion {
        constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
        clone() { return new Quaternion(this.x, this.y, this.z, this.w); }
        copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
        invert() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
        multiply(q) {
            const ax = this.x, ay = this.y, az = this.z, aw = this.w;
            const bx = q.x, by = q.y, bz = q.z, bw = q.w;
            this.x = ax * bw + aw * bx + ay * bz - az * by;
            this.y = ay * bw + aw * by + az * bx - ax * bz;
            this.z = az * bw + aw * bz + ax * by - ay * bx;
            this.w = aw * bw - ax * bx - ay * by - az * bz;
            return this;
        }
        setFromAxisAngle(axis, angle) {
            const half = angle * 0.5;
            const s = Math.sin(half);
            this.x = axis.x * s; this.y = axis.y * s; this.z = axis.z * s; this.w = Math.cos(half);
            return this;
        }
        setFromUnitVectors(vFrom, vTo) {
            let r = vFrom.dot(vTo) + 1;
            if (r < 1e-6) {
                r = 0;
                if (Math.abs(vFrom.x) > Math.abs(vFrom.z)) {
                    this.x = -vFrom.y; this.y = vFrom.x; this.z = 0; this.w = r;
                } else {
                    this.x = 0; this.y = -vFrom.z; this.z = vFrom.y; this.w = r;
                }
            } else {
                this.x = vFrom.y * vTo.z - vFrom.z * vTo.y;
                this.y = vFrom.z * vTo.x - vFrom.x * vTo.z;
                this.z = vFrom.x * vTo.y - vFrom.y * vTo.x;
                this.w = r;
            }
            const L = Math.hypot(this.x, this.y, this.z, this.w) || 1;
            this.x /= L; this.y /= L; this.z /= L; this.w /= L;
            return this;
        }
        slerp(qb, t) {
            const ax = this.x, ay = this.y, az = this.z, aw = this.w;
            let bx = qb.x, by = qb.y, bz = qb.z, bw = qb.w;
            let cosom = ax * bx + ay * by + az * bz + aw * bw;
            if (cosom < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; cosom = -cosom; }
            const s = 1 - t;
            if (1 - cosom > 1e-6) {
                const omega = Math.acos(Math.min(1, cosom));
                const sinom = Math.sin(omega);
                const so = Math.sin(s * omega) / sinom;
                const to = Math.sin(t * omega) / sinom;
                this.x = ax * so + bx * to;
                this.y = ay * so + by * to;
                this.z = az * so + bz * to;
                this.w = aw * so + bw * to;
            } else {
                this.x = ax * s + bx * t;
                this.y = ay * s + by * t;
                this.z = az * s + bz * t;
                this.w = aw * s + bw * t;
            }
            return this;
        }
    }
    class Object3D {
        constructor() {
            this.position = new Vector3();
            this.quaternion = new Quaternion();
            this.userData = {};
        }
        rotateX(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), a)); return this; }
        rotateY(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a)); return this; }
        rotateZ(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), a)); return this; }
        translateZ(d) { this.position.add(new Vector3(0, 0, d).applyQuaternion(this.quaternion)); return this; }
    }
    class Raycaster {
        constructor(origin = new Vector3(), dir = new Vector3(0, 0, 1), near = 0, far = Infinity) {
            this.origin = origin.clone();
            this.dir = dir.clone();
            this.near = near;
            this.far = far;
        }
        set(origin, dir) { this.origin = origin.clone(); this.dir = dir.clone(); }
        intersectObjects() { return []; }
    }
    return { Vector3, Quaternion, Object3D, Raycaster };
}

const FakeTHREE = makeFakeTHREE();
const CONFIG = require(path.join(ROOT, 'js/core/config.js'));
const StoresDoc = require(path.join(ROOT, 'js/ai/a2g-stores-doctrine.js'));

assert.strictEqual(CONFIG.doctrine.munition.rocket.impactEnemyAltMax, 12, 'Impact alt cap stays 12m');
assert.strictEqual(CONFIG.weapons.rocket.vtRadius, 3.2, 'VT radius stays 3.2m');

function loadHarness(initialTeams) {
    const physSrc = fs.readFileSync(path.join(ROOT, 'js/logic/physics.js'), 'utf8');
    const rktSrc = fs.readFileSync(path.join(ROOT, 'js/logic/rocket.js'), 'utf8');
    const aiSrc = fs.readFileSync(path.join(ROOT, 'js/ai/pilot-ai.js'), 'utf8');
    const applied = [];
    const sb = {
        window: {},
        THREE: FakeTHREE,
        CONFIG,
        MAX_AP: (CONFIG.rules && CONFIG.rules.maxAp) || 240,
        STALL_AP: (CONFIG.rules && CONFIG.rules.stallAp) || 60,
        GUN_RANGE: (CONFIG.weapons && CONFIG.weapons.gun && CONFIG.weapons.gun.range) || 35,
        GUN_ANGLE: Math.PI / 12,
        AirArenaA2GStoresDoctrine: StoresDoc,
        getEngineHeatLevel: (h) => Number(h) || 0,
        pylonWeaponType: (p) => (p && p.weaponType) || 'fox2',
        GameContext: {
            state: { currentTurn: 10, phase: 'planning', arenaMode: 'dense-urban' },
            getTeam: (id) => initialTeams[id] || null,
            getFaction: (id) => (String(id).startsWith('blue') ? 'blue' : 'red'),
            getLivingTeamIds: () => Object.keys(initialTeams).filter((k) => initialTeams[k] && !initialTeams[k].isDestroyed),
            getRosterIds: () => Object.keys(initialTeams),
            getArenaMode: () => 'dense-urban',
            getSerializableBattleState: () => ({ currentTurn: 10, teams: {} }),
            stateMachine: { applyPilotAction: (id, act) => { applied.push({ id, act }); } }
        },
        console
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(physSrc, sb);
    vm.runInContext(rktSrc, sb);
    vm.runInContext(aiSrc, sb);
    return { AI: sb.AirArenaAI, Rocket: sb.AirArenaRocket, sb, applied };
}

function makeTeam(id, pos, yawRad, opts = {}) {
    const q = new FakeTHREE.Quaternion().setFromAxisAngle(new FakeTHREE.Vector3(0, 1, 0), yawRad);
    const pitch = Number(opts.pitchDeg) || 0;
    if (pitch) q.multiply(new FakeTHREE.Quaternion().setFromAxisAngle(new FakeTHREE.Vector3(1, 0, 0), -pitch * Math.PI / 180));
    return {
        id,
        type: 'mig21',
        hp: opts.hp != null ? opts.hp : 100,
        ap: opts.ap != null ? opts.ap : 150,
        throttle: 4,
        heat: 20,
        isDestroyed: false,
        matchActive: true,
        rocketFuze: 'vt',
        pylons: opts.pylons || [
            { id: 1, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9, localPosition: new FakeTHREE.Vector3(0, 0, 0) }
        ],
        wrapper: {
            position: new FakeTHREE.Vector3(pos[0], pos[1], pos[2]),
            quaternion: q.clone(),
            userData: { logicalQuat: q.clone() }
        }
    };
}

const ctxBase = {
    distance: 55,
    angleDeg: 4,
    headOnFactor: 0.9,
    frontAspect: true,
    lineOfSightBlocked: false,
    coverInfo: { collisionRisk: 'low' },
    fox1Hold: false,
    missileAttackWindow: false,
    aiMissileType: 'fox2'
};

{
    const red = makeTeam('red', [0, 35, 0], 0, { pitchDeg: -1.5 });
    const blue = makeTeam('blue', [0, 34.2, 55], Math.PI);
    const { AI, Rocket, applied } = loadHarness({ red, blue });
    assert.ok(Rocket && typeof Rocket.computeRocketAimSolution === 'function', 'real rocket solver loaded');
    assert.strictEqual(Rocket.firingPods(red).length, 0, 'live pods stay standby');
    const sol = Rocket.computeRocketAimSolution(red, blue);
    assert.ok(sol && sol.fuze === 'vt', 'solver must return VT from standby (not noSol)');
    assert.strictEqual(sol.anyVtHit, true, 'head-on standby VT must register a hit');

    const act = AI.buildRocketLeadAttackAction('red', Object.assign({
        liveSelf: red,
        liveEnemy: blue,
        enemy: { hp: 100 },
        hasAnyMissile: false,
        hasArmedMissile: false
    }, ctxBase));
    assert.ok(act && act.state === 'rocketLeadAttack', 'FOX-dry urban geometry must card/fire rocketLeadAttack');
    assert.strictEqual(act.queueAction, 'rocket', 'standby VT window must queue rocket (AAE-28)');
    assert.strictEqual(act.rocketFuze, 'vt', 'urban A2A stays VT');
    assert.ok(/Active rocketLeadAttack/.test(String(act.reason || '')), 'must fire, not noSol card: ' + act.reason);
    assert.strictEqual(red.pylons[0].state, 'standby', 'solver/AI must not mutate live pylon state');
    assert.ok(applied.length === 0, 'buildRocketLeadAttackAction does not apply');
}

{
    const red = makeTeam('red', [0, 35, 0], 0, {
        pylons: [
            { id: 1, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 },
            { id: 2, weaponType: 'fox2', state: 'armed', ammo: 1 }
        ]
    });
    const blue = makeTeam('blue', [0, 34.2, 55], Math.PI);
    const { AI } = loadHarness({ red, blue });
    const act = AI.buildRocketLeadAttackAction('red', Object.assign({
        liveSelf: red,
        liveEnemy: blue,
        enemy: { hp: 100 },
        hasAnyMissile: true,
        hasArmedMissile: true,
        missileAttackWindow: true,
        frontAspect: false,
        angleDeg: 3
    }, ctxBase, { angleDeg: 3, frontAspect: false, distance: 55 }));
    assert.strictEqual(act, null, 'in-cone FOX-2 must keep rocket from stealing the shot');
}

{
    // Urban 2v2 dump-like geometry (T150 blue2 vs red2): ~67m, ~91m alt, ~3° nose.
    // Planned-path sampling used to throw (getQuatAt/slerp) and card 100% noSol.
    const qFromFwd = (fwd) => {
        const q = new FakeTHREE.Quaternion();
        q.setFromUnitVectors(new FakeTHREE.Vector3(0, 0, 1), new FakeTHREE.Vector3(fwd[0], fwd[1], fwd[2]).normalize());
        return q;
    };
    const redQ = qFromFwd([-0.81, 0.05, 0.58]);
    const blueQ = qFromFwd([-0.956, -0.077, 0.283]);
    const red = makeTeam('red2', [-45.83, 86.44, 150], 0);
    red.wrapper.quaternion = redQ.clone();
    red.wrapper.userData.logicalQuat = redQ.clone();
    red.flightLength = 42;
    const blue = makeTeam('blue2', [19.25, 90.8, 134.15], 0, {
        pylons: [1, 2, 3, 4].map((id) => ({ id, weaponType: 'rocket', state: 'standby', ammo: 9, ammoMax: 9 }))
    });
    blue.wrapper.quaternion = blueQ.clone();
    blue.wrapper.userData.logicalQuat = blueQ.clone();
    blue.ap = 300;
    blue.flightLength = 45;
    blue.aiEnabled = true;
    const { AI, Rocket } = loadHarness({ red2: red, blue2: blue });
    const dist = blue.wrapper.position.distanceTo(red.wrapper.position);
    const toE = red.wrapper.position.clone().sub(blue.wrapper.position).normalize();
    const fwd = new FakeTHREE.Vector3(0, 0, 1).applyQuaternion(blue.wrapper.quaternion);
    const ang = Math.acos(Math.max(-1, Math.min(1, fwd.dot(toE)))) * 180 / Math.PI;
    const sol = Rocket.computeRocketAimSolution(blue, red);
    assert.ok(sol && sol.fuze === 'vt', 'urban pose must return VT sol, not null');
    assert.ok(Number.isFinite(Number(sol.bestCpaDist)), 'urban pose CPA must be finite');
    const cand = {
        throttle: 4, joyX: -0.08, joyY: 0.02, roll: -0.053,
        weapon: 'rocket', queueAction: 'rocket', rocketFuze: 'vt'
    };
    const planned = AI.buildPlannedTeamForStores(blue, cand, false);
    assert.ok(planned && planned.pathPoints && planned.pathPoints.length >= 2, 'planned path samples');
    const pSol = Rocket.computeRocketAimSolution(planned, red);
    assert.ok(pSol && pSol.fuze === 'vt', 'planned Bézier must return VT (not throw/noSol): ' + (pSol && pSol.fuze));
    const act = AI.buildRocketLeadAttackAction('blue2', Object.assign({
        liveSelf: blue,
        liveEnemy: red,
        enemy: { hp: 100 },
        hasAnyMissile: false,
        hasArmedMissile: false
    }, ctxBase, { distance: dist, angleDeg: ang, frontAspect: true }));
    assert.ok(act && act.state === 'rocketLeadAttack', 'urban dump pose must card/fire, not drop');
    assert.ok(!/noSol/.test(String(act.reason || '')), 'urban dump pose must not noSol: ' + act.reason);
    assert.ok(act.queueAction === 'rocket' || Number.isFinite(Number(act.rocketBestCpa)),
        'urban dump pose must queue or at least publish CPA: ' + act.reason);
}

{
    // GameContext teams expose wrapper as a non-enumerable getter. Object.assign
    // clones drop it and computeRocketAimSolution returns null (urban 155/155 noSol).
    const red = makeTeam('red', [0, 35, 0], 0, { pitchDeg: -1.5 });
    const blue = makeTeam('blue', [0, 34.2, 55], Math.PI);
    const wrap = red.wrapper;
    delete red.wrapper;
    Object.defineProperty(red, 'wrapper', {
        configurable: true,
        enumerable: false,
        get() { return wrap; }
    });
    const { AI, Rocket } = loadHarness({ red, blue });
    assert.ok(red.wrapper && red.wrapper.position, 'getter wrapper still readable');
    assert.strictEqual(Object.assign({}, red).wrapper, undefined, 'Object.assign drops getter wrapper');
    const planned = AI.buildPlannedTeamForStores(red, {
        throttle: 4, joyX: 0, joyY: 0, roll: 0, weapon: 'rocket', queueAction: 'rocket', rocketFuze: 'vt'
    }, false);
    assert.ok(planned && planned.wrapper && planned.wrapper.position, 'planned team must keep wrapper getter');
    const sol = Rocket.computeRocketAimSolution(planned, blue);
    assert.ok(sol && sol.fuze === 'vt' && !sol.aimError, 'planned getter-wrapper team must solve VT');
    const act = AI.buildRocketLeadAttackAction('red', Object.assign({
        liveSelf: red,
        liveEnemy: blue,
        enemy: { hp: 100 },
        hasAnyMissile: false,
        hasArmedMissile: false
    }, ctxBase));
    assert.ok(act && act.queueAction === 'rocket', 'getter-wrapper urban team must queue rocket: ' + (act && act.reason));
    assert.ok(!/noSol/.test(String(act.reason || '')), 'getter-wrapper must not noSol: ' + (act && act.reason));
}

{
    assert.strictEqual(CONFIG.doctrine.munition.rocket.impactEnemyAltMax, 12, 'Impact alt cap stays 12m after urban samples');
    assert.strictEqual(CONFIG.weapons.rocket.vtRadius, 3.2, 'VT radius stays 3.2m after urban samples');
}

console.log('ai-rocket-aim-smoke: ok');
