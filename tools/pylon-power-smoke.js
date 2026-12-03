#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

global.window = global;
global.CONFIG = { debug: false };
global.pylonWeaponType = (p) => p.weaponType || 'fox2';
global.dropConflictingPylonPower = () => 0;
global.GameContext = {
    stateMachine: null,
    teams: {},
    getTeam(id) { return this.teams[id]; },
    isAnimating() { return false; },
    isReplayMode() { return false; }
};

const smSrc = fs.readFileSync(path.join(ROOT, 'js/core/state-machine.js'), 'utf8');
vm.runInThisContext(smSrc, { filename: 'state-machine.js' });

const sm = global.GameContext.stateMachine;
assert(sm && typeof sm.togglePylonPower === 'function', 'stateMachine.togglePylonPower');

function makeTeam() {
    return {
        id: 'red',
        isDestroyed: false,
        ready: false,
        weapon: 'missile',
        wpnQueued: false,
        queuedAction: null,
        pylons: [{ id: 1, state: 'standby', weaponType: 'fox2' }]
    };
}

const t = makeTeam();
global.GameContext.teams.red = t;

assert.strictEqual(sm.togglePylonPower('red', 1), 'powering');
assert.strictEqual(t.pylons[0].state, 'powering');
assert.strictEqual(sm.togglePylonPower('red', 1), 'standby');
assert.strictEqual(t.pylons[0].state, 'standby');

t.pylons[0].state = 'armed';
assert.strictEqual(sm.togglePylonPower('red', 1), 'armed');
assert.strictEqual(t.pylons[0].state, 'armed');

console.log('pylon-power-smoke: PASS');