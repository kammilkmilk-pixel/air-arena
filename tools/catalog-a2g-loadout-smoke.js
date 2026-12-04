#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ui = fs.readFileSync(path.join(__dirname, '..', 'js/view/ui.js'), 'utf8');
const locale = fs.readFileSync(path.join(__dirname, '..', 'js/core/locale.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'css/style.css'), 'utf8');

assert.ok(/function uiPylonsWithA2gStores/.test(ui), 'A2G pylon mapper');
assert.ok(/match-a2g-rocket-/.test(ui) && /match-a2g-bomb-/.test(ui), 'catalog A2G toggles');
assert.ok(/catalog\.a2gRocket/.test(locale) && /多管火箭/.test(locale), 'zh rocket label');
assert.ok(/catalog\.a2gBomb/.test(locale), 'bomb label');
assert.ok(/\.match-a2g-row/.test(css), 'A2G row CSS');
console.log('catalog-a2g-loadout-smoke: PASS');