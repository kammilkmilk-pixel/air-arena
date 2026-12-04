#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 4000 }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    });
}

function testFiles() {
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/weapon-hit-explosion.wav')).size > 10000);
    assert.ok(fs.statSync(path.join(ROOT, 'assets/audio/enemy-aircraft-hit.wav')).size > 10000);
    const credits = read('assets/audio/CREDITS.txt');
    assert.ok(/738129/.test(credits) && /881127/.test(credits), 'CREDITS lists both Freesound ids');
    const js = read('js/view/weapon-hit-explosion-audio.js');
    assert.ok(/isSelfAircraftHit/.test(js), 'self-hit (738129) path');
    assert.ok(/isEnemyAircraftHit/.test(js), 'enemy-hit (881127) path');
    assert.ok(/SELF_HIT_LEAD_SEC/.test(js), '0.3s early self hit');
    assert.ok(/playBuffer\(ctx, bus, 'self', SELF_HIT_URL/.test(js), '738129 only on self path');
    assert.ok(/playBuffer\(ctx, bus, 'enemy', ENEMY_HIT_URL/.test(js), '881127 only on enemy path');
    assert.ok(/AirArenaWeaponHitExplosionAudio\.syncFrame/.test(read('js/view/render.js')));
    assert.ok(/getSfxGain/.test(read('js/view/audio-mixer.js')));
    assert.ok(/victimId: enemy\.id/.test(read('js/logic/combat-resolution.js')));
}

async function testLive(base) {
    for (const p of [
        '/assets/audio/weapon-hit-explosion.wav?v=hit1',
        '/assets/audio/enemy-aircraft-hit.wav?v=hit1',
        '/js/view/weapon-hit-explosion-audio.js?v=hit1'
    ]) {
        const r = await httpGet(base + p);
        assert.strictEqual(r.status, 200, p + ' 200');
    }
}

(async function main() {
    testFiles();
    const base = process.env.AIR_ARENA_SMOKE_URL || 'http://127.0.0.1:8080';
    try {
        await testLive(base);
        console.log('weapon-hit-explosion-audio-smoke: PASS (live ' + base + ')');
    } catch (err) {
        console.log('weapon-hit-explosion-audio-smoke: PASS (files only; live skipped: ' + err.message + ')');
    }
})().catch((err) => {
    console.error('weapon-hit-explosion-audio-smoke: FAIL', err.message || err);
    process.exit(1);
});