#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const CONFIG = require(path.join(ROOT, 'js/core/config.js'));
assert.strictEqual(CONFIG.visual.openingChaseDist, 4);
assert.strictEqual(CONFIG.visual.afterburnerRadiusScale, 0.5);
assert.strictEqual(CONFIG.weapons.fox2.flightWorldUniformScale, 2.5);
assert.strictEqual(CONFIG.weapons.rocket.model.scale, 0.3);
assert.strictEqual(CONFIG.weapons.rocket.model.rotX, Math.PI / 2);
assert.strictEqual(CONFIG.weapons.rocket.flightBodyScale, 0.833);

const game = read('js/game.js');
assert.ok(/CONFIG\.visual\.afterburnerRadiusScale/.test(game), 'afterburner reads CONFIG.visual');
assert.ok(/readVisualCameraCfg/.test(game), 'chase cam reads CONFIG.visual');
assert.ok(!/const CHASE_CAM_DIST = 4/.test(game), 'CHASE_CAM_DIST magic constant removed');
assert.ok(/prepareStoreMeshBase\(rocketGltf, 'rocket'/.test(game), 'rocket store uses rocket weapon config');
assert.ok(/function applyWeaponFlightVisualScale/.test(game), 'flight scale helper exists');

const render = read('js/view/render.js');
assert.ok(/applyWeaponFlightVisualScale\(mBody/.test(render), 'FOX in-flight uses multiply helper');
assert.ok(!/mBody\.scale\.set\(2\.5, 2\.5, 2\.5\)/.test(render), 'no hard FOX scale.set overwrite');

const rocket = read('js/logic/rocket.js');
assert.ok(/applyWeaponFlightVisualScale\(body, 'rocket'\)/.test(rocket), 'rocket flight uses helper');

const pkg = JSON.parse(read('package.json'));
assert.ok(/ACTIVE THEATER/.test(pkg.description), 'package description matches product');

const html = read('index.html');
assert.ok(/data-i18n="boot\.subtitle"/.test(html), 'boot subtitle i18n');
assert.ok(/width="240" height="240"/.test(html), 'boot QR HTML matches CSS intent');

const locale = read('js/core/locale.js');
assert.ok(/'hud\.gunTooltip'/.test(locale), 'GUN tooltip locale key');
assert.ok(/function tf\(/.test(locale), 'locale tf() for SMS templates');

const hud = read('js/view/hud.js');
assert.ok(/AirArenaLocale\.t\('hud\.gunTooltip'\)/.test(hud), 'HUD reads GUN tooltip from locale');

const ui = read('js/view/ui.js');
assert.ok(/uiTf\('sms\.pylonPowering'/.test(ui), 'pylon SMS via locale');

assert.ok(/multiplyScalar/.test(read('js/logic/rocket.js')), 'rocket flight multiplies store scale');
assert.ok(/Shared chromatic glitch ghosts/.test(read('css/style.css')), 'glitch CSS deduplicated');

console.log('knight-visual-smoke: PASS');