#!/usr/bin/env node
'use strict';
// ============================================================================
// chaff-hud-and-models-smoke.js — Rei_04 freeze, Asuke_01 registry, and
// chaff-cloud proximity opacity fade on enemy HUD box & telemetry numbers
// ============================================================================
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 1) Registry: DEFAULT_MODEL=Asuke_03, Asuke_02 + Asuke_01 + Rei_04 + Rei_03 registered, test_01 migrates to Asuke_03
{
    const sandbox = { window: {}, console };
    sandbox.globalThis = sandbox;
    sandbox.window.AirArenaAI = { decide() { return { from: 'Asuke_03' }; } };
    sandbox.AirArenaAI = sandbox.window.AirArenaAI;
    // Simulate frozen asuke_01-pilot-ai.js pre-binding Asuke_02 === AirArenaAI
    sandbox.AirArenaAIModels = { Asuke_02: sandbox.AirArenaAI };
    sandbox.window.AirArenaAIModels = sandbox.AirArenaAIModels;
    vm.runInNewContext(read('js/ai/ai-model-registry.js'), sandbox);
    const Reg = sandbox.AirArenaAIRegistry || sandbox.window.AirArenaAIRegistry;

    assert.strictEqual(Reg.DEFAULT_MODEL, 'Asuke_03', 'default model must be Asuke_03');
    const ids = Array.from(Reg.listModels()).map((m) => m.id);
    assert.deepStrictEqual(ids, ['Rei_03', 'Rei_04', 'Asuke_01', 'Asuke_02', 'Asuke_03'], 'registered models list');
    assert.strictEqual(Reg.migrateModelId('test_01'), 'Asuke_03', 'test_01 migrates to Asuke_03');
    assert.strictEqual(Reg.isKnownModel('Rei_04'), true, 'Rei_04 is known');
    assert.strictEqual(Reg.isKnownModel('Asuke_01'), true, 'Asuke_01 is known');
    assert.strictEqual(Reg.isKnownModel('Asuke_02'), true, 'Asuke_02 is known');
    assert.strictEqual(Reg.isKnownModel('Asuke_03'), true, 'Asuke_03 is known');
    assert.strictEqual(Reg.normalizeControlValue('Rei_04').aiModel, 'Rei_04');
    assert.strictEqual(Reg.normalizeControlValue('Asuke_01').aiModel, 'Asuke_01');
    assert.strictEqual(Reg.normalizeControlValue('Asuke_02').aiModel, 'Asuke_02');
    assert.strictEqual(Reg.normalizeControlValue('Asuke_03').aiModel, 'Asuke_03');
    const models = Reg.ensureModels();
    assert.notStrictEqual(models.Asuke_03, models.Asuke_02, 'Asuke_03 and Asuke_02 must be decoupled objects');
    assert.strictEqual(models.Asuke_03.enableAssetLossDoctrine, true, 'Asuke_03 enables asset-loss doctrine');
    assert.strictEqual(models.Asuke_02.enableAssetLossDoctrine, false, 'Asuke_02 isolates asset-loss doctrine OFF');
}

// 2) Frozen Rei_04 file exists, registers AirArenaAIModels.Rei_04, and preserves prev AirArenaAI
{
    const rei04Path = path.join(ROOT, 'js/ai/baselines/rei_04-pilot-ai.js');
    assert.ok(fs.existsSync(rei04Path), 'rei_04-pilot-ai.js must exist');
    const html = read('index.html');
    assert.ok(/js\/ai\/baselines\/rei_04-pilot-ai\.js/.test(html), 'index.html loads rei_04-pilot-ai.js');

    const sandbox = {
        window: {}, console, Math, Number, Array, Object, Set, Map, JSON,
        THREE: { Raycaster: class {}, Vector3: class {}, Box3: class {}, Quaternion: class {} }
    };
    sandbox.globalThis = sandbox;
    const liveRef = { tag: 'live_Asuke_01' };
    sandbox.window.AirArenaAI = liveRef;
    vm.runInNewContext(read('js/ai/baselines/rei_04-pilot-ai.js'), sandbox);
    assert.strictEqual(sandbox.window.AirArenaAI, liveRef, 'Rei_04 wrapper must restore live Asuke_01');
    assert.ok(sandbox.window.AirArenaAIModels.Rei_04, 'Rei_04 registered on AirArenaAIModels');
    assert.strictEqual(sandbox.window.AirArenaAIModels.Rei_04.modelId, 'Rei_04');
    assert.notStrictEqual(sandbox.window.AirArenaAIModels.Rei_04, liveRef, 'Rei_04 is an independent frozen object');
}

