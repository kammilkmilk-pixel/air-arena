#!/usr/bin/env node
// ============================================================================
// combat-stutter-smoke.js — Regression & parity checks for AAE-61 Remedies 1–3:
//   1) City mesh Triangle BVH (`AirArenaObstacleBvh`) raycast parity + fast-reject
//   2) Eager VFX pool / texture / shader warmup & zero mid-combat shader recompile
//   3) Condensation 12-turn wake cache + MultiView single shadow/matrix pass
// Run: node tools/combat-stutter-smoke.js
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { performance } = require('perf_hooks');

const ROOT = path.join(__dirname, '..');

// Minimal deterministic PRNG (Mulberry32)
function makeRng(seed) {
    let s = seed >>> 0;
    return function rand() {
        s += 0x6D2B79F5;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Minimal 4x4 TRS + Vector3 stub matching Three.js column-major Matrix4
function makeMat4TRS(tx, ty, tz, ry, sx, sy, sz) {
    const c = Math.cos(ry), s = Math.sin(ry);
    // R_y * S in column-major order:
    return [
         c * sx,      0, -s * sx, 0,
              0,     sy,       0, 0,
         s * sz,      0,  c * sz, 0,
             tx,     ty,      tz, 1
    ];
}

function transformPoint(e, x, y, z) {
    return {
        x: e[0] * x + e[4] * y + e[8] * z + e[12],
        y: e[1] * x + e[5] * y + e[9] * z + e[13],
        z: e[2] * x + e[6] * y + e[10] * z + e[14]
    };
}

// Build a subdivided box mesh with `segs` subdivisions per face (12 * segs^2 triangles)
function buildSubdividedBoxGeometry(segs) {
    const positions = [];
    const indices = [];
    const faces = [
        // origin, uAxis, vAxis
        [[-0.5, -0.5,  0.5], [ 1, 0, 0], [0, 1, 0]],
        [[ 0.5, -0.5, -0.5], [-1, 0, 0], [0, 1, 0]],
        [[-0.5,  0.5,  0.5], [ 1, 0, 0], [0, 0,-1]],
        [[-0.5, -0.5, -0.5], [ 1, 0, 0], [0, 0, 1]],
        [[ 0.5, -0.5,  0.5], [ 0, 0,-1], [0, 1, 0]],
        [[-0.5, -0.5, -0.5], [ 0, 0, 1], [0, 1, 0]]
    ];
    let baseVert = 0;
    for (let f = 0; f < faces.length; f++) {
        const [o, uAx, vAx] = faces[f];
        for (let iy = 0; iy <= segs; iy++) {
            const v = iy / segs;
            for (let ix = 0; ix <= segs; ix++) {
                const u = ix / segs;
                positions.push(
                    o[0] + uAx[0] * u + vAx[0] * v,
                    o[1] + uAx[1] * u + vAx[1] * v,
                    o[2] + uAx[2] * u + vAx[2] * v
                );
            }
        }
        const row = segs + 1;
        for (let iy = 0; iy < segs; iy++) {
            for (let ix = 0; ix < segs; ix++) {
                const a = baseVert + iy * row + ix;
                const b = a + 1;
                const c = a + row;
                const d = c + 1;
                indices.push(a, b, d, a, d, c);
            }
        }
        baseVert += row * row;
    }
    const posArr = new Float32Array(positions);
    const idxArr = new Uint32Array(indices);
    return {
        attributes: {
            position: {
                array: posArr,
                count: posArr.length / 3,
                itemSize: 3,
                getX(i) { return posArr[i * 3]; },
                getY(i) { return posArr[i * 3 + 1]; },
                getZ(i) { return posArr[i * 3 + 2]; }
            }
        },
        index: {
            array: idxArr,
            count: idxArr.length,
            getX(i) { return idxArr[i]; }
        }
    };
}

// Reference brute-force raycast in world space (DoubleSide Möller-Trumbore)
function bruteRaycastWorld(origin, dir, near, far, meshes) {
    let bestDist = Infinity;
    let bestMesh = null;
    for (let m = 0; m < meshes.length; m++) {
        const mesh = meshes[m];
        if (!mesh.visible) continue;
        const pos = mesh.geometry.attributes.position.array;
        const idx = mesh.geometry.index.array;
        const e = mesh.matrixWorld.elements;
        for (let i = 0; i < idx.length; i += 3) {
            const ia = idx[i] * 3, ib = idx[i + 1] * 3, ic = idx[i + 2] * 3;
            const a = transformPoint(e, pos[ia], pos[ia + 1], pos[ia + 2]);
            const b = transformPoint(e, pos[ib], pos[ib + 1], pos[ib + 2]);
            const c = transformPoint(e, pos[ic], pos[ic + 1], pos[ic + 2]);

            const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
            const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
            const px = dir.y * e2z - dir.z * e2y;
            const py = dir.z * e2x - dir.x * e2z;
            const pz = dir.x * e2y - dir.y * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (det > -1e-11 && det < 1e-11) continue;
            const invDet = 1 / det;
            const tx = origin.x - a.x, ty = origin.y - a.y, tz = origin.z - a.z;
            const u = (tx * px + ty * py + tz * pz) * invDet;
            if (u < 0 || u > 1) continue;
            const qx = ty * e1z - tz * e1y;
            const qy = tz * e1x - tx * e1z;
            const qz = tx * e1y - ty * e1x;
            const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
            if (v < 0 || u + v > 1) continue;
            const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
            if (t >= near && t <= far && t < bestDist) {
                bestDist = t;
                bestMesh = mesh;
            }
        }
    }
    return bestMesh ? { distance: bestDist, object: bestMesh } : null;
}

// ----------------------------------------------------------------------------
// 1. Test AirArenaObstacleBvh mathematical parity + dynamic transform + speedup
// ----------------------------------------------------------------------------
const bvhApi = require(path.join(ROOT, 'js', 'core', 'obstacle-bvh.js'));
assert.ok(bvhApi && typeof bvhApi.buildGeometryBvh === 'function', 'obstacle-bvh exports buildGeometryBvh');
assert.ok(typeof bvhApi.raycastFirst === 'function', 'obstacle-bvh exports raycastFirst');
assert.ok(typeof bvhApi.anyHitBetween === 'function', 'obstacle-bvh exports anyHitBetween');
assert.ok(typeof bvhApi.installMeshBvh === 'function', 'obstacle-bvh exports installMeshBvh');

const rng = makeRng(20261202);
// 16 buildings * (12 * 5^2 = 300 tris) = 4,800 triangles across rotated, non-uniformly scaled meshes
const sharedGeo = buildSubdividedBoxGeometry(5);
const cityMeshes = [];
for (let i = 0; i < 16; i++) {
    const gx = (i % 4 - 1.5) * 42 + (rng() - 0.5) * 6;
    const gz = (Math.floor(i / 4) - 1.5) * 42 + (rng() - 0.5) * 6;
    const sx = 14 + rng() * 14;
    const sy = 24 + rng() * 56;
    const sz = 12 + rng() * 16;
    const ry = (rng() - 0.5) * Math.PI;
    const elems = makeMat4TRS(gx, sy * 0.5, gz, ry, sx, sy, sz);
    const mesh = {
        name: `bldg_${i}`,
        isMesh: true,
        visible: true,
        parent: null,
        geometry: sharedGeo,
        material: { side: 2 },
        matrixWorld: { elements: elems },
        children: []
    };
    bvhApi.installMeshBvh(mesh);
    cityMeshes.push(mesh);
}

const idxMeta = bvhApi.indexObstacles(cityMeshes);
assert.strictEqual(idxMeta.meshCount, 16, 'indexObstacles indexed all 16 building meshes');
assert.strictEqual(idxMeta.triCount, 4800, 'indexObstacles counted 4,800 total triangles');
assert.ok(idxMeta.maxObstacleY > 40 && idxMeta.maxObstacleY < 90, 'maxObstacleY matches building heights');

// Shared geometry builds BVH once and reuses it across all 16 clones
assert.ok(sharedGeo._aaBvh && sharedGeo._aaBvh.triCount === 300, 'Geometry BVH cached once on shared BufferGeometry');

let hitCount = 0;
const hitScratch = { distance: 0, point: { x: 0, y: 0, z: 0 }, object: null };
for (let r = 0; r < 300; r++) {
    const origin = {
        x: (rng() - 0.5) * 180,
        y: 2 + rng() * 95,
        z: (rng() - 0.5) * 180
    };
    let dx = rng() - 0.5, dy = (rng() - 0.5) * 0.6, dz = rng() - 0.5;
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const near = 0.1;
    const far = 25 + rng() * 180;

    const brute = bruteRaycastWorld(origin, dir, near, far, cityMeshes);
    const bvh = bvhApi.raycastFirst(origin, dir, near, far, cityMeshes, hitScratch);

    if (!brute) {
        assert.strictEqual(bvh, null, `Ray #${r}: expected miss, got hit at ${bvh && bvh.distance}`);
    } else {
        assert.ok(bvh !== null, `Ray #${r}: expected hit at ${brute.distance.toFixed(4)}, got miss`);
        const err = Math.abs(bvh.distance - brute.distance);
        assert.ok(err < 1e-3, `Ray #${r}: distance mismatch bvh=${bvh.distance} brute=${brute.distance}`);
        const expectedPx = origin.x + dir.x * bvh.distance;
        assert.ok(Math.abs(bvh.point.x - expectedPx) < 1e-3, `Ray #${r}: world hit point X matches`);
        hitCount++;
    }

    const toPos = {
        x: origin.x + dir.x * far,
        y: origin.y + dir.y * far,
        z: origin.z + dir.z * far
    };
    const anyHit = bvhApi.anyHitBetween(origin, toPos, near, cityMeshes, 0);
    assert.strictEqual(anyHit, brute !== null, `Ray #${r}: anyHitBetween matches brute-force`);
}
assert.ok(hitCount >= 40, `Randomized city ray parity exercised ${hitCount}/300 hits`);

// High-altitude fast-reject: ray completely above maxObstacleY returns immediately
const skyA = { x: -80, y: idxMeta.maxObstacleY + 15, z: -80 };
const skyB = { x:  80, y: idxMeta.maxObstacleY + 20, z:  80 };
assert.strictEqual(bvhApi.anyHitBetween(skyA, skyB, 0.1, cityMeshes), false, 'High-altitude ray fast-rejected');

// Dynamic matrix mutation auto-invalidates cached inverse matrix & world AABB
const mover = cityMeshes[0];
mover.matrixWorld.elements = makeMat4TRS(0, 200, 0, 0, 20, 20, 20);
bvhApi.indexObstacles(cityMeshes);
const hitMoved = bvhApi.anyHitBetween({ x: -30, y: 200, z: 0 }, { x: 30, y: 200, z: 0 }, 0.1, cityMeshes);
assert.strictEqual(hitMoved, true, 'Mutating mesh.matrixWorld auto-updates BVH world bounds & hit test');

// Micro-benchmark: 1,000 urban rays brute-force vs BVH
const benchRays = [];
for (let i = 0; i < 1000; i++) {
    const ox = (rng() - 0.5) * 160, oy = 8 + rng() * 60, oz = (rng() - 0.5) * 160;
    let dx = rng() - 0.5, dy = (rng() - 0.5) * 0.4, dz = rng() - 0.5;
    const l = Math.hypot(dx, dy, dz) || 1;
    benchRays.push({ o: { x: ox, y: oy, z: oz }, d: { x: dx / l, y: dy / l, z: dz / l }, far: 120 });
}
cityMeshes[0].matrixWorld.elements = makeMat4TRS(-60, 30, -60, 0.3, 18, 60, 18);
bvhApi.indexObstacles(cityMeshes);

const tBrute0 = performance.now();
let bruteHits = 0;
for (let i = 0; i < benchRays.length; i++) {
    const r = benchRays[i];
    if (bruteRaycastWorld(r.o, r.d, 0.05, r.far, cityMeshes)) bruteHits++;
}
const bruteMs = performance.now() - tBrute0;

const tBvh0 = performance.now();
let bvhHits = 0;
for (let i = 0; i < benchRays.length; i++) {
    const r = benchRays[i];
    if (bvhApi.raycastFirst(r.o, r.d, 0.05, r.far, cityMeshes, hitScratch)) bvhHits++;
}
const bvhMs = performance.now() - tBvh0;
assert.strictEqual(bvhHits, bruteHits, '1,000-ray benchmark hit counts match');

// ----------------------------------------------------------------------------
// 2. Source & integration checks for Remedies 1–3
// ----------------------------------------------------------------------------
function readRel(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const indexHtml = readRel('index.html');
assert.ok(/js\/core\/obstacle-bvh\.js\?v=stut1/.test(indexHtml), 'index.html loads obstacle-bvh.js?v=stut1');
assert.ok(/js\/view\/render\.js\?v=flare1-stut1/.test(indexHtml), 'index.html preserves flare1 prefix on render.js');
assert.ok(/js\/view\/hud\.js\?v=gun2-stut1/.test(indexHtml), 'index.html preserves gun2 prefix on hud.js');
assert.ok(
    indexHtml.indexOf('obstacle-bvh.js') < indexHtml.indexOf('map-loader.js'),
    'obstacle-bvh.js loads before map-loader.js'
);

const mapLoaderSrc = readRel('js/core/map-loader.js');
assert.ok(/AirArenaObstacleBvh\.installMeshBvh/.test(mapLoaderSrc), 'map-loader installs BVH on city meshes');
assert.ok(!/frustumCulled\s*=\s*false/.test(mapLoaderSrc), 'map-loader allows frustum culling on city meshes');

const combatResSrc = readRel('js/logic/combat-resolution.js');
assert.ok(/AirArenaObstacleBvh\.raycastFirst/.test(combatResSrc), 'combat-resolution uses BVH raycastFirst');
assert.ok(/AirArenaObstacleBvh\.anyHitBetween/.test(combatResSrc), 'combat-resolution uses BVH anyHitBetween');

const weaponSrc = readRel('js/logic/weapon.js');
assert.ok(/AirArenaObstacleBvh\.anyHitBetween/.test(weaponSrc), 'weapon.js FOX-1 LOS uses BVH anyHitBetween');

const hudSrc = readRel('js/view/hud.js');
assert.ok(/AirArenaObstacleBvh\.anyHitBetween/.test(hudSrc), 'hud.js uses BVH anyHitBetween');
assert.ok(/typeof isObscured === 'boolean'/.test(hudSrc), 'updateFox1SupportHud reuses precomputed isObscured boolean');

const groundExpSrc = readRel('js/view/ground-explosion-vfx.js');
assert.ok(/lt\.visible\s*=\s*true/.test(groundExpSrc) && !/lt\.visible\s*=\s*false/.test(groundExpSrc),
    'ground-explosion-vfx keeps pooled PointLights permanently visible at intensity 0 (no WebGLLights shader recompile)');
assert.ok(/warmup\s*\(/.test(groundExpSrc), 'ground-explosion-vfx exposes warmup()');

const mslHitSrc = readRel('js/view/missile-hit-vfx.js');
assert.ok(/sharedShardGeo/.test(mslHitSrc), 'missile-hit-vfx reuses shared unit BoxGeometry for shards');
assert.ok(/hitShardPool/.test(mslHitSrc) && /acquireHitShard/.test(mslHitSrc),
    'missile-hit-vfx pools shards instead of new Mesh+Material per hit');
assert.ok(/warmup\s*\(/.test(mslHitSrc), 'missile-hit-vfx exposes warmup()');

const dmgVfxSrc = readRel('js/view/damage-vfx.js');
const applySootBlock = dmgVfxSrc.slice(dmgVfxSrc.indexOf('function applySoot'), dmgVfxSrc.indexOf('function restoreLook'));
assert.ok(!/mat\.needsUpdate\s*=\s*true/.test(applySootBlock), 'damage-vfx applySoot does not trigger shader recompile');
assert.ok(/warmup\s*\(/.test(dmgVfxSrc), 'damage-vfx exposes warmup()');

const condSrc = readRel('js/view/condensation-vfx.js');
assert.ok(/fx\.center\.material\.map\s*!==\s*ashFadeTex/.test(condSrc),
    'condensation-vfx guards ashFadeTex assignment so heavy damage does not set material.needsUpdate every frame');
assert.ok(/_condWakeCache/.test(condSrc), 'condensation-vfx caches per-turn wake samples');
assert.ok(/function prebakeWakeCaches/.test(condSrc) && /prebakeRecentWakeCaches/.test(condSrc),
    'condensation-vfx exposes eager wake-cache prebake helpers');
assert.ok(/_lastWakeSig/.test(condSrc), 'condensation-vfx skips redundant static planning wake rebuilds');
assert.ok(/evalFlightPathPosAcrossTurns\(battleLog,\s*u,\s*0\.08,\s*outPos,\s*id\)/.test(condSrc),
    'condensation-vfx preserves cross-turn Bezier flight path sampling');

const multiViewSrc = readRel('js/view/multi-view.js');
assert.ok(/scene\.autoUpdate\s*=\s*false/.test(multiViewSrc) && /shadowMap\.autoUpdate\s*=\s*false/.test(multiViewSrc),
    'multi-view skips redundant scene matrix & 2048x2048 shadow-map passes on secondary panes');

const renderSrc = readRel('js/view/render.js');
assert.ok(/function warmupCombatVfxAndShaders/.test(renderSrc), 'render.js defines warmupCombatVfxAndShaders');
assert.ok(/renderer\.initTexture/.test(renderSrc) && /renderer\.compile/.test(renderSrc),
    'warmupCombatVfxAndShaders uploads textures and pre-compiles shaders');
assert.ok(/aircraftDebrisPool/.test(renderSrc) && /acquireAircraftDebrisMesh/.test(renderSrc),
    'render.js pools wreck debris instead of mid-hit BoxGeometry alloc');
assert.ok(/_mslTrailScratch/.test(renderSrc), 'render.js rebuilds missile trails with scratch vectors (no per-frame clone storm)');
assert.ok(/Pre-build EVERY pylon flyingMesh/.test(renderSrc),
    'warmup pre-builds every pylon flyingMesh/trailMesh before first launch');
assert.ok(/AirArenaMissileLaunchAudio[\s\S]*\.warmup/.test(renderSrc),
    'warmup decodes missile launch audio before first fire');
assert.ok(/AirArenaRocketLaunchAudio[\s\S]*\.warmup/.test(renderSrc),
    'warmup decodes rocket launch audio before first fire');
const mixerSrc = readRel('js/view/audio-mixer.js');
assert.ok(/MissileLaunchAudio\.warmup/.test(mixerSrc) && /RocketLaunchAudio\.warmup/.test(mixerSrc),
    'audio unlock pre-decodes launch clips after user gesture');
assert.ok(/ageFrames < 0\) return/.test(renderSrc) && /_aaExpanded/.test(renderSrc),
    'missile_hit expand is gated pre-impact and cached on the trigger');
assert.ok(/_sparkRewindScratch/.test(renderSrc), 'spark rewind uses scratch vectors instead of per-frame clones');

const helpersSrc = readRel('js/logic/combat-helpers.js');
assert.ok(/trigger\.velocities\s*=\s*vels/.test(helpersSrc),
    'sparkVelocitiesOf caches velocities on the trigger after first seed');

const cfgSrc = readRel('js/core/config.js');
assert.ok(/hideWakesInSplit:\s*false/.test(cfgSrc), 'config keeps MultiView condensation wakes visible by default');

const gameSrc = readRel('js/game.js');
assert.ok(/warmupCombatVfxAndShaders\(\)/.test(gameSrc), 'game.js calls warmupCombatVfxAndShaders during checkInit');
assert.ok(/prebakeWakeCaches\(\{\s*alsoPrev:\s*true\s*\}\)/.test(gameSrc),
    'startCombatAnimation prebakes newest (+ previous) wake caches before anim');
assert.ok(/prebakeRecentWakeCaches\(12\)/.test(gameSrc),
    'enterReplayMode prebakes up to 12-turn wake window');

const smSrc = readRel('js/core/state-machine.js');
assert.ok(!/commitTurn[\s\S]{0,280}prebakeWakeCaches/.test(smSrc),
    'commitTurn does not sync-prebake wakes (turn-boundary hitch)');
assert.ok(/prebakeWakeCachesAsync/.test(condSrc) && /prebakeWakeCachesAsync/.test(gameSrc),
    'startCombatAnimation time-slices wake prebake before anim');

console.log(
    `[combat-stutter-smoke] PASS — BVH parity (${hitCount}/300 hits exact, 4800 tris: ` +
    `brute=${bruteMs.toFixed(2)}ms vs bvh=${bvhMs.toFixed(2)}ms, ${(bruteMs / Math.max(0.05, bvhMs)).toFixed(1)}x speedup) + Remedies 1–3 contracts verified.`
);
