#!/usr/bin/env node
'use strict';

/**
 * FOX-1 gimbal (B) + closest-approach miss (C).
 * Run: node tools/fox1-seeker-miss-smoke.js
 */
const path = require('path');
const assert = require('assert');

function vecLen(v) {
    return Math.hypot(v.x || 0, v.y || 0, v.z || 0);
}

global.THREE = {
    Vector3: class Vector3 {
        constructor(x = 0, y = 0, z = 0) {
            this.x = x; this.y = y; this.z = z;
        }
        clone() { return new THREE.Vector3(this.x, this.y, this.z); }
        copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
        set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
        add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
        sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
        subVectors(a, b) {
            this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z;
            return this;
        }
        multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
        length() { return vecLen(this); }
        lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
        normalize() {
            const L = this.length() || 1;
            this.x /= L; this.y /= L; this.z /= L;
            return this;
        }
        distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
        dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
        angleTo(v) {
            const d = Math.max(-1, Math.min(1, this.dot(v) / ((this.length() || 1) * (vecLen(v) || 1))));
            return Math.acos(d);
        }
        crossVectors(a, b) {
            this.x = a.y * b.z - a.z * b.y;
            this.y = a.z * b.x - a.x * b.z;
            this.z = a.x * b.y - a.y * b.x;
            return this;
        }
        applyQuaternion(q) {
            const x = this.x, y = this.y, z = this.z;
            const qx = q.x || 0, qy = q.y || 0, qz = q.z || 0, qw = q.w == null ? 1 : q.w;
            const ix = qw * x + qy * z - qz * y;
            const iy = qw * y + qz * x - qx * z;
            const iz = qw * z + qx * y - qy * x;
            const iw = -qx * x - qy * y - qz * z;
            this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
            this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
            this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
            return this;
        }
    },
    Quaternion: class Quaternion {
        constructor(x = 0, y = 0, z = 0, w = 1) {
            this.x = x; this.y = y; this.z = z; this.w = w;
        }
        clone() { return new THREE.Quaternion(this.x, this.y, this.z, this.w); }
        copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
        lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w; }
        normalize() {
            const L = Math.sqrt(this.lengthSq()) || 1;
            this.x /= L; this.y /= L; this.z /= L; this.w /= L;
            return this;
        }
        setFromUnitVectors(from, to) {
            const vFrom = from.clone().normalize();
            const vTo = to.clone().normalize();
            const r = vFrom.dot(vTo) + 1;
            if (r < 1e-6) {
                this.x = Math.abs(vFrom.x) > 0.1 ? 0 : 1;
                this.y = Math.abs(vFrom.x) > 0.1 ? 1 : 0;
                this.z = 0;
                this.w = 0;
            } else {
                const axis = new THREE.Vector3().crossVectors(vFrom, vTo);
                this.x = axis.x; this.y = axis.y; this.z = axis.z; this.w = r;
            }
            return this.normalize();
        }
        slerp(qb, t) {
            let cosHalf = this.x * qb.x + this.y * qb.y + this.z * qb.z + this.w * qb.w;
            let bx = qb.x, by = qb.y, bz = qb.z, bw = qb.w;
            if (cosHalf < 0) {
                cosHalf = -cosHalf;
                bx = -bx; by = -by; bz = -bz; bw = -bw;
            }
            if (cosHalf >= 0.9995) {
                this.x += t * (bx - this.x);
                this.y += t * (by - this.y);
                this.z += t * (bz - this.z);
                this.w += t * (bw - this.w);
                return this.normalize();
            }
            const half = Math.acos(cosHalf);
            const sinHalf = Math.sin(half);
            const ra = Math.sin((1 - t) * half) / sinHalf;
            const rb = Math.sin(t * half) / sinHalf;
            this.x = this.x * ra + bx * rb;
            this.y = this.y * ra + by * rb;
            this.z = this.z * ra + bz * rb;
            this.w = this.w * ra + bw * rb;
            return this;
        }
    }
};

const CONFIG = require(path.join(__dirname, '../js/core/config.js'));
global.CONFIG = CONFIG;
require(path.join(__dirname, '../js/logic/sarh.js'));
const Weapon = require(path.join(__dirname, '../js/logic/weapon.js'));

function identQ() { return new THREE.Quaternion(0, 0, 0, 1); }

function illumOn(tgt) {
    return {
        illuminatorPos: new THREE.Vector3(tgt.x, tgt.y, tgt.z - 80),
        illuminatorQuat: identQ(),
        supportTargetPos: tgt
    };
}

function stepFox1(mPos, mQuat, tgtPos, mAP, activeM, extraOpts) {
    const shooter = { id: 'red', isDestroyed: false, hp: 100 };
    const enemy = { id: 'blue' };
    return Weapon.simulateMissileStep(
        mPos, mQuat, tgtPos, identQ(), mAP, shooter, enemy, [], activeM,
        Object.assign({
            step: 10
        }, illumOn(tgtPos), extraOpts || {})
    );
}

function headingZ(quat) {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();
}

