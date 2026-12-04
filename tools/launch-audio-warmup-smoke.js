#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const pre = fs.readFileSync(path.join(__dirname, '..', 'js/view/launch-audio-preload.js'), 'utf8');
const msl = fs.readFileSync(path.join(__dirname, '..', 'js/view/missile-launch-audio.js'), 'utf8');
const rkt = fs.readFileSync(path.join(__dirname, '..', 'js/view/rocket-launch-audio.js'), 'utf8');

assert.ok(/function prefetch/.test(pre) && /function decode/.test(pre), 'shared launch prefetch+decode');
assert.ok(/function warmup/.test(msl) && /AirArenaLaunchAudioPreload/.test(msl), 'missile launch warmup');
assert.ok(/function warmup/.test(rkt) && /slicePlayWindow/.test(rkt), 'rocket slices at warmup not play');
assert.ok(/preload\(\)/.test(msl) && /preload\(\)/.test(rkt), 'eager fetch on load');
console.log('launch-audio-warmup-smoke: PASS');