#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const turnSrc = fs.readFileSync(path.join(ROOT, 'js/logic/combat-turn.js'), 'utf8');
const wreckSrc = fs.readFileSync(path.join(ROOT, 'js/core/state-machine-wreck.js'), 'utf8');

assert.ok(/if \(softKill\) \{[\s\S]*beginWreckFall\(id, 1\)/.test(turnSrc),
    'combat soft kills always schedule extra wreck-fall turn');
assert.ok(!/softKill && !groundBurst/.test(turnSrc),
    'groundBurst on death turn must not skip extra wreck fall');
assert.ok(/wreckFallPending/.test(turnSrc) && /scheduleWreckFallTurn/.test(turnSrc),
    'mid-match falling wreck auto-runs extra WEGO turn');
assert.ok(/finalizeWreckBurst/.test(wreckSrc) && /spawnAircraftDebris/.test(wreckSrc),
    'wreck burst spawns debris pool');
assert.ok(/type: 'debris'/.test(wreckSrc), 'debris logged for ACMI replay');

console.log('wreck-fall-smoke: PASS');