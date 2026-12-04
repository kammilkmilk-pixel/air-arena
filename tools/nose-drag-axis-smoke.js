#!/usr/bin/env node
/**
 * On-aircraft ring yaw sign vs the cockpit stick.
 * updateJoystickPosition: screen-right is +joyX, yaw is -(joyX * maxYaw).
 * mapScreenDragAxes must keep that sign for chase-behind, head-on, and side-on
 * after a heading change (faceOpponent / setPostTurnPose), not only while the
 * camera sits on the tail.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const hud = fs.readFileSync(path.join(ROOT, 'js/view/hud.js'), 'utf8');

assert(!/joyX:\s*\(-dx\s*\/\s*dist\)/.test(hud), 'side-on / missing-camera fallback must not use joyX = -dx');
assert(/const xFlip = behind >= 0 \? -1 : 1/.test(hud), 'head-on drops the chase-behind X negation');
assert(/function mapScreenDragAxes\(/.test(hud), 'mapScreenDragAxes is the shared ring mapper');
assert(/mapScreenDragAxes\(dx, dy, mag, quat, camRight, camUp, camFwd\)/.test(hud), 'mapScreenDragToJoy delegates to mapScreenDragAxes');
assert(/bodyFwd/.test(hud), 'top-down still falls back to body forward');

function extractFunction(src, name) {
    const start = src.indexOf('function ' + name + '(');
    assert(start >= 0, 'missing ' + name);
    let i = src.indexOf('{', start);
    let depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error('unclosed ' + name);
}

class Vec3 {
    constructor(x, y, z) {
        this.x = x || 0;
        this.y = y || 0;
        this.z = z || 0;
    }
    clone() { return new Vec3(this.x, this.y, this.z); }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    lengthSq() { return this.dot(this); }
    normalize() {
        const l = Math.hypot(this.x, this.y, this.z) || 1;
        this.x /= l; this.y /= l; this.z /= l;
        return this;
    }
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

const THREE = { Vector3: Vec3 };
const mapScreenDragAxes = new Function('THREE', extractFunction(hud, 'mapScreenDragAxes') + '\nreturn mapScreenDragAxes;')(THREE);

function yawQuat(yaw) {
    return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function applyYaw(q, x, y, z) {
    return new Vec3(x, y, z).applyQuaternion(q);
}

function rotY(v, a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return new Vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

function cross(a, b) {
    return new Vec3(
        a.y * b.z - a.z * b.y,
        a.z * b.x - a.x * b.z,
        a.x * b.y - a.y * b.x
    );
}

/** Camera basis for a look direction, world up +Y. */
function cameraLooking(look) {
    const f = look.clone().normalize();
    const z = new Vec3(-f.x, -f.y, -f.z);
    const x = cross(new Vec3(0, 1, 0), z).normalize();
    const y = cross(z, x).normalize();
    return { camRight: x, camUp: y, camFwd: f };
}

const MAG = 0.55;
const views = ['chase', 'head-on', 'side', 'three-quarter-front'];

function viewLook(bodyFwd, bodyRight, name) {
    if (name === 'chase') return bodyFwd.clone();
    if (name === 'head-on') return bodyFwd.clone().multiplyScalar(-1);
    if (name === 'side') return bodyRight.clone();
    return rotY(bodyFwd, 150 * Math.PI / 180);
}

for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const q = yawQuat(yaw);
    const bodyFwd = applyYaw(q, 0, 0, 1);
    const bodyRight = applyYaw(q, 1, 0, 0);
    for (const name of views) {
        const cam = cameraLooking(viewLook(bodyFwd, bodyRight, name));
        const right = mapScreenDragAxes(80, 0, MAG, q, cam.camRight, cam.camUp, cam.camFwd);
        const yawCmd = -(right.joyX * 1);
        const cockpitYaw = -(MAG);
        assert(right.joyX > 0.4, `screen-right joyX > 0 yaw=${yaw.toFixed(2)} ${name} got ${right.joyX}`);
        assert(Math.sign(yawCmd) === Math.sign(cockpitYaw), `yaw sign matches cockpit at yaw=${yaw.toFixed(2)} ${name}`);
        assert(Math.abs(right.joyY) < 0.08, `screen-right stays yaw-only yaw=${yaw.toFixed(2)} ${name} joyY=${right.joyY}`);

        const up = mapScreenDragAxes(0, -80, MAG, q, cam.camRight, cam.camUp, cam.camFwd);
        assert(up.joyY > 0.4, `screen-up joyY > 0 yaw=${yaw.toFixed(2)} ${name} got ${up.joyY}`);
        assert(Math.abs(up.joyX) < 0.08, `screen-up stays pitch-only yaw=${yaw.toFixed(2)} ${name} joyX=${up.joyX}`);
    }
}

const noCam = mapScreenDragAxes(40, -10, 0.3, null, null, null, null);
assert(noCam.joyX > 0 && noCam.joyY > 0, 'missing camera uses cockpit signs');

console.log('nose-drag-axis-smoke: PASS');