// 3) Chaff proximity HUD opacity fade (closer to chaff => more transparent)
{
    const hudSrc = read('js/view/hud.js');
    const startIdx = hudSrc.indexOf('function _pointToSegDist3D(');
    const endIdx = hudSrc.indexOf('window.updateDynamicHUD = function()');
    assert.ok(startIdx > 0 && endIdx > startIdx, 'computeChaffHudOpacity helper found in hud.js');

    const sandbox = { window: {}, Math, Number, Array, CONFIG: { weapons: { chaff: { cloudRadius: 10, cloudRadiusMax: 32, lifeSteps: 500 } } } };
    vm.runInNewContext(hudSrc.slice(startIdx, endIdx), sandbox);
    const fn = sandbox.window.computeChaffHudOpacity;
    assert.strictEqual(typeof fn, 'function', 'computeChaffHudOpacity exported on window');

    const shooter = { x: 0, y: 45, z: -100 };
    const enemy = { x: 0, y: 45, z: 0 };

    // No chaff => fully opaque
    assert.strictEqual(fn(shooter, enemy, []), 1, 'no chaff => opacity 1');

    // Far chaff (>100m away) => fully opaque
    assert.strictEqual(fn(shooter, enemy, [{ pos: { x: 200, y: 45, z: 200 }, ageSteps: 30, radius: 15 }]), 1, 'far chaff => opacity 1');

    // Monotonic fade as enemy gets closer to chaff cloud
    const op40 = fn(shooter, enemy, [{ pos: { x: 40, y: 45, z: 0 }, ageSteps: 60, radius: 18 }]);
    const op24 = fn(shooter, enemy, [{ pos: { x: 24, y: 45, z: 0 }, ageSteps: 60, radius: 18 }]);
    const op10 = fn(shooter, enemy, [{ pos: { x: 10, y: 45, z: 0 }, ageSteps: 60, radius: 18 }]);
    const op0  = fn(shooter, enemy, [{ pos: { x: 0,  y: 45, z: 0 }, ageSteps: 60, radius: 18 }]);
    assert.ok(op40 > op24 && op24 > op10 && op10 > op0,
        `opacity must decrease monotonically closer to chaff: ${op40} > ${op24} > ${op10} > ${op0}`);
    assert.ok(op0 <= 0.15 && op0 >= 0.10, `inside fresh chaff core should be ~0.12 translucent, got ${op0}`);

    // Chaff directly on LOS between shooter & enemy dims box too
    const opLos = fn(shooter, enemy, [{ pos: { x: 0, y: 45, z: -50 }, ageSteps: 40, radius: 16 }]);
    assert.ok(opLos < 0.25, `chaff directly on radar LOS should strongly fade HUD, got ${opLos}`);

    // Expired chaff => back to 1.0
    const opExpired = fn(shooter, enemy, [{ pos: { x: 0, y: 45, z: 0 }, ageSteps: 520, radius: 32 }]);
    assert.strictEqual(opExpired, 1, 'expired chaff must restore opacity 1');

    // Wired into dynamicHud.style.opacity
    assert.ok(/dynamicHud\.style\.opacity\s*=\s*String\(chaffHudOpacity\)/.test(hudSrc),
        'updateDynamicHUD applies chaffHudOpacity to #dynamic-hud');
}

console.log('chaff-hud-and-models-smoke: PASS (3/3 groups)');
