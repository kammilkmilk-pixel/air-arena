#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const env = fs.readFileSync(path.join(__dirname, '..', 'js/view/launch-sfx-gain-envelope.js'), 'utf8');
const msl = fs.readFileSync(path.join(__dirname, '..', 'js/view/missile-launch-audio.js'), 'utf8');
const rkt = fs.readFileSync(path.join(__dirname, '..', 'js/view/rocket-launch-audio.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

assert.ok(/FADE_START_SEC\s*=\s*3/.test(env), 'fade begins at 3 seconds');
assert.ok(/FADE_END_SEC\s*=\s*5\.5/.test(env), 'fade completes at 5.5 seconds');
assert.ok(!/0\.22|dur \* 0\.22|Math\.min\(0\.18/.test(msl + rkt), 'removed short tail fade');
assert.ok(msl.includes('AirArenaLaunchSfxGainEnvelope.apply'), 'missile uses shared envelope');
assert.ok(rkt.includes('AirArenaLaunchSfxGainEnvelope.apply'), 'rocket uses shared envelope');
assert.ok(html.includes('launch-sfx-gain-envelope.js'), 'index loads envelope before launch clips');
console.log('launch-sfx-fade-smoke: PASS');