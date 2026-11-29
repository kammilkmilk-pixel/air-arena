#!/usr/bin/env node
'use strict';

const path = require('path');
const fs = require('fs');
const assert = require('assert');

const ReplayHud = require(path.join(__dirname, '../js/view/replay-hud.js'));

const cur = ReplayHud.resolveCursor(2.4, 4);
assert.strictEqual(cur.turnIdx, 1);
assert.ok(cur.progress > 0.39 && cur.progress < 0.41);
assert.strictEqual(ReplayHud.resolveCursor(1, 3).turnIdx, 0);

const log = {
    hpTrack: { red: new Array(101).fill(80), blue: new Array(101).fill(40) },
    red: { chain: [{ resultingAP: 90 }] },
    blue: { chain: [{ resultingAP: 60 }] },
    seatEndState: {
        red: {
            hp: 70,
            pylons: [
                { id: 1, weaponType: 'fox2', state: 'empty', ammo: 0, ammoMax: 1 },
                { id: 4, weaponType: 'rocket', state: 'armed', ammo: 6, ammoMax: 9 }
            ]
        },
        blue: {
            hp: 0,
            pylons: [{ id: 1, weaponType: 'fox1', state: 'empty', ammo: 0, ammoMax: 1 }]
        }
    },
    redMslTracks: { 1: (function () {
        const a = new Array(101);
        a[40] = { pos: { x: 1, y: 2, z: 3 } };
        a[41] = { pos: { x: 1, y: 2, z: 4 } };
        return a;
    }()) }
};
log.hpTrack.red[50] = 55;
log.hpTrack.blue[50] = 0;

const prev = {
    red: { chain: [{ resultingAP: 120 }] },
    blue: { chain: [{ resultingAP: 100 }] },
    seatEndState: {
        red: {
            pylons: [
                { id: 1, weaponType: 'fox2', state: 'armed', ammo: 1, ammoMax: 1 },
                { id: 4, weaponType: 'rocket', state: 'armed', ammo: 9, ammoMax: 9 }
            ]
        },
        blue: {
            pylons: [{ id: 1, weaponType: 'fox1', state: 'armed', ammo: 1, ammoMax: 1 }]
        }
    }
};

const early = ReplayHud.seatVitalsFromLog('red', log, prev, 10, 0.1);
assert.strictEqual(early.hp, 80, 'HP from hpTrack, not post-match 70');
assert.ok(early.ap > 116 && early.ap < 118, 'AP interpolates from previous resultingAP');
assert.strictEqual(early.pylons[0].state, 'armed', 'FOX still on the rail before launch');
assert.strictEqual(early.pylons[1].ammo, 9, 'unfired nest keeps start-of-turn magazine');

const late = ReplayHud.seatVitalsFromLog('red', log, prev, 50, 0.5);
assert.strictEqual(late.hp, 55);
assert.strictEqual(late.pylons[0].state, 'empty', 'FOX gone after launch step');
assert.strictEqual(late.pylons[1].state, 'armed');

const dead = ReplayHud.seatVitalsFromLog('blue', log, prev, 50, 0.5);
assert.strictEqual(dead.hp, 0);

const uiSrc = fs.readFileSync(path.join(__dirname, '../js/view/ui.js'), 'utf8');
assert.ok(/function uiHidePhaseBanner/.test(uiSrc), 'phase banner can hide');
assert.ok(/isReplayMode\(\)\) return/.test(uiSrc) || /isReplayMode\(\)\) \{[\s\S]*return;/.test(uiSrc),
    'phase banner skipped in replay');
assert.ok(/AirArenaReplayHud\.seatVitalsFromLog/.test(uiSrc), 'seat vitals use replay snapshot');

const gameSrc = fs.readFileSync(path.join(__dirname, '../js/game.js'), 'utf8');
assert.ok(/uiHidePhaseBanner/.test(gameSrc), 'enter replay hides ENGAGEMENT OVER');
assert.ok(/uiRefreshSeatVitals/.test(gameSrc), 'replay frame refreshes top roster vitals');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
assert.ok(/js\/view\/replay-hud\.js/.test(html), 'replay-hud script tagged');

console.log('replay-hud-restore-smoke: PASS');
