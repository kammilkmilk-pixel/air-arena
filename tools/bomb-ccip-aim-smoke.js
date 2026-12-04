// ============================================================================
// bomb-ccip-aim-smoke.js — CCIP steerability, preview-to-drop accuracy, HUD link
// ============================================================================
'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    clone() { return new Vector3(this.x, this.y, this.z); }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    length() { return Math.sqrt(this.lengthSq()); }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    normalize() { const L = this.length() || 1; this.x /= L; this.y /= L; this.z /= L; return this; }
    applyQuaternion(q) {
        const x = this.x; const y = this.y; const z = this.z;
        const qx = q.x; const qy = q.y; const qz = q.z; const qw = q.w;
        const ix = qw * x + qy * z - qz * y;
        const iy = qw * y + qz * x - qx * z;
        const iz = qw * z + qx * y - qy * x;
        const iw = -qx * x - qy * y - qz * z;
        this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
        this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
        this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
        return this;
    }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    lerp(v, t) {
        this.x += (v.x - this.x) * t;
        this.y += (v.y - this.y) * t;
        this.z += (v.z - this.z) * t;
        return this;
    }
}

class Quaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
    clone() { return new Quaternion(this.x, this.y, this.z, this.w); }
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
    invert() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
    setFromAxisAngle(ax, ang) {
        const h = ang * 0.5; const s = Math.sin(h);
        this.x = ax.x * s; this.y = ax.y * s; this.z = ax.z * s; this.w = Math.cos(h);
        return this;
    }
    multiply(q) {
        const ax = this.x; const ay = this.y; const az = this.z; const aw = this.w;
        const bx = q.x; const by = q.y; const bz = q.z; const bw = q.w;
        this.x = ax * bw + aw * bx + ay * bz - az * by;
        this.y = ay * bw + aw * by + az * bx - ax * bz;
        this.z = az * bw + aw * bz + ax * by - ay * bx;
        this.w = aw * bw - ax * bx - ay * by - az * bz;
        return this;
    }
    slerp(qb, t) {
        let cos = this.w * qb.w + this.x * qb.x + this.y * qb.y + this.z * qb.z;
        let bx = qb.x; let by = qb.y; let bz = qb.z; let bw = qb.w;
        if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
        if (cos > 0.9999) {
            this.x += (bx - this.x) * t; this.y += (by - this.y) * t;
            this.z += (bz - this.z) * t; this.w += (bw - this.w) * t;
        } else {
            const th = Math.acos(cos); const s = Math.sin(th);
            const a = Math.sin((1 - t) * th) / s; const b = Math.sin(t * th) / s;
            this.x = this.x * a + bx * b; this.y = this.y * a + by * b;
            this.z = this.z * a + bz * b; this.w = this.w * a + bw * b;
        }
        const L = Math.hypot(this.x, this.y, this.z, this.w) || 1;
        this.x /= L; this.y /= L; this.z /= L; this.w /= L;
        return this;
    }
    setFromUnitVectors() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; return this; }
}

class Object3D {
    constructor() { this.position = new Vector3(); this.quaternion = new Quaternion(); }
    rotateY(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a)); }
    rotateX(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), a)); }
    rotateZ(a) { this.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), a)); }
    translateZ(d) {
        const f = new Vector3(0, 0, 1).applyQuaternion(this.quaternion);
        this.position.addScaledVector(f, d);
    }
}

const ROOT = path.join(__dirname, '..');
const CONFIG = require(path.join(ROOT, 'js/core/config.js'));
const sb = { THREE: { Vector3, Quaternion, Object3D }, CONFIG, MAX_AP: 300, console };
vm.createContext(sb);
vm.runInContext(
    fs.readFileSync(path.join(ROOT, 'js/core/config.js'), 'utf8')
        .replace(/const CONFIG\s*=/, 'var CONFIG ='),
    sb
);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/logic/physics.js'), 'utf8'), sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/logic/bomb.js'), 'utf8'), sb);

const B = sb.AirArenaBomb;
const ac = sb.CONFIG.aircrafts.mig21;
assert(B && B.steerJoyTowardWorldPoint && B.computeCcipImpact && B.bombReleaseStep, 'bomb aim exports');
assert.strictEqual(B.bombReleaseStep(), 75, 'bomb releases mid-to-late turn (step 75) so flight steering drives CCIP');

