#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const hud = fs.readFileSync(path.join(__dirname, '..', 'js/view/radio-hud.js'), 'utf8');
const sync = fs.readFileSync(path.join(__dirname, '..', 'js/view/weapon-launch-audio-sync.js'), 'utf8');
const render = fs.readFileSync(path.join(__dirname, '..', 'js/view/render.js'), 'utf8');

assert.ok(!/function playLaunchSfx/.test(hud), 'launch SFX removed from radio batch');
assert.ok(/WeaponLaunchAudioSync\.syncFrame/.test(render), 'render syncs launch SFX to combat frame');
assert.ok(/radioCues/.test(sync) && /AirArenaMissileLaunchAudio/.test(sync), 'launch sync uses per-turn radio cues');
assert.ok(/AirArenaRocketLaunchAudio/.test(sync), 'rocket launch in sync module');
assert.ok(/AirArenaFlareDispenseAudio/.test(sync) && /flare_away/.test(sync), 'flare dispense in sync module');
assert.ok(/AirArenaChaffDispenseAudio/.test(sync) && /chaff_away/.test(sync), 'chaff dispense in sync module');
assert.ok(/ti > sfxStep \+ 1/.test(sync), 'launch sync allows one-frame combat step slack');
assert.ok(/CHAFF_DISPENSE_LEAD_SEC = 1\.4/.test(sync) && /armChaffDispenseForTurn/.test(sync),
    'chaff dispense uses wall-clock lead before cloud step');
console.log('launch-sfx-radio-smoke: PASS');