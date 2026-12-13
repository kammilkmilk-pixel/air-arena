#!/usr/bin/env node
'use strict';
// ============================================================================
// build-nyc-theater.js — Organic, asymmetric, color-unified NYC Estuary Theater
// Generates assets/maps/nyc_theater.json and bakes assets/maps/nyc_theater.ai-map.json.
// Guarantees:
//   - Organic non-rectangular 96x96 estuary terrain (no giant square pads/seawalls)
//   - Asymmetric urban districts & asymmetric airbase layouts
//   - Varied prism infill cottages/silos/pavilions between large GLB buildings
//   - Road-first Bezier network with mathematical ZERO road-through-building assertion
//   - Unified misty-slate harbor color palette across terrain, sky, water, roads, trees & buildings
// ============================================================================

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const MapFeatures = require(path.join(ROOT, 'js', 'core', 'map-features.js'));
const AiMap = require(path.join(ROOT, 'js', 'ai', 'ai-map.js'));
const BLDG_INDEX = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'assets', 'models', 'buildings', 'index.json'), 'utf8')
);
const BLDG_BY_ID = new Map(BLDG_INDEX.buildings.map((b) => [b.id, b]));

// ----------------------------------------------------------------------------
// Deterministic PRNG & 2D Value Noise / fBm
// ----------------------------------------------------------------------------
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash2(ix, iz, seed) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
    return t * t * (3 - 2 * t);
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function valueNoise2D(x, z, seed = 1337) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = smoothstep(x - ix);
    const fz = smoothstep(z - iz);
    const a = hash2(ix, iz, seed);
    const b = hash2(ix + 1, iz, seed);
    const c = hash2(ix, iz + 1, seed);
    const d = hash2(ix + 1, iz + 1, seed);
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fz) * 2 - 1;
}

function fbm2D(x, z, seed = 1337, octaves = 4) {
    let val = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
        val += valueNoise2D(x * freq, z * freq, seed + i * 97) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.04;
    }
    return val / norm;
}

function smoothFalloff(d, inner, outer) {
    if (d <= inner) return 1;
    if (d >= outer) return 0;
    const t = (d - inner) / (outer - inner);
    return 1 - smoothstep(t);
}

function round2(n) {
    return Number(Number(n).toFixed(2));
}

// ----------------------------------------------------------------------------
// Unified Color Palette ("Misty Slate Harbor & Weathered Limestone")
// ----------------------------------------------------------------------------
const PALETTE = {
    groundBase: 0x5c665d,       // muted coastal sage-slate
    waterColor: 0x2b4656,       // deep misty harbor slate-blue
    terrain: {
        mud: 0x2e3e47,
        shore: 0x7b7e76,        // weathered shoreline gravel/stone
        hill: 0x5e685a,         // muted coastal pine-sage
        rock: 0x6f767c,         // weathered granite slate
        snow: 0x9aa4ac
    },
    sky: {
        mode: 'color',
        color: 0x96aab9,
        fogColor: 0xa4b6c4,
        fogNear: 155,
        fogFar: 940,
        texture: '',
        radius: 950
    },
    lighting: {
        hemiSky: 0xcfdbe5,
        hemiGround: 0x5c6368,
        hemiIntensity: 0.78,
        ambient: 0xb6c0c8,
        ambientIntensity: 0.32,
        sunColor: 0xf4ece0,
        sunIntensity: 0.64,
        sunDirX: -0.52,
        sunDirY: 0.80,
        sunDirZ: -0.30
    },
    roadAsphalt: 0x454c54,
    roadStripe: 0xb8b39e,
    runwayAsphalt: 0x3b4148,
    runwayMark: 0xc5ccd2,
    redAccent: 0x8f4d4d,        // tasteful desaturated tactical crimson
    blueAccent: 0x4b6c8c,       // tasteful desaturated tactical steel-blue
    baseConcrete: 0x646c73,
    baseRoof: 0x555d64,
    baseBunker: 0x5f6568,
    baseTank: 0x7a8186,
    pierDeck: 0x696760,
    pierShed: 0x5a6269,
    // Subtle high-value multiplicative tints to pull all GLBs into one cohesive daylight grade without darkening facades
    glbTints: [
        0xe8eef2,
        0xedf0ec,
        0xeae8e2,
        0xe4ebef,
        0xefede8,
        0xe6ecee
    ],
    // Cohesive mid-tone weathered architectural palette harmonized with GLB facade luminance
    infillColors: [
        0x565d63, // weathered slate
        0x616769, // cool concrete
        0x6b6c67, // weathered limestone
        0x605c56, // muted stone-umber
        0x4f575e, // harbor steel-gray
        0x706c64, // warm coastal stucco
        0x585f5d, // sage concrete
        0x67635c, // weathered sandstone
        0x5c6262  // mist pewter
    ],
    treeColors: {
        pine: [0x394e40, 0x425747, 0x34483c, 0x4a5f4d],
        broadleaf: [0x4c604c, 0x566953, 0x455847, 0x5d6e56],
        autumn: [0x6e6a50, 0x7a7357, 0x64654d, 0x716c53] // desaturated olive-ochre, no neon orange
    }
};

// ----------------------------------------------------------------------------
// 1. Organic Asymmetric Estuary Heightfield (96 x 96 over 1000 x 1000)
// ----------------------------------------------------------------------------
const GROUND = {
    width: 1000,
    depth: 1000,
    color: PALETTE.groundBase,
    centerX: 10,
    centerZ: 0
};

const TERRAIN_SEG = 96;
const WATER_LEVEL = -1.5;

