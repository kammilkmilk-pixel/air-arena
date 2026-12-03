'use strict';
/**
 * Smoke: B2 layered clouds query gating, periodic noise + self-occlusion helpers,
 * default untouched behavior, and split-screen FPS policy (`?v=cloud1`).
 * Usage: node tools/layered-clouds-smoke.js
 */
const assert = require('assert');
const puppeteer = require('puppeteer');
const LayeredClouds = require('../js/view/layered-clouds.js');

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8080';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// 1. Deterministic Node unit checks (no browser needed)
{
    const defCfg = LayeredClouds.parseQueryConfig('?lab=1&skipSetup=1&v=panecam6');
    assert.strictEqual(defCfg.enabled, false, 'non-cloud ?v= must keep clouds disabled');

    const cloudCfg = LayeredClouds.parseQueryConfig('?lab=1&skipSetup=1&v=cloud1');
    assert.strictEqual(cloudCfg.enabled, true, '?v=cloud1 must enable clouds');
    assert.strictEqual(cloudCfg.quality, 'med');
    assert.strictEqual(cloudCfg.splitPolicy, 'off', 'default cloud split policy should disable split-screen');

    const overrideOff = LayeredClouds.parseQueryConfig('?v=cloud1&clouds=0');
    assert.strictEqual(overrideOff.enabled, false, '?clouds=0 must override ?v=cloud1 off');

    const degradeCfg = LayeredClouds.parseQueryConfig('?clouds=1&cloudQuality=high&cloudSplit=degrade');
    assert.strictEqual(degradeCfg.enabled, true);
    assert.strictEqual(degradeCfg.quality, 'high');
    assert.strictEqual(degradeCfg.splitPolicy, 'degrade');

    const S = 64;
    const noise = LayeredClouds.buildPeriodicCloudNoiseData(S);
    assert.strictEqual(noise.length, S * S * 4);
    let minR = 255;
    let maxR = 0;
    let maxWrapDiff = 0;
    for (let i = 0; i < S; i++) {
        for (let x = 0; x < S; x++) {
            const r = noise[(i * S + x) * 4];
            if (r < minR) minR = r;
            if (r > maxR) maxR = r;
        }
        // Check seamless periodic wrap between x=0 and x=S-1
        const leftR = noise[(i * S + 0) * 4];
        const rightR = noise[(i * S + (S - 1)) * 4];
        const diff = Math.abs(leftR - rightR);
        if (diff > maxWrapDiff) maxWrapDiff = diff;
    }
    assert(minR < 48 && maxR > 205, `weather channel should span wide contrast after blur, got [${minR}, ${maxR}]`);
    assert(maxWrapDiff < 48, `periodic blurred noise should wrap smoothly without hard seam, got maxWrapDiff=${maxWrapDiff}`);

    const sunDir = { x: 0, y: 0.8, z: 0.6 };
    const testLobes = [
        { bankId: 1, bankCx: 0, bankCy: 50, bankCz: 0, bankSpan: 50, x: 0, y: 30, z: -20, rx: 35, ry: 35 },
        { bankId: 1, bankCx: 0, bankCy: 50, bankCz: 0, bankSpan: 50, x: 0, y: 62, z: 4, rx: 38, ry: 38 }
    ];
    LayeredClouds.computeClusterSelfOcclusion(testLobes, sunDir);
    assert(testLobes[0].selfOcc > testLobes[1].selfOcc, 'shadowed lower lobe must receive higher selfOcc than sunward crown');
    assert(testLobes[1].sunSideBias > testLobes[0].sunSideBias, 'sunward lobe must have higher sunSideBias');
}