assert.ok(Math.abs(Number(CONFIG.weapons.fox1.seekerAngle) - Math.PI / 14) < 1e-9);
assert.strictEqual(Number(CONFIG.weapons.fox1.missRecedeSteps), 4);
assert.strictEqual(Number(CONFIG.weapons.fox1.fuseRange), 2.1, 'FOX-1 fuseRange tightened to 2.1m');
assert.strictEqual(Number(CONFIG.weapons.fox1.directHitRange), 1.05, 'FOX-1 directHitRange tightened to 1.05m');
assert.strictEqual(Number(CONFIG.weapons.fox2.fuseRange), 2.0, 'FOX-2 fuseRange tightened to 2.0m');
assert.strictEqual(Number(CONFIG.weapons.fox2.directHitRange), 1.20, 'FOX-2 rear directHitRange tightened to 1.20m');
assert.strictEqual(Number(CONFIG.weapons.fox2.frontDirectHitRange), 0.65, 'FOX-2 front directHitRange tightened to 0.65m');

const armed = { missileType: 'fox1', supportTargetId: 'blue', traveled: 50 };

// B: nose-on, shooter illuminating → still guides
{
    const m = Object.assign({}, armed);
    const res = stepFox1(new THREE.Vector3(0, 40, 0), identQ(), new THREE.Vector3(0, 40, 80), 200, m);
    assert.strictEqual(res.guided, true, 'nose-on must guide');
    assert.strictEqual(res.lostTarget, false, 'nose-on must hold');
    assert.strictEqual(!!res.selfDestructed, false);
    assert.strictEqual(res.exploded, false);
    assert.ok(headingZ(res.quat).z > 0.98, 'still flying +Z');
}

// B: 90° off missile nose while shooter still illuminates → coast, no slerp
{
    const m = Object.assign({}, armed);
    const tgt = new THREE.Vector3(80, 40, 0);
    const q0 = identQ();
    const res = stepFox1(new THREE.Vector3(0, 40, 0), q0, tgt, 200, m);
    assert.strictEqual(res.guided, false, '90° off gimbal must not guide');
    assert.strictEqual(res.lostTarget, true, '90° off gimbal is lostTarget');
    assert.ok(Math.abs(res.quat.x - q0.x) < 1e-8 && Math.abs(res.quat.w - q0.w) < 1e-8, 'no slerp when off FOV');
    assert.ok(headingZ(res.quat).z > 0.98, 'coasts along last heading');
    assert.strictEqual(m.fox1DropWhy, 'gate');
}

// B: unused seekerAngle is the in-flight gimbal (widen → 90° still guides)
{
    const prev = CONFIG.weapons.fox1.seekerAngle;
    CONFIG.weapons.fox1.seekerAngle = Math.PI;
    const m = Object.assign({}, armed);
    const res = stepFox1(new THREE.Vector3(0, 40, 0), identQ(), new THREE.Vector3(80, 40, 0), 200, m);
    CONFIG.weapons.fox1.seekerAngle = prev;
    assert.strictEqual(res.guided, true, 'π gimbal must still slerp at 90°');
}

// Closing intercept still fuses (not a miss)
{
    const m = Object.assign({}, armed, { traveled: 50 });
    let pos = new THREE.Vector3(0, 40, 0);
    let quat = identQ();
    let ap = 80;
    let last = null;
    for (let i = 0; i < 30; i++) {
        last = stepFox1(pos, quat, new THREE.Vector3(0, 40, 8), ap, m);
        pos = last.pos; quat = last.quat; ap = last.ap;
        if (last.exploded) break;
    }
    assert.ok(last && last.exploded, 'closing intercept must fuse');
    assert.strictEqual(last.hitTargetId, 'blue');
    assert.strictEqual(!!last.selfDestructed, false, 'hit is not a miss SD');
}

// C: 5 m fly-by, shooter still illuminating → no U-turn hit, miss SD after recede
{
    const m = Object.assign({}, armed, { traveled: 50 });
    let pos = new THREE.Vector3(0, 40, -12);
    let quat = identQ();
    let ap = 200;
    const tgt = new THREE.Vector3(5, 40, 0);
    let last = null;
    let turnedAround = false;
    for (let i = 0; i < 80; i++) {
        const hz0 = headingZ(quat).z;
        last = stepFox1(pos, quat, tgt, ap, m);
        pos = last.pos; quat = last.quat; ap = last.ap;
        if (headingZ(quat).z < -0.5 && hz0 > 0.5) turnedAround = true;
        if (last.exploded) break;
    }
    assert.ok(last && last.exploded, 'fly-by must self-destruct');
    assert.strictEqual(!!last.selfDestructed, true, 'fly-by uses selfDestruct path');
    assert.strictEqual(last.hitTargetId, null, 'fly-by must not score');
    assert.strictEqual(last.lostTarget, true);
    assert.strictEqual(turnedAround, false, 'must not 180° back onto the target');
    assert.ok(m.fox1MissBreak, 'miss latched');
    assert.strictEqual(m.fox1DropWhy, 'miss');
}

console.log('fox1-seeker-miss-smoke: PASS');