function distToSegment(px, pz, ax, az, bx, bz) {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz || 1e-6;
    const t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
    return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

function distToBox(px, pz, cx, cz, hx, hz) {
    const dx = Math.max(0, Math.abs(px - cx) - hx);
    const dz = Math.max(0, Math.abs(pz - cz) - hz);
    return Math.hypot(dx, dz);
}

/**
 * Evaluate continuous organic, non-symmetric height at world (x, z).
 */
function evalOrganicTerrainHeight(x, z) {
    // Domain warp so zero shorelines or hills follow straight axes or mirror symmetry
    const wx = x + fbm2D(x * 0.0068 + 11.3, z * 0.0068 - 7.1, 101, 3) * 34;
    const wz = z + fbm2D(x * 0.0068 - 19.4, z * 0.0068 + 13.7, 211, 3) * 34;
    const fine = fbm2D(x * 0.021 + 3.1, z * 0.021 - 5.4, 307, 3);
    const micro = fbm2D(x * 0.048 - 2.7, z * 0.048 + 8.9, 409, 2);

    // Start underwater (deep estuary basin)
    let land = -7.8 + fine * 1.4;

    // A) Central Asymmetric Harbor Island — composite of 3 off-axis organic lobes
    //    Lobe 1: Southwest/Central Financial Core
    const dLobeSW = Math.hypot((wx + 42) / 112, (wz + 30) / 106);
    //    Lobe 2: East/Northeast Midtown Peninsula
    const dLobeNE = Math.hypot((wx - 76) / 104, (wz + 14) / 96);
    //    Lobe 3: South/Southeast Old Harbor & Northwest Knoll
    const dLobeS = Math.hypot((wx - 12) / 128, (wz - 56) / 86);
    const islandSdf = Math.min(dLobeSW, dLobeNE, dLobeS);

    // Organic tidal coves indented asymmetrically into the central island
    const coveNW = smoothFalloff(Math.hypot(x + 116, z - 86), 14, 52);   // deep NW bay
    const coveSE = smoothFalloff(Math.hypot(x - 134, z + 96), 12, 50);   // curved SE inlet
    const coveS  = smoothFalloff(Math.hypot(x + 38,  z - 128), 10, 40);  // gentle south notch
    const islandField = smoothFalloff(islandSdf, 0.72, 1.07) - coveNW * 0.85 - coveSE * 0.82 - coveS * 0.55;

    if (islandField > 0) {
        const urbanH = 1.2 + fine * 0.9 + micro * 0.35;
        // Asymmetric wooded knoll in the northwest-center of the island (replaces rectangular park box)
        const knoll = smoothFalloff(Math.hypot((x + 42) / 1.15, (z - 42) / 0.92), 14, 58) * (7.2 + fine * 2.2);
        // Subtle rocky rise on the far east tip
        const eastRise = smoothFalloff(Math.hypot(x - 126, z + 6), 10, 44) * 3.4;
        const hIsland = lerp(-6.5, urbanH + knoll + eastRise, clamp(islandField * 1.35, 0, 1));
        land = Math.max(land, hIsland);
    }

    // B) Small Natural Harbor Islets (asymmetric, organic)
    const islets = [
        { cx: -188, cz: 98,  rx: 26, rz: 20, peak: 7.4 },  // SW pine rocky islet
        { cx: 204,  cz: -72, rx: 24, rz: 18, peak: 4.8 },  // E marshy sandbar islet
        { cx: 188,  cz: -178, rx: 20, rz: 16, peak: 6.2 }, // NE harbor skerry
        { cx: -196, cz: -138, rx: 19, rz: 15, peak: 5.1 }  // NW river rock
    ];
    for (const isl of islets) {
        const d = Math.hypot((wx - isl.cx) / isl.rx, (wz - isl.cz) / isl.rz);
        const f = smoothFalloff(d, 0.35, 1.08);
        if (f > 0) {
            land = Math.max(land, lerp(-6.5, isl.peak + fine * 1.4, f));
        }
    }

    // C) North Airbase Peninsula (Red — merges into NW rocky highlands, opens to NE bay)
    const dRedMain = Math.hypot((wx + 12) / 168, (wz + 262) / 76);
    const dRedWestNeck = Math.hypot((wx + 175) / 120, (wz + 285) / 92);
    const redBayNE = smoothFalloff(Math.hypot(x - 168, z + 210), 18, 62);
    const redField = smoothFalloff(Math.min(dRedMain, dRedWestNeck), 0.72, 1.08) - redBayNE * 0.75;
    if (redField > 0) {
        const redBluff = smoothFalloff(Math.hypot(x + 185, z + 288), 24, 105) * (14.5 + fine * 4.0);
        const redRearHills = smoothFalloff(Math.hypot((x - 15) / 1.8, (z + 368)), 25, 115) * (17.0 + fine * 5.0);
        const hRed = lerp(-6.8, 1.4 + fine * 0.8 + redBluff + redRearHills, clamp(redField * 1.35, 0, 1));
        land = Math.max(land, hRed);
    }

    // D) South Airbase Peninsula (Blue — asymmetric opposite silhouette: SE bluffs, SW open harbor bay)
    const dBlueMain = Math.hypot((wx - 22) / 172, (wz - 260) / 78);
    const dBlueEastNeck = Math.hypot((wx - 196) / 122, (wz - 292) / 96);
    const blueBaySW = smoothFalloff(Math.hypot(x + 158, z - 224), 18, 66);
    const blueField = smoothFalloff(Math.min(dBlueMain, dBlueEastNeck), 0.72, 1.08) - blueBaySW * 0.80;
    if (blueField > 0) {
        const blueBluff = smoothFalloff(Math.hypot(x - 195, z - 295), 24, 110) * (16.5 + fine * 4.5);
        const blueRearHills = smoothFalloff(Math.hypot((x + 20) / 1.9, (z - 375)), 25, 115) * (18.5 + fine * 5.2);
        const hBlue = lerp(-6.8, 1.4 + fine * 0.8 + blueBluff + blueRearHills, clamp(blueField * 1.35, 0, 1));
        land = Math.max(land, hBlue);
    }

    // E) Outer Asymmetric Continental Shores — West Palisades & East Coastal Ridges
    //    Meandering west shoreline X varies organically with Z
    const westShoreX = -212 + Math.sin(z * 0.0085 + 0.7) * 34 + Math.cos(z * 0.017 - 0.4) * 18 + fbm2D(x * 0.009, z * 0.009, 503, 3) * 26;
    if (x < westShoreX + 26) {
        const tW = smoothstep(clamp((westShoreX + 26 - x) / 64, 0, 1));
        const inlandW = clamp((westShoreX - x) / 220, 0, 1);
        const ridgeW = (10 + inlandW * 20) + fbm2D(x * 0.008, z * 0.008, 601, 4) * 10 + fine * 2.5;
        // Carve a wide harbor bay in the southwest around z ≈ +165
        const swHarborCarve = smoothFalloff(Math.hypot((x + 245) / 1.1, (z - 165) / 1.25), 22, 88);
        const hW = lerp(-7.2, Math.max(1.2, ridgeW) * (1 - swHarborCarve * 0.92), tW);
        land = Math.max(land, hW);
    }

    //    Meandering east shoreline X with deep central-south tidal inlet bay
    const eastShoreX = 224 + Math.sin(z * 0.0092 - 1.1) * 32 + Math.cos(z * 0.015 + 0.9) * 20 + fbm2D(x * 0.009 + 7, z * 0.009, 709, 3) * 26;
    if (x > eastShoreX - 26) {
        const tE = smoothstep(clamp((x - (eastShoreX - 26)) / 64, 0, 1));
        const inlandE = clamp((x - eastShoreX) / 220, 0, 1);
        const ridgeE = (9 + inlandE * 21) + fbm2D(x * 0.008 - 4, z * 0.008 + 9, 809, 4) * 10 + fine * 2.5;
        // Deep curved tidal cove cutting into the east shore around z ≈ +55
        const eastCoveCarve = smoothFalloff(Math.hypot((x - 270) / 1.15, (z - 55) / 1.0), 20, 82);
        const hE = lerp(-7.2, Math.max(1.2, ridgeE) * (1 - eastCoveCarve * 0.92), tE);
        land = Math.max(land, hE);
    }

    // F) North & South far-edge coastal headlands (for seamless horizon beyond the bases)
    const farNorthZ = -342 + Math.sin(x * 0.009 + 0.4) * 28 + fbm2D(x * 0.01, z * 0.01, 907, 3) * 24;
    if (z < farNorthZ + 28) {
        const tN = smoothstep(clamp((farNorthZ + 28 - z) / 68, 0, 1));
        const hN = lerp(-7.2, 11 + clamp((farNorthZ - z) / 150, 0, 1) * 18 + fine * 5, tN);
        land = Math.max(land, hN);
    }
    const farSouthZ = 345 + Math.cos(x * 0.0085 - 0.6) * 28 + fbm2D(x * 0.01 + 5, z * 0.01, 991, 3) * 24;
    if (z > farSouthZ - 28) {
        const tS = smoothstep(clamp((z - (farSouthZ - 28)) / 68, 0, 1));
        const hS = lerp(-7.2, 11 + clamp((z - farSouthZ) / 150, 0, 1) * 18 + fine * 5, tS);
        land = Math.max(land, hS);
    }

    // G) Smoothly grade the two military base operational strips (runways + adjacent facilities)
    //    so landing physics & checkpoints sit cleanly at y = 0.0 without sharp square walls!
    const dRedRwy = distToBox(x, z, 10, -255, 92, 22);
    if (dRedRwy < 34) {
        const f = smoothFalloff(dRedRwy, 6, 34);
        land = lerp(land, 0.0, f);
    }
    // Red base facilities apron pockets (west hangars & east depot, organic smooth grading)
    const dRedFacW = Math.hypot((x + 112) / 38, (z + 252) / 34);
    if (dRedFacW < 1.35) land = lerp(land, 0.25, smoothFalloff(dRedFacW, 0.65, 1.35));
    const dRedFacE = Math.hypot((x - 134) / 38, (z + 256) / 30);
    if (dRedFacE < 1.35) land = lerp(land, 0.25, smoothFalloff(dRedFacE, 0.65, 1.35));
    const dRedAaaW = Math.hypot(x + 96, z + 205);
    if (dRedAaaW < 28) land = lerp(land, 0.5, smoothFalloff(dRedAaaW, 10, 28));
    const dRedAaaE = Math.hypot(x - 116, z + 205);
    if (dRedAaaE < 28) land = lerp(land, 0.5, smoothFalloff(dRedAaaE, 10, 28));

    const dBlueRwy = distToBox(x, z, 10, 255, 92, 22);
    if (dBlueRwy < 34) {
        const f = smoothFalloff(dBlueRwy, 6, 34);
        land = lerp(land, 0.0, f);
    }
    const dBlueFacE = Math.hypot((x - 132) / 40, (z - 256) / 34);
    if (dBlueFacE < 1.35) land = lerp(land, 0.25, smoothFalloff(dBlueFacE, 0.65, 1.35));
    const dBlueFacW = Math.hypot((x + 116) / 38, (z - 254) / 30);
    if (dBlueFacW < 1.35) land = lerp(land, 0.25, smoothFalloff(dBlueFacW, 0.65, 1.35));
    const dBlueAaaW = Math.hypot(x + 96, z - 205);
    if (dBlueAaaW < 28) land = lerp(land, 0.5, smoothFalloff(dBlueAaaW, 10, 28));
    const dBlueAaaE = Math.hypot(x - 116, z - 205);
    if (dBlueAaaE < 28) land = lerp(land, 0.5, smoothFalloff(dBlueAaaE, 10, 28));

    return round2(clamp(land, -8.5, 36.5));
}

function buildTerrain() {
    const segX = TERRAIN_SEG;
    const segZ = TERRAIN_SEG;
    const cols = segX + 1;
    const rows = segZ + 1;
    const minX = GROUND.centerX - GROUND.width * 0.5;
    const minZ = GROUND.centerZ - GROUND.depth * 0.5;
    const stepX = GROUND.width / segX;
    const stepZ = GROUND.depth / segZ;
    const heights = new Array(cols * rows);
    for (let iz = 0; iz < rows; iz++) {
        const wz = minZ + iz * stepZ;
        for (let ix = 0; ix < cols; ix++) {
            const wx = minX + ix * stepX;
            heights[iz * cols + ix] = evalOrganicTerrainHeight(wx, wz);
        }
    }
    return {
        enabled: true,
        segX,
        segZ,
        heights,
        waterEnabled: true,
        waterLevel: WATER_LEVEL,
        waterColor: PALETTE.waterColor,
        palette: PALETTE.terrain
    };
}

// ----------------------------------------------------------------------------
// 2. Road-First Curved Bezier Network (Asymmetric, Natural Corridors)
// ----------------------------------------------------------------------------
function buildRoads() {
    const makeRoad = (id, name, width, bridge, deckClearance, rawPts) => {
        const pts = rawPts.map(([x, z]) => ({ x, z, hx: 0, hz: 0 }));
        MapFeatures.autoSmoothRoadHandles(pts, 0.28);
        return {
            id,
            name,
            width,
            color: PALETTE.roadAsphalt,
            stripeColor: PALETTE.roadStripe,
            bridge,
            deckClearance,
            points: pts
        };
    };

    return [
        // 1. Winding North-South Estuary Spine (connects Red Base -> east-center corridor -> Blue Base)
        makeRoad('road_ns_estuary', '南北跨海幹道', 11.5, true, 6.8, [
            [24, -228],
            [36, -162],
            [26, -94],
            [12, -26],
            [18, 42],
            [42, 114],
            [46, 174],
            [28, 228]
        ]),
        // 2. Meandering West-East Cross-Estuary Causeway & Bridges (Palisades -> Island -> East Hills)
        makeRoad('road_we_causeway', '東西跨河橋道', 11.5, true, 6.8, [
            [-328, -34],
            [-248, -22],
            [-172, -12],
            [-104, -8],
            [-38, 4],
            [28, 18],
            [98, 12],
            [168, -6],
            [244, -22],
            [334, -38]
        ]),
        // 3. Asymmetric West Waterfront Parkway (connects smoothly into NS spine at north & south junctions)
        makeRoad('road_west_parkway', '西岸濱海大道', 9.5, false, 5.5, [
            [26, -94],
            [-36, -98],
            [-96, -72],
            [-108, -14],
            [-84, 58],
            [-30, 94],
            [36, 98]
        ]),
        // 4. Asymmetric East Midtown & Dockland Curve (connects smoothly into NS spine at north & south junctions)
        makeRoad('road_east_curve', '東區河岸支線', 9.5, false, 5.5, [
            [26, -94],
            [82, -84],
            [116, -34],
            [106, 22],
            [88, 72],
            [42, 114]
        ])
    ];
}

// ----------------------------------------------------------------------------
// 3. Geometric Clearance & Footprint Engine (OBB vs Roads / Terrain / Objects)
// ----------------------------------------------------------------------------
function buildRoadClearanceSamples(roads) {
    const segs = [];
    for (const r of roads) {
        const samples = MapFeatures.sampleRoadCenterline(r, 40);
        const halfW = (Number(r.width) || 12) * 0.5 + 1.0; // include curb shoulder
        for (let i = 0; i < samples.length - 1; i++) {
            segs.push({
                roadId: r.id,
                ax: samples[i].x,
                az: samples[i].z,
                bx: samples[i + 1].x,
                bz: samples[i + 1].z,
                halfW
            });
        }
    }
    return segs;
}

function getFootprintSamplePoints(x, z, w, d, rotY) {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const c = Math.cos(rotY || 0);
    const s = Math.sin(rotY || 0);
    const toWorld = (lx, lz) => ({
        x: x + lx * c + lz * s,
        z: z - lx * s + lz * c
    });
    return [
        { x, z },
        toWorld(-hw, -hd),
        toWorld(hw, -hd),
        toWorld(hw, hd),
        toWorld(-hw, hd),
        toWorld(0, -hd),
        toWorld(0, hd),
        toWorld(-hw, 0),
        toWorld(hw, 0)
    ];
}

function minClearanceToRoads(x, z, w, d, rotY, roadSegs) {
    const pts = getFootprintSamplePoints(x, z, w, d, rotY);
    let minMargin = Infinity;
    let hitRoad = null;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        for (let j = 0; j < roadSegs.length; j++) {
            const seg = roadSegs[j];
            const dist = distToSegment(p.x, p.z, seg.ax, seg.az, seg.bx, seg.bz);
            const margin = dist - seg.halfW;
            if (margin < minMargin) {
                minMargin = margin;
                hitRoad = seg.roadId;
            }
        }
    }
    // Also check if any road vertex lies strictly inside the rotated rectangle!
    const c = Math.cos(-(rotY || 0));
    const s = Math.sin(-(rotY || 0));
    const hw = w * 0.5;
    const hd = d * 0.5;
    for (let j = 0; j < roadSegs.length; j++) {
        const seg = roadSegs[j];
        const dx = seg.ax - x;
        const dz = seg.az - z;
        const lx = dx * c + dz * s;
        const lz = -dx * s + dz * c;
        const ox = Math.max(0, Math.abs(lx) - hw);
        const oz = Math.max(0, Math.abs(lz) - hd);
        const margin = Math.hypot(ox, oz) - seg.halfW;
        if (margin < minMargin) {
            minMargin = margin;
            hitRoad = seg.roadId;
        }
    }
    return { margin: minMargin, roadId: hitRoad };
}

