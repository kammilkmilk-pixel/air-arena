#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const js = fs.readFileSync(path.join(__dirname, '..', 'js/view/radio-hud.js'), 'utf8');
assert.ok(/function playLaunchSfx/.test(js), 'playLaunchSfx helper');
const fn = js.slice(js.indexOf('function playLaunchSfx'), js.indexOf('function fireVoice'));
assert.ok(/fire_msl/.test(fn) && /fire_fox1/.test(fn) && /MissileLaunchAudio/.test(fn), 'FOX launch in playLaunchSfx');
assert.ok(/fire_rocket/.test(fn) && /RocketLaunchAudio/.test(fn), 'rocket launch in playLaunchSfx');
const fire = js.slice(js.indexOf('function fireVoice'), js.indexOf('function showCue'));
const launchPos = fire.indexOf('playLaunchSfx(cue)');
const ttsPos = fire.indexOf('if (!ttsOn()) return');
assert.ok(launchPos >= 0 && ttsPos >= 0 && launchPos < ttsPos, 'launch SFX runs before TTS gate');
console.log('launch-sfx-radio-smoke: PASS');