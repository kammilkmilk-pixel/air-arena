#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const turnSrc = fs.readFileSync(path.join(ROOT, 'js/logic/combat-turn.js'), 'utf8');
const wreckSrc = fs.readFileSync(path.join(ROOT, 'js/core/state-machine-wreck.js'), 'utf8');
const resSrc = fs.readFileSync(path.join(ROOT, 'js/logic/combat-resolution.js'), 'utf8');

assert.ok(/if \(softKill\) \{[\s\S]*groundBurst/.test(turnSrc),
    'soft kills branch on groundBurst for impact finalize');
assert.ok(/beginWreckFall\(id, 0\)/.test(turnSrc),
    'in-air soft wreck continues falling (no extra WEGO auto-turn)');
assert.ok(!/wreckFallPending/.test(turnSrc),
    'no automatic wreck-only WEGO between normal turns');
assert.ok(/ground_explosion/.test(wreckSrc), 'finalize uses ground explosion not debris');
assert.ok(!/spawnAircraftDebris/.test(wreckSrc), 'no mid-air aircraft debris shard burst');
assert.ok(/wreckGroundBurst[\s\S]*ground_explosion/.test(resSrc),
    'resolver fires ground explosion when soft wreck touches ground');
assert.ok(/const soft = isFallingWreck[\s\S]*step % 2 === 0 && deadPos\.y > minH \+ 0\.1[\s\S]*scale: 1\.5, opacity: 0\.45/.test(resSrc),
    'soft wreck uses dense in-air trail from PR #43 era');
assert.ok(!/step % 4 === 0[\s\S]*scale: 1\.1, opacity: 0\.4/.test(resSrc), 'no chaff-like light puff trail');
assert.ok(!/pushWreckTrailBlackSmoke/.test(resSrc), 'no black-puff stand-in helper');
assert.ok(/is1v1SkirmishMatch/.test(turnSrc) && /wreckPending && !is1v1SkirmishMatch\(\)/.test(turnSrc),
    '1v1 skips wreck-fall filler turns before game_over');

console.log('wreck-fall-smoke: PASS');