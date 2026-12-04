// ============================================================================
// bomb-ccip-aim-smoke.js — surface落點 drag → joy / CCIP helpers
// ============================================================================
'use strict';

const path = require('path');
const fs = require('fs');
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
    invert() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
    setFromUnitVectors(from, to) { this.x = 0; this.y = 0; this.z = 0; this.w = 1; return this; }
}

global.THREE = { Vector3, Quaternion };
global.CONFIG = require(path.join(__dirname, '../js/core/config.js'));
global.getPosAt = (t, pts) => {
    const u = Math.max(0, Math.min(1, t));
    const a = pts[0];
    const b = pts[pts.length - 1];
    return new Vector3(
        a.x + (b.x - a.x) * u,
        a.y + (b.y - a.y) * u,
        a.z + (b.z - a.z) * u
    );
};
global.getQuatAt = () => new Quaternion(0, 0, 0, 1);

require(path.join(__dirname, '../js/logic/bomb.js'));
const B = global.AirArenaBomb;
assert(B && B.steerJoyTowardWorldPoint && B.computeCcipImpact, 'bomb aim exports');

const team = {
    id: 'red',
    weapon: 'bomb',
    startPos: new Vector3(0, 45, 0),
    wrapper: {
        position: new Vector3(0, 45, 0),
        quaternion: new Quaternion(0, 0, 0, 1),
        userData: { logicalQuat: new Quaternion(0, 0, 0, 1) }
    },
    pylons: [{ id: 0, weaponType: 'bomb', state: 'armed', ammo: 2, localPosition: new Vector3(0, 0, 0) }],
    pathPoints: [new Vector3(0, 45, 0), new Vector3(0, 45, 80)],
    pathQuats: [new Quaternion(0, 0, 0, 1), new Quaternion(0, 0, 0, 1)]
};

const ccip = B.computeCcipImpact(team);
assert(ccip && ccip.impact && ccip.impact.y <= 1, 'CCIP impact hits ground');

const steer = B.steerJoyTowardWorldPoint(team, new Vector3(40, 0, 90));
assert(steer && steer.joyX < -0.1, 'steer right when target is to the right');

const hud = fs.readFileSync(path.join(__dirname, '../js/view/hud.js'), 'utf8');
assert(/teamUsesSurfaceAimLink/.test(hud), 'HUD surface aim link');
assert(/steerJoyFromScreenAim/.test(hud), 'HUD calls bomb screen aim steer');
assert(/placeLcosPipperScreen/.test(hud), 'HUD pins pipper while surface drag');

const smMatch = fs.readFileSync(path.join(__dirname, '../js/core/state-machine-match.js'), 'utf8');
assert(!/primeCatalogRocketStores/.test(smMatch), 'no catalog rocket prime on engage');

console.log('bomb-ccip-aim-smoke: PASS');