function footprintTerrainStats(terrain, x, z, w, d, rotY) {
    const pts = getFootprintSamplePoints(x, z, w, d, rotY);
    let minH = Infinity;
    let maxH = -Infinity;
    for (const p of pts) {
        const h = MapFeatures.sampleTerrainHeight(terrain, GROUND, p.x, p.z);
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
    }
    return { minH, maxH, slope: maxH - minH };
}

function footprintsOverlap(a, b, gap = 1.6) {
    // Fast circle reject
    const ra = Math.hypot(a.w, a.d) * 0.5;
    const rb = Math.hypot(b.w, b.d) * 0.5;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    if (dx * dx + dz * dz > (ra + rb + gap) * (ra + rb + gap)) return false;

    // Separating Axis Theorem (2D OBB with padding = gap/2 on each)
    const pad = gap * 0.5;
    const axes = [
        [Math.cos(a.rotY), -Math.sin(a.rotY)],
        [Math.sin(a.rotY),  Math.cos(a.rotY)],
        [Math.cos(b.rotY), -Math.sin(b.rotY)],
        [Math.sin(b.rotY),  Math.cos(b.rotY)]
    ];
    const ax1 = axes[0], ax2 = axes[1], bx1 = axes[2], bx2 = axes[3];
    const ahw = a.w * 0.5 + pad, ahd = a.d * 0.5 + pad;
    const bhw = b.w * 0.5 + pad, bhd = b.d * 0.5 + pad;

    for (const [ux, uz] of axes) {
        const dist = Math.abs(dx * ux + dz * uz);
        const projA = ahw * Math.abs(ax1[0] * ux + ax1[1] * uz) + ahd * Math.abs(ax2[0] * ux + ax2[1] * uz);
        const projB = bhw * Math.abs(bx1[0] * ux + bx1[1] * uz) + bhd * Math.abs(bx2[0] * ux + bx2[1] * uz);
        if (dist > projA + projB) return false;
    }
    return true;
}

