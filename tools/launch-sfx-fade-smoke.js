#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const env = fs.readFileSync(path.join(__dirname, '..', 'js/view/launch-sfx-gain-envelope.js'), 'utf8');
const msl = fs.readFileSync(path.join(__dirname, '..', 'js/view/missile-launch-audio.js'), 'utf8');
const rkt = fs.readFileSync(path.join(__dirname, '..', 'js/view/rocket-launch-audio.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

assert.ok(/FADE_START_SEC\s*=\s*2/.test(env), 'fade begins at 2 seconds');
assert.ok(/FADE_END_SEC\s*=\s*4/.test(env), 'fade completes at 4 seconds');
assert.ok(!/0\.22|dur \* 0\.22|Math\.min\(0\.18/.test(msl + rkt), 'removed short tail fade');
assert.ok(msl.includes('AirArenaLaunchSfxGainEnvelope.apply'), 'missile uses shared envelope');
assert.ok(/FADE_START_SEC\s*=\s*4/.test(rkt) && /SRC_OFFSET_SEC\s*=\s*0\.5/.test(rkt), 'rocket uses 0.5–6s slice and 4–6s fade');
assert.ok(!rkt.includes('AirArenaLaunchSfxGainEnvelope'), 'rocket envelope is separate from missile');
assert.ok(html.includes('launch-sfx-gain-envelope.js'), 'index loads envelope before launch clips');
console.log('launch-sfx-fade-smoke: PASS');