#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ui = fs.readFileSync(path.join(__dirname, '..', 'js/view/ui.js'), 'utf8');
const render = fs.readFileSync(path.join(__dirname, '..', 'js/view/render.js'), 'utf8');
const stop = fs.readFileSync(path.join(__dirname, '..', 'js/view/combat-audio-stop.js'), 'utf8');

assert.ok(/stopAll/.test(stop) && /EngineAudio\.stop/.test(stop), 'combat audio stop halts engine');
assert.ok(/MinigunAudio\.stop/.test(stop) && /stopVoice/.test(stop), 'combat audio stop halts gun and sfx bus');
assert.ok(/game_over:[\s\S]*AirArenaCombatAudio\.stopAll/.test(ui), 'game_over stops combat audio');
assert.ok(/combatSfxMute/.test(render), 'render mutes combat sync after engagement over');
console.log('combat-audio-stop-smoke: PASS');