// ----------------------------------------------------------------------------
// 4. Runways, Ground Targets & Asymmetric Airbases
// ----------------------------------------------------------------------------
function buildRunways() {
    return [
        {
            id: 'runway_red',
            faction: 'red',
            name: '紅方基地跑道',
            x: 10,
            y: 0.35,
            z: -255,
            halfW: 86,
            halfD: 18,
            headingYaw: 0,
            checkpoints: [
                { id: 'flag_red_w', name: '紅方西端旗幟', x: -64, y: 0, z: -255, radius: 11, hp: 100, kind: 'flag', faction: 'red' },
                { id: 'flag_red_c', name: '紅方中段旗幟', x: 10,  y: 0, z: -255, radius: 11, hp: 100, kind: 'flag', faction: 'red' },
                { id: 'flag_red_e', name: '紅方東端旗幟', x: 84,  y: 0, z: -255, radius: 11, hp: 100, kind: 'flag', faction: 'red' }
            ]
        },
        {
            id: 'runway_blue',
            faction: 'blue',
            name: '藍方基地跑道',
            x: 10,
            y: 0.35,
            z: 255,
            halfW: 86,
            halfD: 18,
            headingYaw: Math.PI,
            checkpoints: [
                { id: 'flag_blue_w', name: '藍方西端旗幟', x: -64, y: 0, z: 255, radius: 11, hp: 100, kind: 'flag', faction: 'blue' },
                { id: 'flag_blue_c', name: '藍方中段旗幟', x: 10,  y: 0, z: 255, radius: 11, hp: 100, kind: 'flag', faction: 'blue' },
                { id: 'flag_blue_e', name: '藍方東端旗幟', x: 84,  y: 0, z: 255, radius: 11, hp: 100, kind: 'flag', faction: 'blue' }
            ]
        }
    ];
}

function buildGroundTargets() {
    return [
        { id: 'gt_red_radar',  name: '紅方雷達站',       x: -116, y: 0, z: -222, radius: 9,  hp: 120, kind: 'radar', faction: 'red' },
        { id: 'gt_red_depot',  name: '紅方彈藥庫',       x: 132,  y: 0, z: -256, radius: 10, hp: 140, kind: 'depot', faction: 'red' },
        { id: 'gt_blue_radar', name: '藍方雷達站',       x: 128,  y: 0, z: 218,  radius: 9,  hp: 120, kind: 'radar', faction: 'blue' },
        { id: 'gt_blue_depot', name: '藍方彈藥庫',       x: -116, y: 0, z: 254,  radius: 10, hp: 140, kind: 'depot', faction: 'blue' },
        { id: 'gt_red_aaa',    name: '紅方西側防空陣地', x: -96,  y: 0, z: -205, radius: 8,  hp: 100, kind: 'aaa',   faction: 'red' },
        { id: 'gt_red_aaa_e',  name: '紅方東側防空陣地', x: 116,  y: 0, z: -205, radius: 8,  hp: 100, kind: 'aaa',   faction: 'red' },
        { id: 'gt_blue_aaa',   name: '藍方西側防空陣地', x: -96,  y: 0, z: 205,  radius: 8,  hp: 100, kind: 'aaa',   faction: 'blue' },
        { id: 'gt_blue_aaa_e', name: '藍方東側防空陣地', x: 116,  y: 0, z: 205,  radius: 8,  hp: 100, kind: 'aaa',   faction: 'blue' }
    ];
}