// 2. Live browser integration checks
(async () => {
    const browser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--mute-audio', '--ignore-gpu-blocklist']
    });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(120000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));

    // A. Default game URL (clouds OFF -> split-screen 4 panes intact)
    await page.goto(`${BASE_URL}/?lab=1&skipSetup=1&batchFast=0&autoExport=0&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=panecam6`, {
        waitUntil: 'domcontentloaded'
    });
    await page.waitForFunction(() => !!(window.AirArenaLayeredClouds && window.AirArenaMultiView && window.GameContext), { timeout: 90000 });
    await sleep(1400);

    const defState = await page.evaluate(() => {
        const mv = window.AirArenaMultiView;
        ['red', 'red2', 'blue', 'blue2'].forEach((id) => mv.open(id));
        return {
            cloudStats: window.AirArenaLayeredClouds.getStats(),
            maxPanes: mv.maxAllowedPanes(),
            openIds: mv.getOpenIds(),
            hasCloudRoot: !!(typeof scene !== 'undefined' && scene.getObjectByName('LAYERED_CLOUDS_PROTOTYPE_ROOT'))
        };
    });
    assert.strictEqual(defState.cloudStats.enabled, false, 'default URL must not enable clouds');
    assert.strictEqual(defState.cloudStats.initialized, false, 'default URL must not allocate cloud meshes');
    assert.strictEqual(defState.hasCloudRoot, false, 'default URL scene must have no cloud group');
    assert.strictEqual(defState.maxPanes, 4, 'default URL must allow 4 split panes');
    assert.strictEqual(defState.openIds.length, 4, 'default URL must open 4 split panes');

    // B. Cloud prototype URL (?v=cloud1 -> clouds ON + single-viewport lock + seat switching intact)
    await page.goto(`${BASE_URL}/?lab=1&skipSetup=1&batchFast=0&autoExport=0&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=cloud1`, {
        waitUntil: 'domcontentloaded'
    });
    await page.waitForFunction(() => !!(window.AirArenaLayeredClouds && window.AirArenaMultiView && window.GameContext), { timeout: 90000 });
    await sleep(1800);

    const cloudState = await page.evaluate(() => {
        const mv = window.AirArenaMultiView;
        ['red', 'red2', 'blue', 'blue2'].forEach((id) => mv.open(id));
        const afterOpenAll = mv.getOpenIds();
        const toggled = mv.toggleFromSeatButton('blue');
        return {
            stats: window.AirArenaLayeredClouds.getStats(),
            maxPanes: mv.maxAllowedPanes(),
            afterOpenAll,
            toggled,
            isSplit: mv.isSplit(),
            hasCloudRoot: !!(typeof scene !== 'undefined' && scene.getObjectByName('LAYERED_CLOUDS_PROTOTYPE_ROOT')),
            horizonGroundExtent: (typeof ground !== 'undefined' && ground && ground.geometry && ground.geometry.parameters)
                ? Math.max(ground.geometry.parameters.width || 0, ground.geometry.parameters.height || 0)
                : 0,
            hasHorizonApron: !!(typeof scene !== 'undefined' && scene.getObjectByName('CLOUD_HORIZON_APRON')),
            shadowRadius: (typeof dirLight !== 'undefined' && dirLight && dirLight.shadow) ? dirLight.shadow.radius : 0
        };
    });
    assert.strictEqual(cloudState.stats.enabled, true, '?v=cloud1 must enable clouds');
    assert.strictEqual(cloudState.stats.initialized, true, '?v=cloud1 must initialize cloud meshes');
    assert.strictEqual(cloudState.hasCloudRoot, true, '?v=cloud1 must attach LAYERED_CLOUDS_PROTOTYPE_ROOT');
    assert.strictEqual(cloudState.hasHorizonApron, false, 'transparent CLOUD_HORIZON_APRON removed — horizon uses expanded ground only');
    assert(cloudState.horizonGroundExtent >= 3800, 'tactical ground must expand for seamless horizon mist');
    assert(cloudState.stats.horizonGroundExtent >= 3800, 'getStats() must report expanded horizon ground extent');
    assert(cloudState.shadowRadius >= 8, 'dirLight PCFSoftShadowMap radius should be softened >= 8');
    assert(cloudState.stats.sceneFog && cloudState.stats.sceneFog.near === 160 && cloudState.stats.sceneFog.far === 760,
        'sceneFog near/far should match softened floor/city fog settings');
    assert(cloudState.stats.drawCalls >= 10, 'cloud stack drawCalls expected >= 10');
    assert(cloudState.stats.patchedMaterialCount >= 10, 'world cloud-shadow receiver hook should patch city/ground materials');
    assert.strictEqual(cloudState.maxPanes, 1, '?v=cloud1 default splitPolicy=off must cap panes to 1');
    assert.strictEqual(cloudState.afterOpenAll.length, 1, 'open() calls must stay capped to 1 pane');
    assert.strictEqual(cloudState.isSplit, false, 'isSplit() must remain false under splitPolicy=off');
    assert.deepStrictEqual(cloudState.toggled.ids, ['blue'], 'seat button must switch active single-pane focus to blue');

    // C. Optional degraded split override (?v=cloud1&cloudSplit=degrade -> 4 panes allowed)
    await page.goto(`${BASE_URL}/?lab=1&skipSetup=1&batchFast=0&autoExport=0&mode=2v2&arena=dense-urban&map=citymap&brains=test_01&v=cloud1&cloudSplit=degrade`, {
        waitUntil: 'domcontentloaded'
    });
    await page.waitForFunction(() => !!(window.AirArenaLayeredClouds && window.AirArenaMultiView && window.GameContext), { timeout: 90000 });
    await sleep(1500);

    const degradeState = await page.evaluate(() => {
        const mv = window.AirArenaMultiView;
        ['red', 'red2', 'blue', 'blue2'].forEach((id) => mv.open(id));
        return {
            splitPolicy: window.AirArenaLayeredClouds.getSplitPolicy(),
            maxPanes: mv.maxAllowedPanes(),
            openIds: mv.getOpenIds(),
            isSplit: mv.isSplit()
        };
    });
    assert.strictEqual(degradeState.splitPolicy, 'degrade');
    assert.strictEqual(degradeState.maxPanes, 4);
    assert.strictEqual(degradeState.openIds.length, 4);
    assert.strictEqual(degradeState.isSplit, true);
    assert.strictEqual(errors.length, 0, `unexpected page errors: ${JSON.stringify(errors)}`);

    console.log('PASS layered-clouds-smoke', JSON.stringify({
        defaultOpenPanes: defState.openIds.length,
        cloudDrawCalls: cloudState.stats.drawCalls,
        patchedMaterials: cloudState.stats.patchedMaterialCount,
        cloudSinglePaneFocus: cloudState.toggled.ids,
        degradeOpenPanes: degradeState.openIds.length
    }));
    await browser.close();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