function makePlannedTeam(joyX, joyY, throttle = 5, ap = 180) {
    const team = {
        id: 'red',
        type: 'mig21',
        weapon: 'bomb',
        ap,
        throttle,
        joyX,
        joyY,
        stalled: false,
        wpnQueued: true,
        queuedAction: 'bomb',
        startPos: new Vector3(0, 45, 0),
        wrapper: {
            position: new Vector3(0, 45, 0),
            quaternion: new Quaternion(0, 0, 0, 1),
            userData: { logicalQuat: new Quaternion(0, 0, 0, 1) }
        },
        pylons: [{ id: 1, weaponType: 'bomb', state: 'armed', localPosition: new Vector3(0.5, -0.1, 0) }]
    };
    const chain = [{
        yaw: -(joyX * ac.maxYaw),
        pitch: -(joyY * ac.maxPitch),
        roll: joyX * (Math.PI / 4),
        throttle
    }];
    const sim = sb.simulateFlight(team, chain);
    team.pathPoints = sim.points;
    team.pathQuats = sim.quats;
    return team;
}

// 1. Flight stick genuinely steers the CCIP ground impact point (not frozen at t=0)
const tCenter = makePlannedTeam(0, 0);
const tRight = makePlannedTeam(1, 0);
const tLeft = makePlannedTeam(-1, 0);
const tUp = makePlannedTeam(0, 1);
const tDown = makePlannedTeam(0, -1);

const c0 = B.computeCcipImpact(tCenter);
const cR = B.computeCcipImpact(tRight);
const cL = B.computeCcipImpact(tLeft);
const cU = B.computeCcipImpact(tUp);
const cD = B.computeCcipImpact(tDown);

assert(c0 && c0.impact && c0.impact.y <= 0.1, 'CCIP impact hits ground');
assert(cR.impact.x < -5, 'full right stick steers CCIP significantly toward -X (right), got ' + cR.impact.x);
assert(cL.impact.x > 5, 'full left stick steers CCIP significantly toward +X (left), got ' + cL.impact.x);
assert(cU.impact.z > cD.impact.z + 5, `pitch up extends CCIP farther than dive (${cU.impact.z.toFixed(1)} vs ${cD.impact.z.toFixed(1)})`);

// 2. Actual dropped bomb (processBombDrops + resolveBombsForStep across turns) hits the EXACT CCIP preview point!
const tDrop = makePlannedTeam(0.6, 0.25);
const expectedImpact = B.computeCcipImpact(tDrop).impact.clone();
sb.teams = { red: tDrop };
sb.combatActiveIds = () => ['red'];

let actualImpact = null;
for (let turn = 0; turn < 5 && !actualImpact; turn++) {
    const ctx = { log: { vfxTriggers: [] }, hp: { red: 100 } };
    B.processBombDrops(ctx);
    for (let step = 0; step <= 100; step++) {
        B.resolveBombsForStep(step, step / 100, ctx);
        const trig = ctx.log.vfxTriggers.find((v) => v.type === 'ground_explosion');
        if (trig) {
            actualImpact = trig.pos.clone();
            break;
        }
    }
}
assert(actualImpact, 'Dropped bomb must detonate on ground');
const errM = actualImpact.distanceTo(expectedImpact);
assert(errM < 0.05, `Actual bomb impact must match CCIP preview (err=${errM.toFixed(4)}m)`);

// 3. steerJoyTowardWorldPoint steers laterally without slamming nose dive
const steerLeft = B.steerJoyTowardWorldPoint(tCenter, new Vector3(40, 0, c0.impact.z));
assert(steerLeft && steerLeft.joyX < -0.1, 'target at +X (left) steers joyX < 0');
assert(Math.abs(steerLeft.joyY) < 0.2, 'lateral target at same range does not slam nose dive, got joyY=' + steerLeft.joyY);

// 4. HUD uses unified relative drag (no fake cursor pinning or nose-dive hijack)
const hud = fs.readFileSync(path.join(ROOT, 'js/view/hud.js'), 'utf8');
assert(/placeLcosPipperScreen/.test(hud), 'HUD smooth pipper helper present');
assert(!/window\._lcosDragClient\.x/.test(hud), 'HUD must not fake-pin 2D pipper away from 3D CCIP ring');
assert(!/steerJoyFromScreenAim/.test(hud), 'HUD must not hijack drag with ground nose-dive steer');
assert(/bodyFwd/.test(hud), 'HUD mapScreenDragToJoy includes top-down forward axis fallback');

const smMatch = fs.readFileSync(path.join(ROOT, 'js/core/state-machine-match.js'), 'utf8');
assert(!/primeCatalogRocketStores/.test(smMatch), 'no catalog rocket prime on engage');

console.log('bomb-ccip-aim-smoke: PASS');