function buildBaseObjects(terrain) {
    const objs = [];
    const groundY = (x, z) => round2(MapFeatures.sampleTerrainHeight(terrain, GROUND, x, z));
    const add = (o) => objs.push(Object.assign({ kind: 'box', rotY: 0, collision: true }, o));

    // ---- RED BASE (North Peninsula — organic, NO giant apron slab / NO seawall) ----
    add({ id: 'base_red_runway',      x: 10,   y: 0,    z: -255, w: 168, d: 28, h: 0.35, color: PALETTE.runwayAsphalt, collision: false });
    add({ id: 'base_red_rwy_line',    x: 10,   y: 0.36, z: -255, w: 148, d: 1.1, h: 0.06, color: PALETTE.runwayMark,   collision: false });
    add({ id: 'base_red_rwy_mark_w',  x: -64,  y: 0.36, z: -255, w: 10,  d: 18,  h: 0.06, color: PALETTE.runwayMark,   collision: false });
    add({ id: 'base_red_rwy_mark_e',  x: 84,   y: 0.36, z: -255, w: 10,  d: 18,  h: 0.06, color: PALETTE.runwayMark,   collision: false });

    // Angled twin hangars on NW side of Red runway
    for (const [idx, hx, hz, rot] of [[1, -110, -271, 0.14], [2, -116, -242, -0.08]]) {
        const y0 = Math.min(groundY(hx, hz), 0.25) - 0.3;
        add({ id: `base_red_hangar_${idx}`,      x: hx, y: y0,       z: hz, w: 32, d: 16, h: 8.2, rotY: rot, color: PALETTE.baseConcrete });
        add({ id: `base_red_hangar_roof_${idx}`, x: hx, y: y0 + 8.2, z: hz, w: 29, d: 12, h: 2.0, rotY: rot, color: PALETTE.baseRoof, isCap: true });
        add({ id: `base_red_hangar_trim_${idx}`, x: hx, y: y0 + 10.2,z: hz, w: 28, d: 1.8, h: 0.45,rotY: rot, color: PALETTE.redAccent, collision: false, isCap: true });
    }
    // Red Octagonal ATC Tower on north-east shoulder
    const redAtcY = groundY(66, -220) - 0.4;
    add({ id: 'base_red_atc_shaft', x: 66, y: redAtcY,        z: -220, w: 6.8, d: 6.8, h: 17.5, shape: 'oct', color: PALETTE.baseConcrete });
    add({ id: 'base_red_atc_cab',   x: 66, y: redAtcY + 17.5, z: -220, w: 9.2, d: 9.2, h: 2.6,  shape: 'oct', color: PALETTE.redAccent, isCap: true });
    // Red Munitions Depot + Cylindrical Fuel Farm on East side (matches gt_red_depot at 132, -256)
    const redDepY = groundY(132, -256) - 0.4;
    add({ id: 'base_red_depot_main', x: 132, y: redDepY,       z: -256, w: 34, d: 19, h: 6.8, rotY: -0.10, color: PALETTE.baseBunker });
    add({ id: 'base_red_depot_trim', x: 132, y: redDepY + 6.8, z: -256, w: 30, d: 2.0, h: 0.55, rotY: -0.10, color: PALETTE.redAccent, collision: false, isCap: true });
    add({ id: 'base_red_tank_1',     x: 118, y: groundY(118, -280) - 0.4, z: -280, w: 9.2, d: 9.2, h: 7.4, shape: 'cylinder', color: PALETTE.baseTank });
    add({ id: 'base_red_tank_2',     x: 131, y: groundY(131, -284) - 0.4, z: -284, w: 8.4, d: 8.4, h: 6.8, shape: 'cylinder', color: PALETTE.baseTank });
    // Red asymmetric bunkers & small watchtower
    add({ id: 'base_red_bunker_1',   x: -36, y: groundY(-36, -218) - 0.4, z: -218, w: 15, d: 9.5, h: 5.0, rotY: 0.18, color: PALETTE.baseBunker });
    add({ id: 'base_red_bunker_2',   x: -18, y: groundY(-18, -288) - 0.4, z: -288, w: 14, d: 8.5, h: 4.8, rotY: -0.12, color: PALETTE.baseBunker });
    add({ id: 'base_red_radar_pad',  x: -116, y: groundY(-116, -222) - 0.4, z: -222, w: 8.5, d: 8.5, h: 5.2, shape: 'hex', color: PALETTE.baseConcrete });
    add({ id: 'base_red_wt_nw',      x: -144, y: groundY(-144, -296) - 0.4, z: -296, w: 4.4, d: 4.4, h: 11.2, shape: 'oct', color: PALETTE.baseRoof });

    // ---- BLUE BASE (South Peninsula — distinctly asymmetric layout vs Red!) ----
    add({ id: 'base_blue_runway',      x: 10,   y: 0,    z: 255, w: 168, d: 28, h: 0.35, color: PALETTE.runwayAsphalt, collision: false });
    add({ id: 'base_blue_rwy_line',    x: 10,   y: 0.36, z: 255, w: 148, d: 1.1, h: 0.06, color: PALETTE.runwayMark,   collision: false });
    add({ id: 'base_blue_rwy_mark_w',  x: -64,  y: 0.36, z: 255, w: 10,  d: 18,  h: 0.06, color: PALETTE.runwayMark,   collision: false });
    add({ id: 'base_blue_rwy_mark_e',  x: 84,   y: 0.36, z: 255, w: 10,  d: 18,  h: 0.06, color: PALETTE.runwayMark,   collision: false });

    // Staggered hangars on SE & S-Center of Blue runway
    for (const [idx, hx, hz, rot] of [[1, 130, 248, -0.16], [2, 138, 276, 0.09]]) {
        const y0 = Math.min(groundY(hx, hz), 0.25) - 0.3;
        add({ id: `base_blue_hangar_${idx}`,      x: hx, y: y0,       z: hz, w: 32, d: 16, h: 8.2, rotY: rot, color: PALETTE.baseConcrete });
        add({ id: `base_blue_hangar_roof_${idx}`, x: hx, y: y0 + 8.2, z: hz, w: 29, d: 12, h: 2.0, rotY: rot, color: PALETTE.baseRoof, isCap: true });
        add({ id: `base_blue_hangar_trim_${idx}`, x: hx, y: y0 + 10.2,z: hz, w: 28, d: 1.8, h: 0.45,rotY: rot, color: PALETTE.blueAccent, collision: false, isCap: true });
    }
    // Blue Cylindrical + Octagonal ATC Tower on West-North edge (different x/shape from Red!)
    const blueAtcY = groundY(-44, 222) - 0.4;
    add({ id: 'base_blue_atc_shaft', x: -44, y: blueAtcY,        z: 222, w: 6.5, d: 6.5, h: 16.8, shape: 'cylinder', color: PALETTE.baseConcrete });
    add({ id: 'base_blue_atc_cab',   x: -44, y: blueAtcY + 16.8, z: 222, w: 9.0, d: 9.0, h: 2.6,  shape: 'hex',      color: PALETTE.blueAccent, isCap: true });
    // Blue Depot + Cylindrical Silos on West side (matches gt_blue_depot at -116, 254)
    const blueDepY = groundY(-116, 254) - 0.4;
    add({ id: 'base_blue_depot_main', x: -116, y: blueDepY,       z: 254, w: 32, d: 18, h: 6.6, rotY: 0.14, color: PALETTE.baseBunker });
    add({ id: 'base_blue_depot_trim', x: -116, y: blueDepY + 6.6, z: 254, w: 28, d: 2.0, h: 0.55, rotY: 0.14, color: PALETTE.blueAccent, collision: false, isCap: true });
    add({ id: 'base_blue_tank_1',     x: -102, y: groundY(-102, 282) - 0.4, z: 282, w: 9.0, d: 9.0, h: 7.2, shape: 'cylinder', color: PALETTE.baseTank });
    add({ id: 'base_blue_tank_2',     x: -116, y: groundY(-116, 286) - 0.4, z: 286, w: 7.8, d: 7.8, h: 8.6, shape: 'cylinder', color: PALETTE.baseTank });
    // Blue asymmetric bunkers & radar pad
    add({ id: 'base_blue_bunker_1',   x: 68,  y: groundY(68, 222) - 0.4,  z: 222, w: 16, d: 9.5, h: 5.0, rotY: -0.22, color: PALETTE.baseBunker });
    add({ id: 'base_blue_bunker_2',   x: -14, y: groundY(-14, 290) - 0.4, z: 290, w: 15, d: 9.0, h: 5.2, rotY: 0.10,  color: PALETTE.baseBunker });
    add({ id: 'base_blue_radar_pad',  x: 128, y: groundY(128, 218) - 0.4, z: 218, w: 8.5, d: 8.5, h: 5.4, shape: 'hex', color: PALETTE.baseConcrete });
    add({ id: 'base_blue_wt_se',      x: 166, y: groundY(166, 296) - 0.4, z: 296, w: 4.4, d: 4.4, h: 11.5, shape: 'oct', color: PALETTE.baseRoof });

    // Asymmetric small harbor piers (only 3 irregular piers at varied angles — no mirror symmetry!)
    const piers = [
        { id: 'harbor_pier_sw', x: -136, z: -56, w: 22, d: 8.5, rotY: 0.24, shedDx: 3 },
        { id: 'harbor_pier_se', x: 150,  z: 36,  w: 24, d: 9.0, rotY: -0.18, shedDx: -3 },
        { id: 'harbor_pier_ne', x: 142,  z: -62, w: 20, d: 8.0, rotY: 0.32, shedDx: -2 }
    ];
    for (const p of piers) {
        add({ id: `${p.id}_deck`, x: p.x, y: -1.4, z: p.z, w: p.w, d: p.d, h: 2.2, rotY: p.rotY, color: PALETTE.pierDeck });
        add({
            id: `${p.id}_shed`,
            x: round2(p.x + p.shedDx * Math.cos(p.rotY)),
            y: 0.8,
            z: round2(p.z - p.shedDx * Math.sin(p.rotY)),
            w: p.w * 0.46,
            d: p.d * 0.62,
            h: 3.4,
            rotY: p.rotY,
            color: PALETTE.pierShed,
            isCap: true
        });
    }

    // Small lighthouse / harbor watchtower on the SW pine islet (-188, 98)
    const islY = groundY(-188, 98) - 0.5;
    add({ id: 'islet_lighthouse_base', x: -188, y: islY,       z: 98, w: 6.2, d: 6.2, h: 10.5, shape: 'oct',      color: 0x868a8b });
    add({ id: 'islet_lighthouse_top',  x: -188, y: islY + 10.5,z: 98, w: 4.6, d: 4.6, h: 3.4,  shape: 'cylinder', color: 0x677077, isCap: true });

    return objs;
}

// ----------------------------------------------------------------------------
// 5. Asymmetric Hero GLB Districts + Dense Prism Cottage Infill
// ----------------------------------------------------------------------------
function isNearRunwayOrTarget(x, z, padRadius, runways, groundTargets) {
    for (const rwy of runways) {
        const d = distToBox(x, z, rwy.x, rwy.z, rwy.halfW + 24 + padRadius, rwy.halfD + 18 + padRadius);
        if (d <= 0) return true;
    }
    for (const gt of groundTargets) {
        if (Math.hypot(x - gt.x, z - gt.z) < (gt.radius || 9) + 12 + padRadius) return true;
    }
    return false;
}

function buildUrbanBuildingsAndInfill(terrain, roadSegs, baseObjs, runways, groundTargets) {
    const rnd = mulberry32(20261213);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];

    // Maintain footprint registry of all solid objects for zero-overlap enforcement
    const placedFootprints = [];
    for (const o of baseObjs) {
        if (o.collision === false || o.isCap) continue;
        placedFootprints.push({ id: o.id, x: o.x, z: o.z, w: o.w, d: o.d, rotY: o.rotY || 0, kind: 'base' });
    }

    const glbObjects = [];
    const infillObjects = [];

    function tryPlaceGlb(idPrefix, bldgId, x, z, rotY, opts = {}) {
        const meta = BLDG_BY_ID.get(bldgId);
        if (!meta) return false;
        const scale = opts.scale || 1;
        const w = meta.width * scale;
        const d = meta.depth * scale;
        const h = meta.height * scale;

        if (isNearRunwayOrTarget(x, z, Math.max(w, d) * 0.5, runways, groundTargets)) return false;

        const stats = footprintTerrainStats(terrain, x, z, w, d, rotY);
        if (stats.minH < (opts.minTerrainH != null ? opts.minTerrainH : 0.35)) return false;
        if (stats.slope > (opts.maxSlope != null ? opts.maxSlope : 4.2)) return false;

        const roadClr = minClearanceToRoads(x, z, w, d, rotY, roadSegs);
        if (roadClr.margin < (opts.roadMargin != null ? opts.roadMargin : 3.2)) return false;

        const cand = { id: `${idPrefix}_${glbObjects.length + 1}`, x: round2(x), z: round2(z), w, d, rotY: round2(rotY) };
        const gap = opts.gap != null ? opts.gap : 3.2;
        for (const fp of placedFootprints) {
            if (footprintsOverlap(cand, fp, gap)) return false;
        }

        // Sink base slightly below lowest corner so slopes never expose an open bottom edge
        const anchorY = round2(stats.minH - 0.45);
        glbObjects.push({
            id: cand.id,
            kind: 'glb',
            src: meta.path,
            x: cand.x,
            y: anchorY,
            z: cand.z,
            rotY: cand.rotY,
            scaleX: scale,
            scaleY: scale,
            scaleZ: scale,
            color: pick(PALETTE.glbTints),
            collision: true,
            _metaW: w,
            _metaD: d,
            _metaH: h
        });
        placedFootprints.push({ id: cand.id, x: cand.x, z: cand.z, w, d, rotY: cand.rotY, kind: 'glb' });
        return true;
    }

    // ---- DISTRICT A: Financial Spire Core (Southwest / West-Center — TALLEST ASYMMETRIC CLUSTER) ----
    // Curated iconic anchors (non-symmetric positions, jittered angles)
    const spireAnchors = [
        ['bldg_tower_01', -64, -52, 0.08],
        ['bldg_tower_02', -44, -68, -0.14],
        ['bldg_tower_03', -78, -28, 0.22],
        ['bldg_tower_04', -32, -40, 0.05],
        ['bldg_tower_05', -56, -86, -0.09],
        ['bldg_tower_06', -84, -64, 0.16],
        ['bldg_tower_07', -26, -74, 0.12],
        ['bldg_tower_02', -62, -22, -0.18],
        ['bldg_tower_08', -96, -42, 0.28],
        ['bldg_tower_05', -18, -56, -0.06],
        ['bldg_tower_09', -48, -102, 0.11],
        ['bldg_tower_10', -74, -84, -0.22],
        ['bldg_tower_07', -16, -24, 0.04],
        ['bldg_tower_11', -38, -22, -0.12]
    ];
    for (const [bid, bx, bz, rot] of spireAnchors) {
        tryPlaceGlb('fin_spire', bid, bx, bz, rot, { gap: 4.5, roadMargin: 3.6 });
    }

    // ---- DISTRICT B: Midtown Mixed Commercial Ridge (East / Northeast — DIFFERENT SKYLINE, NO MIRROR) ----
    const midtownAnchors = [
        ['bldg_tower_04', 56, -48, -0.12],
        ['bldg_tower_06', 74, -22, 0.08],
        ['bldg_tower_03', 44, -20, -0.05],
        ['bldg_rowblock_01', 128, -20, 0.14],
        ['bldg_bs_06_flatfacadecomplex_', 64, -76, 0.24],
        ['bldg_bs_07_flatfacadecomplex_', 92, -62, -0.30],
        ['bldg_tower_08', 84, -42, 0.15],
        ['bldg_tower_10', 48, -68, -0.18],
        ['bldg_bs_08_flatfacade_1', 66, 2, -0.08],
        ['bldg_bs_12_flatfacade_2', 132, 16, 0.18],
        ['bldg_tower_12', 42, -88, 0.05],
        ['bldg_tower_14', 126, -54, -0.25],
        ['bldg_bs_21_flatfacade_9', 54, -4, 0.06],
        ['bldg_tower_09', 84, -8, -0.14]
    ];
    for (const [bid, bx, bz, rot] of midtownAnchors) {
        tryPlaceGlb('midtown', bid, bx, bz, rot, { gap: 4.0, roadMargin: 3.5 });
    }

    // ---- DISTRICT C: Old Harbor Brownstone Quarter (South / Southeast — Lower, wider brick blocks) ----
    const southQuarterPool = [
        'bldg_bs_01_classiccomplex_1', 'bldg_bs_02_classiccomplex_2', 'bldg_bs_03_classic_1',
        'bldg_bs_04_commercial_1', 'bldg_bs_05_commercial_1_c', 'bldg_bs_09_flatfacade_12',
        'bldg_bs_10_flatfacade_12_b', 'bldg_bs_13_flatfacade_3', 'bldg_bs_15_flatfacade_5',
        'bldg_bs_16_flatfacade_6', 'bldg_bs_17_flatfacade_6_b', 'bldg_bs_18_flatfacade_7',
        'bldg_bs_19_flatfacade_7_b', 'bldg_bs_22_flatfacade_9_b', 'bldg_bs_24_harlem_1',
        'bldg_bs_25_harlem_1_b', 'bldg_bs_26_lowrise_1', 'bldg_bs_27_lowrise_1_b',
        'bldg_bs_28_lowrise_1_c', 'bldg_block_01', 'bldg_tower_13', 'bldg_tower_15',
        'bldg_tower_16', 'bldg_tower_17', 'bldg_tower_18', 'bldg_tower_19', 'bldg_tower_20'
    ];
    const southSeeds = [
        ['bldg_bs_01_classiccomplex_1', 64, 46, 0.14],
        ['bldg_bs_02_classiccomplex_2', 44, 62, -0.11],
        ['bldg_bs_25_harlem_1_b', 118, 52, 0.22],
        ['bldg_bs_26_lowrise_1', 84, 88, -0.18],
        ['bldg_bs_27_lowrise_1_b', 112, 82, 0.08],
        ['bldg_bs_04_commercial_1', 40, 34, 0.05],
        ['bldg_bs_16_flatfacade_6', -14, 34, -0.15],
        ['bldg_bs_13_flatfacade_3', -4, 66, 0.12],
        ['bldg_bs_22_flatfacade_9_b', -14, 102, -0.06],
        ['bldg_bs_05_commercial_1_c', 56, 114, 0.20],
        ['bldg_block_01', 74, 34, 0.35],
        ['bldg_tower_13', 2, 46, -0.09],
        ['bldg_tower_15', 124, 30, 0.16],
        ['bldg_tower_16', -92, 18, -0.24],
        ['bldg_bs_18_flatfacade_7', -118, -14, 0.19],
        ['bldg_bs_03_classic_1', -72, 14, -0.10]
    ];
    for (const [bid, bx, bz, rot] of southSeeds) {
        tryPlaceGlb('harbor_bs', bid, bx, bz, rot, { gap: 3.6, roadMargin: 3.5 });
    }

    // Organic scatter of additional medium/low GLB buildings across central island (leaving NW knoll wooded)
    let addedExtra = 0;
    for (let attempt = 0; attempt < 420 && addedExtra < 22; attempt++) {
        const x = lerp(-132, 146, rnd());
        const z = lerp(-112, 118, rnd());
        // Keep the NW wooded park knoll (-42, +42) mostly green & open
        if (Math.hypot(x + 44, z - 46) < 42) continue;
        // Favor brownstones & smaller towers so skyline stays focused around SW/Midtown
        const bid = pick(southQuarterPool);
        const rot = (Math.floor(rnd() * 4) * Math.PI * 0.5) + (rnd() - 0.5) * 0.38;
        if (tryPlaceGlb('urban_fill', bid, x, z, rot, { gap: 4.5, roadMargin: 3.6 })) {
            addedExtra++;
        }
    }

    // ---- DISTRICT D: Outer Riverbank Asymmetric Villages (West Palisades & East Hills) ----
    const outerPool = [
        'bldg_bs_26_lowrise_1', 'bldg_bs_27_lowrise_1_b', 'bldg_bs_28_lowrise_1_c',
        'bldg_bs_01_classiccomplex_1', 'bldg_bs_03_classic_1', 'bldg_bs_04_commercial_1',
        'bldg_block_01', 'bldg_tower_15', 'bldg_tower_16', 'bldg_tower_17', 'bldg_tower_19', 'bldg_tower_20'
    ];
    // West Palisades bluff cluster (around x -290..-225, z -125..+45)
    let westCount = 0;
    for (let attempt = 0; attempt < 220 && westCount < 9; attempt++) {
        const x = lerp(-305, -222, rnd());
        const z = lerp(-135, 55, rnd());
        const rot = (rnd() - 0.5) * Math.PI;
        if (tryPlaceGlb('west_bluff', pick(outerPool), x, z, rot, { gap: 6.5, roadMargin: 4.2, minTerrainH: 1.5, maxSlope: 4.8 })) {
            westCount++;
        }
    }
    // East Coastal Hillside cluster (around x +235..+315, z -140..+20 — asymmetric Z range vs West!)
    let eastCount = 0;
    for (let attempt = 0; attempt < 220 && eastCount < 9; attempt++) {
        const x = lerp(235, 320, rnd());
        const z = lerp(-145, 25, rnd());
        const rot = (rnd() - 0.5) * Math.PI;
        if (tryPlaceGlb('east_hill', pick(outerPool), x, z, rot, { gap: 6.5, roadMargin: 4.2, minTerrainH: 1.5, maxSlope: 4.8 })) {
            eastCount++;
        }
    }

    // ---- PRISM INFILL COTTAGES ("大型建築物之間的空間加入各種柱體當成小屋") ----
    // Pass 1: Specifically nestle small prism cottages/pavilions/silos in the courtyards and
    //         alleys directly adjacent to / between the large GLB buildings!
    const glbCenters = glbObjects.map((g) => ({
        x: g.x,
        z: g.z,
        rad: Math.hypot(g._metaW, g._metaD) * 0.5
    }));

    function tryPlaceInfill(x, z, opts = {}) {
        const roll = rnd();
        let shape = 'box';
        if (roll < 0.44) shape = 'box';
        else if (roll < 0.62) shape = 'taper';
        else if (roll < 0.78) shape = 'oct';
        else if (roll < 0.90) shape = 'hex';
        else shape = 'cylinder';

        const isRound = shape === 'cylinder' || shape === 'hex' || shape === 'oct';
        const baseW = isRound ? lerp(3.6, 7.2, rnd()) : lerp(3.8, 8.6, rnd());
        const baseD = isRound ? baseW * lerp(0.92, 1.08, rnd()) : lerp(3.4, 7.8, rnd());
        const baseH = shape === 'cylinder'
            ? lerp(4.5, 12.2, rnd())
            : (shape === 'taper' ? lerp(3.6, 7.6, rnd()) : lerp(3.4, 10.6, rnd()));
        const rotY = round2((rnd() - 0.5) * Math.PI);

        if (isNearRunwayOrTarget(x, z, Math.max(baseW, baseD) * 0.5, runways, groundTargets)) return false;

        const stats = footprintTerrainStats(terrain, x, z, baseW, baseD, rotY);
        if (stats.minH < 0.42 || stats.slope > 3.8) return false;

        const roadClr = minClearanceToRoads(x, z, baseW, baseD, rotY, roadSegs);
        if (roadClr.margin < 2.8) return false;

        const cand = {
            id: `cottage_${shape}_${infillObjects.length + 1}`,
            x: round2(x),
            z: round2(z),
            w: round2(baseW),
            d: round2(baseD),
            rotY
        };
        const gap = opts.gap != null ? opts.gap : 1.9;
        for (const fp of placedFootprints) {
            if (footprintsOverlap(cand, fp, gap)) return false;
        }

        const sink = 0.45;
        const y0 = round2(stats.minH - sink);
        const hAdj = round2(baseH + (stats.maxH - stats.minH) * 0.45 + sink);
        const bodyColor = pick(PALETTE.infillColors);

        const body = {
            id: cand.id,
            kind: 'box',
            x: cand.x,
            y: y0,
            z: cand.z,
            w: cand.w,
            d: cand.d,
            h: hAdj,
            rotY: cand.rotY,
            color: bodyColor,
            collision: true
        };
        if (shape !== 'box') body.shape = shape;
        infillObjects.push(body);
        placedFootprints.push({ id: cand.id, x: cand.x, z: cand.z, w: cand.w, d: cand.d, rotY: cand.rotY, kind: 'infill' });

        // 42% of rectangular/octagonal cottages get a smaller stepped rooftop prism / pitched roof cap!
        if ((shape === 'box' || shape === 'oct') && rnd() < 0.42) {
            const capShape = shape === 'oct' ? 'oct' : (rnd() < 0.55 ? 'taper' : 'box');
            const capW = round2(cand.w * lerp(0.55, 0.78, rnd()));
            const capD = round2(cand.d * lerp(0.55, 0.78, rnd()));
            const capH = round2(lerp(1.6, 3.2, rnd()));
            const capObj = {
                id: `${cand.id}_cap`,
                kind: 'box',
                x: cand.x,
                y: round2(y0 + hAdj),
                z: cand.z,
                w: capW,
                d: capD,
                h: capH,
                rotY: cand.rotY,
                color: pick(PALETTE.infillColors),
                collision: true,
                isCap: true
            };
            if (capShape !== 'box') capObj.shape = capShape;
            infillObjects.push(capObj);
        }
        return true;
    }

    // Pass 1: Pack small prism houses into the spaces right between large GLB buildings
    let courtyardPlaced = 0;
    for (let attempt = 0; attempt < 2400 && courtyardPlaced < 125; attempt++) {
        const g = pick(glbCenters);
        const angle = rnd() * Math.PI * 2;
        const dist = g.rad + lerp(4.5, 22.0, rnd());
        const x = g.x + Math.cos(angle) * dist;
        const z = g.z + Math.sin(angle) * dist;
        // Keep the wooded knoll top natural (only allow a couple pavilions near its rim)
        if (Math.hypot(x + 44, z - 46) < 26) continue;
        if (tryPlaceInfill(x, z, { gap: 1.9 })) {
            courtyardPlaced++;
        }
    }

    // Pass 2: Sprinkle additional small hillside/waterfront cottages & pavilions on the island fringe & outer bluffs
    let fringePlaced = 0;
    for (let attempt = 0; attempt < 900 && fringePlaced < 36; attempt++) {
        const zone = rnd();
        let x, z;
        if (zone < 0.45) {
            // Island edges + park edge pavilions
            x = lerp(-136, 148, rnd());
            z = lerp(-114, 118, rnd());
            if (Math.hypot(x + 44, z - 46) < 20) continue;
        } else if (zone < 0.72) {
            // West Palisades village cottages
            x = lerp(-315, -220, rnd());
            z = lerp(-155, 85, rnd());
        } else {
            // East Hills village cottages
            x = lerp(232, 330, rnd());
            z = lerp(-165, 55, rnd());
        }
        if (tryPlaceInfill(x, z, { gap: 2.6 })) {
            fringePlaced++;
        }
    }

    return { glbObjects, infillObjects, placedFootprints };
}

// ----------------------------------------------------------------------------
// 6. Cohesive Coastal Trees (Wooded Knoll, Shorelines, Islets, Outer Hills)
// ----------------------------------------------------------------------------
function buildTrees(terrain, roads, allSolidObjects, runways, groundTargets) {
    const rnd = mulberry32(88776655);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
    const roadSegs = buildRoadClearanceSamples(roads);

    const avoidDisks = [];
    for (const o of allSolidObjects) {
        if (o.collision === false || o.isCap) continue;
        const w = o.kind === 'glb' ? (o._metaW || 14) : (o.w || 6);
        const d = o.kind === 'glb' ? (o._metaD || 14) : (o.d || 6);
        avoidDisks.push({ x: o.x, z: o.z, r: Math.hypot(w, d) * 0.5 + 2.2 });
    }

    const trees = [];

    function scatterZone(cx, cz, rx, rz, targetCount, styleWeights, scaleRange, minSpacing) {
        let added = 0;
        const maxAttempts = targetCount * 14;
        for (let a = 0; a < maxAttempts && added < targetCount; a++) {
            const ang = rnd() * Math.PI * 2;
            const rad = Math.sqrt(rnd());
            const x = cx + Math.cos(ang) * rad * rx;
            const z = cz + Math.sin(ang) * rad * rz;
            if (Math.abs(x - GROUND.centerX) > 455 || Math.abs(z - GROUND.centerZ) > 455) continue;

            const h = MapFeatures.sampleTerrainHeight(terrain, GROUND, x, z);
            if (h < WATER_LEVEL + 1.0) continue;

            if (isNearRunwayOrTarget(x, z, 2.5, runways, groundTargets)) continue;

            // Keep off roads
            let blocked = false;
            for (let i = 0; i < roadSegs.length; i++) {
                const seg = roadSegs[i];
                if (distToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz) < seg.halfW + 2.2) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            // Keep off buildings
            for (let i = 0; i < avoidDisks.length; i++) {
                const d = avoidDisks[i];
                if (Math.hypot(x - d.x, z - d.z) < d.r) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            // Minimum spacing between trees
            for (let i = 0; i < trees.length; i++) {
                if (Math.hypot(x - trees[i].x, z - trees[i].z) < minSpacing) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            const rStyle = rnd();
            const style = rStyle < styleWeights[0] ? 'pine' : (rStyle < styleWeights[0] + styleWeights[1] ? 'broadleaf' : 'autumn');
            trees.push({
                x: round2(x),
                z: round2(z),
                scale: round2(lerp(scaleRange[0], scaleRange[1], rnd())),
                rotY: round2(rnd() * Math.PI * 2),
                style,
                color: pick(PALETTE.treeColors[style])
            });
            added++;
        }
    }

    // 1. NW Wooded Knoll & Waterfront Park (organic park replaces square lawn!)
    scatterZone(-44, 46, 54, 44, 95, [0.46, 0.44, 0.10], [0.90, 1.65], 4.2);
    // 2. Central Island scattered street/courtyard/shoreline groves
    scatterZone(12, 0, 152, 128, 70, [0.45, 0.45, 0.10], [0.75, 1.35], 5.5);
    // 3. Harbor Islets
    scatterZone(-188, 98, 22, 18, 16, [0.80, 0.20, 0.00], [0.85, 1.45], 3.8);
    scatterZone(204, -72, 20, 16, 12, [0.65, 0.35, 0.00], [0.80, 1.35], 4.0);
    // 4. West Palisades coastal forest
    scatterZone(-310, -45, 110, 260, 110, [0.68, 0.25, 0.07], [1.05, 1.95], 7.5);
    // 5. East Coastal bluffs & hills
    scatterZone(325, 15, 110, 270, 105, [0.64, 0.28, 0.08], [1.05, 1.95], 7.5);
    // 6. Red & Blue base peninsula outer wooded hills (well outside runways)
    scatterZone(-90, -345, 180, 85, 50, [0.70, 0.25, 0.05], [1.00, 1.85], 8.5);
    scatterZone(110, 345, 180, 85, 50, [0.70, 0.25, 0.05], [1.00, 1.85], 8.5);

    return trees;
}

// ----------------------------------------------------------------------------
// 7. Strict Integrity Audit & AI Spatial Map Baking
// ----------------------------------------------------------------------------
function verifyNoRoadBuildingCollisions(objects, roadSegs) {
    const violations = [];
    for (const o of objects) {
        if (o.collision === false || o.isCap) continue;
        const w = o.kind === 'glb' ? o._metaW : o.w;
        const d = o.kind === 'glb' ? o._metaD : o.d;
        const clr = minClearanceToRoads(o.x, o.z, w, d, o.rotY || 0, roadSegs);
        if (clr.margin < 0.5) {
            violations.push({ id: o.id, kind: o.kind, x: o.x, z: o.z, margin: round2(clr.margin), roadId: clr.roadId });
        }
    }
    return violations;
}

function bakeNycAiMap(doc, rawObjects) {
    const roofs = [];
    // 1. Terrain elevation roof boxes
    const terrainBoxes = MapFeatures.collectTerrainRoofBoxes(doc.terrain, doc.ground);
    for (const b of terrainBoxes) roofs.push(b);

    // 2. All solid box/prism AND GLB building bounding boxes
    for (const o of rawObjects) {
        if (o.collision === false) continue;
        const w = o.kind === 'glb' ? o._metaW : o.w;
        const d = o.kind === 'glb' ? o._metaD : o.d;
        const h = o.kind === 'glb' ? o._metaH : o.h;
        const rot = o.rotY || 0;
        const c = Math.abs(Math.cos(rot));
        const s = Math.abs(Math.sin(rot));
        const extX = (w * c + d * s) * 0.5;
        const extZ = (w * s + d * c) * 0.5;
        roofs.push({
            minX: o.x - extX,
            maxX: o.x + extX,
            minZ: o.z - extZ,
            maxZ: o.z + extZ,
            roofY: Math.max(0, (o.y || 0) + h)
        });
    }

    return AiMap.bakeFromRoofBoxes(roofs, {
        cellSize: 10,
        originX: doc.ground.centerX - doc.ground.width * 0.5,
        originZ: doc.ground.centerZ - doc.ground.depth * 0.5,
        width: doc.ground.width,
        depth: doc.ground.depth,
        mapId: 'nyc_theater',
        source: 'nyc-v3-organic-terrain-glb-bake'
    });
}

// ----------------------------------------------------------------------------
// Main Build
// ----------------------------------------------------------------------------
function main() {
    const terrain = buildTerrain();
    const roads = buildRoads();
    const roadSegs = buildRoadClearanceSamples(roads);
    const runways = buildRunways();
    const groundTargets = buildGroundTargets();
    const baseObjs = buildBaseObjects(terrain);
    const { glbObjects, infillObjects } = buildUrbanBuildingsAndInfill(terrain, roadSegs, baseObjs, runways, groundTargets);

    const rawObjects = [...baseObjs, ...glbObjects, ...infillObjects];
    const trees = buildTrees(terrain, roads, rawObjects, runways, groundTargets);

    // Audit: strictly ZERO road-building intersections!
    const roadViolations = verifyNoRoadBuildingCollisions(rawObjects, roadSegs);
    if (roadViolations.length > 0) {
        console.error('Road-building clearance violations:', roadViolations.slice(0, 10));
        assert.strictEqual(roadViolations.length, 0, `${roadViolations.length} objects intersect roads!`);
    }

    // Strip internal helper properties before serialization
    const cleanObjects = rawObjects.map((o) => {
        const copy = Object.assign({}, o);
        delete copy._metaW;
        delete copy._metaD;
        delete copy._metaH;
        delete copy.isCap;
        return copy;
    });

    const doc = {
        version: 1,
        name: 'nyc_theater',
        ground: GROUND,
        envelope: {
            diameter: 1000,
            softMargin: 150,
            warnMargin: 100,
            centerX: GROUND.centerX,
            centerZ: GROUND.centerZ,
            altitude: {
                bandMin: 35,
                bandMax: 92,
                bandHardMax: 110,
                mandatoryClimbAlt: 36
            },
            score: {
                radialWeight: 1,
                altitudeWeight: 1,
                highAltFox1Scale: 0.35
            }
        },
        lighting: PALETTE.lighting,
        sky: PALETTE.sky,
        terrain,
        roads,
        trees,
        runways,
        groundTargets,
        objects: cleanObjects
    };

    const baked = bakeNycAiMap(doc, rawObjects);

    const mapOutPath = path.join(ROOT, 'assets', 'maps', 'nyc_theater.json');
    const aiOutPath = path.join(ROOT, 'assets', 'maps', 'nyc_theater.ai-map.json');
    fs.writeFileSync(mapOutPath, JSON.stringify(doc, null, 2));
    fs.writeFileSync(aiOutPath, JSON.stringify(AiMap.toJSON(baked)));

    const shapeCounts = {};
    for (const o of infillObjects) {
        const sh = o.shape || 'box';
        shapeCounts[sh] = (shapeCounts[sh] || 0) + 1;
    }
    console.log('Generated nyc_theater.json & nyc_theater.ai-map.json:');
    console.log(`  terrain: ${terrain.segX}x${terrain.segZ} (minH=${Math.min(...terrain.heights)}, maxH=${Math.max(...terrain.heights)})`);
    console.log(`  roads: ${roads.length} | road-building violations: ${roadViolations.length}`);
    console.log(`  GLB buildings: ${glbObjects.length} | base structs: ${baseObjs.length} | prism infill: ${infillObjects.length}`, shapeCounts);
    console.log(`  trees: ${trees.length} | runways: ${runways.length} | groundTargets: ${groundTargets.length}`);
    console.log(`  baked AI map: ${baked.cols}x${baked.rows} (${baked.source})`);
}

main();
