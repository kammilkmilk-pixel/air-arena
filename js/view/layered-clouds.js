// ============================================================================
// layered-clouds.js — B2 Soft Layered Cumulus Clouds + Sun-Dir Fake Lighting +
// Cool-Blue Recesses & Soft Volumetric-Style Fake Shadows (Three.js r128)
//
// Gated behind URL query flags (`?v=cloud1` or `?clouds=1`, override off via
// `?clouds=0`) so default Active Theater visual & split-screen behavior is 100%
// untouched unless explicitly enabled.
// ============================================================================
(function initAirArenaLayeredClouds(root, factory) {
    const api = factory(root);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaLayeredClouds = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
    'use strict';

    const NOISE_SIZE = 256;
    const CLOUD_FAR_PLANE = 2800;
    const DEFAULT_FAR_PLANE = 1000;

    // Scene linear distance fog applied to terrain & city geometry when clouds are active
    // (Cloud ShaderMaterials use fog:false and apply their own long-range aerial perspective).
    const CLOUD_SCENE_FOG = Object.freeze({
        colorHex: 0xbcd9f2,
        near: 160,
        far: 760
    });

    const QUALITY_PRESETS = Object.freeze({
        low: {
            id: 'low',
            canopySlices: 2,
            seaSlices: 3,
            towerBanks: 12,
            lobesPerBank: 14,
            seaClusters: 14,
            lobesPerSeaCluster: 8,
            overheadIslands: 10,
            lobesPerIsland: 8,
            sunShafts: 0,
            groundShadow: true,
            worldMaterialShadow: true
        },
        med: {
            id: 'med',
            canopySlices: 4,
            seaSlices: 4,
            towerBanks: 18,
            lobesPerBank: 18,
            seaClusters: 24,
            lobesPerSeaCluster: 10,
            overheadIslands: 16,
            lobesPerIsland: 10,
            sunShafts: 9,
            groundShadow: true,
            worldMaterialShadow: true
        },
        high: {
            id: 'high',
            canopySlices: 6,
            seaSlices: 6,
            towerBanks: 22,
            lobesPerBank: 22,
            seaClusters: 30,
            lobesPerSeaCluster: 12,
            overheadIslands: 20,
            lobesPerIsland: 12,
            sunShafts: 12,
            groundShadow: true,
            worldMaterialShadow: true
        }
    });

    function parseQueryConfig(searchStr) {
        let raw = '';
        if (typeof searchStr === 'string') {
            raw = searchStr;
        } else if (root && root.location && typeof root.location.search === 'string') {
            raw = root.location.search;
        }
        const q = new URLSearchParams(raw || '');
        const cloudsParam = (q.get('clouds') || '').trim().toLowerCase();
        const vParam = (q.get('v') || '').trim().toLowerCase();
        const qualityParam = (q.get('cloudQuality') || '').trim().toLowerCase();
        const splitParam = (q.get('cloudSplit') || '').trim().toLowerCase();
        const deckParam = (q.get('cloudDeck') || '').trim().toLowerCase();

        let enabled = false;
        if (cloudsParam) {
            enabled = !(cloudsParam === '0' || cloudsParam === 'false' || cloudsParam === 'off' || cloudsParam === 'none');
        } else if (vParam.indexOf('cloud') === 0 || vParam.indexOf('-cloud') >= 0) {
            enabled = true;
        }

        let quality = 'med';
        if (qualityParam === 'low' || cloudsParam === 'low' || cloudsParam === 'b1') quality = 'low';
        else if (qualityParam === 'high' || cloudsParam === 'high') quality = 'high';

        let splitPolicy = 'off';
        if (splitParam === 'degrade' || splitParam === 'lod' || splitParam === 'half') {
            splitPolicy = 'degrade';
        } else if (splitParam === 'full' || splitParam === 'on' || splitParam === '1' || splitParam === 'true') {
            splitPolicy = 'full';
        }

        let deckMode = 'combat';
        if (deckParam === 'aerial' || deckParam === 'low' || deckParam === 'high') {
            deckMode = deckParam;
        }

        const windNum = q.has('cloudWind') && q.get('cloudWind') !== '' ? Number(q.get('cloudWind')) : NaN;
        return {
            enabled,
            quality,
            splitPolicy,
            deckMode,
            windSpeed: Number.isFinite(windNum) ? windNum : 1.55
        };
    }

    function mulberry32(seed) {
        let a = (seed >>> 0) || 0x6d2b79f5;
        return function next() {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function smoothstepJs(e0, e1, x) {
        const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
        return t * t * (3 - 2 * t);
    }

    function hashPeriodic(ix, iy, period, seed) {
        const p = Math.max(1, period | 0);
        const wx = ((ix % p) + p) % p;
        const wy = ((iy % p) + p) % p;
        let n = Math.imul(wx, 374761393) ^ Math.imul(wy, 668265263) ^ Math.imul(seed | 0, 1442695041);
        n = (n ^ (n >>> 13)) >>> 0;
        n = Math.imul(n, 1274126177) >>> 0;
        return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }

    function periodicValueNoise(u, v, period, seed) {
        const x = u * period;
        const y = v * period;
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const fx = x - ix;
        const fy = y - iy;
        const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
        const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
        const a = hashPeriodic(ix, iy, period, seed);
        const b = hashPeriodic(ix + 1, iy, period, seed);
        const c = hashPeriodic(ix, iy + 1, period, seed);
        const d = hashPeriodic(ix + 1, iy + 1, period, seed);
        return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    }

    function periodicFbm(u, v, basePeriod, octaves, seed) {
        let sum = 0;
        let amp = 0.56;
        let norm = 0;
        let period = basePeriod;
        for (let o = 0; o < octaves; o++) {
            sum += amp * periodicValueNoise(u, v, period, seed + o * 83);
            norm += amp;
            amp *= 0.46;
            period *= 2;
        }
        return sum / Math.max(1e-6, norm);
    }

    // Separable 5-tap periodic Gaussian blur [1, 4, 6, 4, 1] / 16 so cloud noise is silky & blurry
    function blurPeriodicChannel(bytes, S, ch, passes) {
        const tmp = new Float32Array(S * S);
        const cur = new Float32Array(S * S);
        for (let i = 0; i < S * S; i++) cur[i] = bytes[i * 4 + ch];

        const wrap = (k) => ((k % S) + S) % S;
        for (let p = 0; p < passes; p++) {
            for (let y = 0; y < S; y++) {
                const row = y * S;
                for (let x = 0; x < S; x++) {
                    tmp[row + x] = (
                        cur[row + wrap(x - 2)]
                        + cur[row + wrap(x - 1)] * 4
                        + cur[row + x] * 6
                        + cur[row + wrap(x + 1)] * 4
                        + cur[row + wrap(x + 2)]
                    ) * 0.0625;
                }
            }
            for (let y = 0; y < S; y++) {
                const ym2 = wrap(y - 2) * S;
                const ym1 = wrap(y - 1) * S;
                const y0 = y * S;
                const yp1 = wrap(y + 1) * S;
                const yp2 = wrap(y + 2) * S;
                for (let x = 0; x < S; x++) {
                    cur[y0 + x] = (
                        tmp[ym2 + x]
                        + tmp[ym1 + x] * 4
                        + tmp[y0 + x] * 6
                        + tmp[yp1 + x] * 4
                        + tmp[yp2 + x]
                    ) * 0.0625;
                }
            }
        }
        for (let i = 0; i < S * S; i++) {
            bytes[i * 4 + ch] = Math.max(0, Math.min(255, Math.round(cur[i])));
        }
    }

    function buildPeriodicCloudNoiseData(size) {
        const S = Math.max(32, size || NOISE_SIZE);
        const data = new Uint8Array(S * S * 4);
        for (let y = 0; y < S; y++) {
            const v = y / S;
            for (let x = 0; x < S; x++) {
                const u = x / S;
                const warpX = (periodicFbm(u, v, 3, 2, 19) - 0.5) * 0.055;
                const warpY = (periodicFbm(u, v, 3, 2, 61) - 0.5) * 0.055;
                const uw = u + warpX;
                const vw = v + warpY;

                // R: Full-range [0..1] soft macro weather map (controls cloud islands & soft ground shadows)
                const rawWeather = periodicFbm(uw, vw, 3, 3, 37);
                const chR = smoothstepJs(0.33, 0.67, rawWeather);

                // G: Low-frequency blurry cumulus pillows (3 soft octaves, zero crisp high-freq speckle)
                const rawMacro = periodicFbm(uw, vw, 4, 3, 149);
                const chG = smoothstepJs(0.28, 0.72, rawMacro);

                // B: Soft medium vapour swells
                const rawMed = periodicFbm(u + warpY * 0.4, v - warpX * 0.4, 7, 3, 281);
                const chB = smoothstepJs(0.26, 0.74, rawMed);

                // A: Soft misty edge halo FBM
                const rawFine = periodicFbm(u, v, 11, 2, 409);
                const chA = smoothstepJs(0.24, 0.76, rawFine);

                const idx = (y * S + x) * 4;
                data[idx] = Math.round(chR * 255);
                data[idx + 1] = Math.round(chG * 255);
                data[idx + 2] = Math.round(chB * 255);
                data[idx + 3] = Math.round(chA * 255);
            }
        }
        // Apply periodic Gaussian low-pass blur so clouds & shadows have dreamy, blurry vapour gradients
        blurPeriodicChannel(data, S, 0, 1);
        blurPeriodicChannel(data, S, 1, 2);
        blurPeriodicChannel(data, S, 2, 2);
        blurPeriodicChannel(data, S, 3, 2);
        return data;
    }

    function computeClusterSelfOcclusion(lobes, sunDir) {
        const sx = Number(sunDir && sunDir.x) || -0.55;
        const sy = Number(sunDir && sunDir.y) || 0.82;
        const sz = Number(sunDir && sunDir.z) || -0.35;
        const sLen = Math.hypot(sx, sy, sz) || 1;
        const lx = sx / sLen;
        const ly = sy / sLen;
        const lz = sz / sLen;

        for (let i = 0; i < lobes.length; i++) {
            const a = lobes[i];
            let occ = 0;
            const ra = 0.5 * (a.rx + a.ry);
            for (let j = 0; j < lobes.length; j++) {
                if (i === j) continue;
                const b = lobes[j];
                if (b.bankId !== a.bankId) continue;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const dz = b.z - a.z;
                const along = dx * lx + dy * ly + dz * lz;
                if (along <= 1.5) continue;
                const rb = 0.5 * (b.rx + b.ry);
                if (along > (ra + rb) * 3.0) continue;
                const px = dx - lx * along;
                const py = dy - ly * along;
                const pz = dz - lz * along;
                const perp = Math.hypot(px, py, pz);
                const reach = rb * 0.94 + ra * 0.40;
                if (perp >= reach) continue;
                const overlap = 1.0 - (perp / Math.max(1e-3, reach));
                const distAtten = 1.0 / (1.0 + along / Math.max(10.0, rb * 2.0));
                occ += overlap * overlap * distAtten * 0.56;
            }
            a.selfOcc = Math.max(0, Math.min(0.78, occ));
            const cx = a.x - a.bankCx;
            const cy = a.y - a.bankCy;
            const cz = a.z - a.bankCz;
            const cSpan = Math.max(16, a.bankSpan || 60);
            a.sunSideBias = Math.max(-1, Math.min(1, (cx * lx + cy * ly * 1.15 + cz * lz) / cSpan));
        }
        return lobes;
    }

    // =========================================================================
    // GLSL Shaders (WebGL1 / Three.js r128 compatible)
    // =========================================================================

    const SKY_VERT = [
        'varying vec3 vWorldDir;',
        'void main() {',
        '    vWorldDir = position;',
        '    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
    ].join('\n');

    const SKY_FRAG = [
        'precision highp float;',
        'uniform vec3 uSunDir;',
        'uniform vec3 uZenithColor;',
        'uniform vec3 uMidSkyColor;',
        'uniform vec3 uHorizonColor;',
        'uniform vec3 uAbyssColor;',
        'varying vec3 vWorldDir;',
        'void main() {',
        '    vec3 dir = normalize(vWorldDir);',
        '    float y = dir.y;',
        '    vec3 col;',
        '    if (y >= 0.0) {',
        '        float tLow = smoothstep(0.0, 0.26, y);',
        '        float tHigh = smoothstep(0.18, 0.74, y);',
        '        col = mix(uHorizonColor, uMidSkyColor, tLow);',
        '        col = mix(col, uZenithColor, tHigh);',
        '        float horizonGlow = pow(1.0 - clamp(y, 0.0, 1.0), 5.5);',
        '        col = mix(col, uHorizonColor * 1.02, horizonGlow * 0.44);',
        '    } else {',
        '        // Keep lower hemisphere soft pale atmospheric haze so beyond-floor horizon never shows a hard dark seam',
        '        float down = clamp(-y, 0.0, 1.0);',
        '        col = mix(uHorizonColor, uAbyssColor, smoothstep(0.04, 0.48, down));',
        '    }',
        '    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);',
        '    float mieWide = pow(sunDot, 4.2) * 0.12;',
        '    float mieCore = pow(sunDot, 32.0) * 0.26;',
        '    col += vec3(1.0, 0.97, 0.91) * (mieWide + mieCore);',
        '    gl_FragColor = vec4(col, 1.0);',
        '}'
    ].join('\n');

    // Seamless outer horizon apron extending from the ground square out to 2200m so floor edges melt invisibly
    const APRON_VERT = [
        'varying vec3 vWorldPos;',
        'void main() {',
        '    vec4 wp = modelMatrix * vec4(position, 1.0);',
        '    vWorldPos = wp.xyz;',
        '    gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
    ].join('\n');

    const APRON_FRAG = [
        'precision highp float;',
        'uniform vec2 uArenaCenter;',
        'uniform vec3 uGroundColor;',
        'uniform vec3 uHorizonColor;',
        'varying vec3 vWorldPos;',
        'void main() {',
        '    vec2 d = vWorldPos.xz - uArenaCenter;',
        '    float r = length(d);',
        '    float innerFade = smoothstep(260.0, 460.0, r);',
        '    float outerFade = 1.0 - smoothstep(1350.0, 2150.0, r);',
        '    float a = innerFade * outerFade;',
        '    if (a <= 0.004) discard;',
        '    float mistT = smoothstep(290.0, 720.0, r);',
        '    vec3 col = mix(uGroundColor, uHorizonColor, mistT);',
        '    gl_FragColor = vec4(col, a);',
        '}'
    ].join('\n');

    const SLAB_VERT = [
        'varying vec3 vWorldPos;',
        'void main() {',
        '    vec4 wp = modelMatrix * vec4(position, 1.0);',
        '    vWorldPos = wp.xyz;',
        '    gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
    ].join('\n');

    // Soft, blurry B2 multi-slice vapour deck shader
    const SLAB_FRAG = [
        'precision highp float;',
        'uniform sampler2D uNoiseTex;',
        'uniform vec3 uSunDir;',
        'uniform vec3 uCamPos;',
        'uniform vec2 uArenaCenter;',
        'uniform vec2 uWindOffset;',
        'uniform float uSliceFrac;',
        'uniform float uSliceAlpha;',
        'uniform float uDeckKind;', // 0 = sparse upper cumulus veil, 1 = outer aerial cloud-sea, 2 = sea mist cushion
        'uniform vec3 uSunlitColor;',
        'uniform vec3 uMidBlueColor;',
        'uniform vec3 uDeepBlueColor;',
        'uniform vec3 uHorizonColor;',
        'varying vec3 vWorldPos;',
        '',
        'float sampleIslandDensity(vec2 xz, float hFrac, float kind, out vec2 gradOut) {',
        '    float macroScale = (kind < 0.5) ? 0.00190 : 0.00145;',
        '    float detailScale = (kind < 0.5) ? 0.00410 : 0.00330;',
        '    vec2 uvM = xz * macroScale + uWindOffset * ((kind < 0.5) ? 1.0 : 0.68);',
        '    vec2 uvD = xz * detailScale - uWindOffset * 0.22 + vec2(0.19, 0.43);',
        '    vec4 nM = texture2D(uNoiseTex, uvM);',
        '    vec4 nD = texture2D(uNoiseTex, uvD);',
        '    vec4 nDx = texture2D(uNoiseTex, uvM + vec2(0.022, 0.0));',
        '    vec4 nDz = texture2D(uNoiseTex, uvM + vec2(0.0, 0.022));',
        '    float puff = nM.g * 0.68 + nD.b * 0.32;',
        '    float px = nDx.g * 0.68 + nD.b * 0.32;',
        '    float pz = nDz.g * 0.68 + nD.b * 0.32;',
        '    gradOut = vec2(px - puff, pz - puff) * 3.4;',
        '',
        '    float rArena = length(xz - uArenaCenter);',
        '    float radialMask = 1.0;',
        '    float covThresh = 0.54;',
        '    if (kind < 0.5) {',
        '        radialMask = smoothstep(55.0, 195.0, rArena) * (1.0 - smoothstep(390.0, 710.0, rArena));',
        '        covThresh = 0.55;',
        '    } else {',
        '        radialMask = smoothstep(300.0, 520.0, rArena) * (1.0 - smoothstep(1020.0, 1520.0, rArena));',
        '        covThresh = 0.45;',
        '    }',
        '    if (radialMask <= 0.002) return 0.0;',
        '',
        '    float island = smoothstep(covThresh - 0.24, covThresh + 0.26, nM.r * 0.72 + nM.g * 0.28);',
        '    float vertProfile = smoothstep(0.0, 0.30, hFrac + 0.12) * (1.0 - pow(max(0.0, (hFrac - 0.25) / 0.75), 1.3) * 0.44);',
        '    float sculpt = island * vertProfile * (0.48 + 0.60 * puff) - (1.0 - nD.a) * 0.12;',
        '    // Wide smoothstep ramp produces soft, blurry vapour transitions instead of crisp island edges',
        '    float d = smoothstep(0.10, 0.78, sculpt) * radialMask;',
        '    return d * d * (3.0 - 2.0 * d);',
        '}',
        '',
        'void main() {',
        '    vec2 xz = vWorldPos.xz;',
        '    float rArena = length(xz - uArenaCenter);',
        '    vec3 viewVec = vWorldPos - uCamPos;',
        '    float camDist = length(viewVec);',
        '    vec3 viewDir = viewVec / max(0.001, camDist);',
        '    vec3 sunDir = normalize(uSunDir);',
        '',
        '    float minElev = (uDeckKind < 0.5) ? 0.18 : 0.11;',
        '    float maxElev = (uDeckKind < 0.5) ? 0.44 : 0.32;',
        '    float grazingFade = smoothstep(minElev, maxElev, abs(viewDir.y));',
        '    if (grazingFade <= 0.005) discard;',
        '',
        '    if (uDeckKind > 1.5) {',
        '        float shelfMask = smoothstep(310.0, 540.0, rArena) * (1.0 - smoothstep(1020.0, 1500.0, rArena));',
        '        if (shelfMask <= 0.003) discard;',
        '        vec2 dummyG;',
        '        vec2 sunProj = sunDir.xz / max(0.35, sunDir.y);',
        '        float shSea = sampleIslandDensity(xz + sunProj * 28.0, 0.45, 1.0, dummyG);',
        '        float a = clamp((0.16 + shSea * 0.34) * shelfMask * grazingFade, 0.0, 0.52);',
        '        if (a < 0.006) discard;',
        '        vec3 floorCol = mix(vec3(0.46, 0.68, 0.90), vec3(0.28, 0.48, 0.76), clamp(shSea * 1.1, 0.0, 1.0));',
        '        floorCol = mix(floorCol, uHorizonColor, smoothstep(520.0, 1420.0, camDist) * 0.80);',
        '        gl_FragColor = vec4(floorCol, a);',
        '        return;',
        '    }',
        '',
        '    vec2 rayPar = (viewDir.xz / max(0.32, abs(viewDir.y))) * 4.5;',
        '    vec2 gradA;',
        '    vec2 gradB;',
        '    float dA = sampleIslandDensity(xz - rayPar * 0.5, max(0.0, uSliceFrac - 0.06), uDeckKind, gradA);',
        '    float dB = sampleIslandDensity(xz + rayPar * 0.5, min(1.0, uSliceFrac + 0.06), uDeckKind, gradB);',
        '    float d0 = mix(dA, dB, 0.45);',
        '    if (d0 <= 0.006) discard;',
        '    vec2 grad = mix(gradA, gradB, 0.5);',
        '',
        '    vec2 sunStep = sunDir.xz / max(0.35, sunDir.y);',
        '    vec2 gTmp;',
        '    float dSun1 = sampleIslandDensity(xz + sunStep * 20.0, min(1.0, uSliceFrac + 0.30), uDeckKind, gTmp);',
        '    float dSun2 = sampleIslandDensity(xz + sunStep * 46.0, min(1.0, uSliceFrac + 0.62), uDeckKind, gTmp);',
        '',
        '    vec3 puffNormal = normalize(vec3(-grad.x, 0.52 + uSliceFrac * 0.58, -grad.y));',
        '    float ndotl = smoothstep(-0.55, 0.82, dot(puffNormal, sunDir));',
        '    float tau = dSun1 * 1.15 + dSun2 * 0.75 + (1.0 - uSliceFrac) * 0.92 * d0;',
        '    float trans = exp(-tau * 1.15);',
        '    float lit = clamp(trans * (0.24 + 0.60 * ndotl) + uSliceFrac * 0.22 * ndotl, 0.0, 1.0);',
        '',
        '    vec3 col = mix(uDeepBlueColor, uMidBlueColor, smoothstep(0.0, 0.62, lit));',
        '    col = mix(col, uSunlitColor, smoothstep(0.34, 0.92, lit));',
        '',
        '    float cosTheta = max(0.0, dot(viewDir, sunDir));',
        '    float silver = pow(cosTheta, 4.5) * (1.0 - d0 * 0.50) * 0.20;',
        '    col += vec3(1.0, 0.99, 0.96) * silver;',
        '',
        '    float distHaze = smoothstep(500.0, 1460.0, camDist);',
        '    col = mix(col, uHorizonColor, distHaze * 0.76);',
        '',
        '    float planeDistY = abs(vWorldPos.y - uCamPos.y);',
        '    float sliceAntiCut = smoothstep(4.0, 18.0, planeDistY);',
        '    float alpha = d0 * uSliceAlpha * grazingFade * sliceAntiCut * (1.0 - distHaze * 0.30);',
        '    if (alpha <= 0.006) discard;',
        '    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.68));',
        '}'
    ].join('\n');

    const TOWER_VERT = [
        'attribute vec3 aOffset;',
        'attribute vec4 aScaleRot;',   // x: rx, y: ry, z: rotRad, w: seedPhase
        'attribute vec4 aShadeMeta;',  // x: sunSideBias, y: selfOcc, z: towerHeightFrac, w: alphaMul
        'uniform vec2 uWindWorld;',
        'varying vec2 vUvQuad;',
        'varying vec3 vWorldPos;',
        'varying vec3 vRightW;',
        'varying vec3 vUpW;',
        'varying vec4 vShadeMeta;',
        'varying vec2 vNoiseSeed;',
        'void main() {',
        '    vec2 corner = position.xy * 2.0;',
        '    vUvQuad = corner;',
        '    float c = cos(aScaleRot.z);',
        '    float s = sin(aScaleRot.z);',
        '    vec2 rCorner = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);',
        '    vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));',
        '    vec3 camUpRaw = normalize(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));',
        '    vec3 camFwd = -normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));',
        '    vec3 upMix = normalize(mix(camUpRaw, vec3(0.0, 1.0, 0.0), 0.68));',
        '    vec3 rightMix = cross(camFwd, upMix);',
        '    if (length(rightMix) < 0.01) rightMix = camRight;',
        '    else rightMix = normalize(rightMix);',
        '    vRightW = rightMix;',
        '    vUpW = upMix;',
        '    vec3 center = aOffset + vec3(uWindWorld.x, 0.0, uWindWorld.y);',
        '    // Slightly wider quad envelope so wide Gaussian vapour blur never clips against quad edges',
        '    vec3 worldP = center + rightMix * (rCorner.x * aScaleRot.x * 1.16) + upMix * (rCorner.y * aScaleRot.y * 1.16);',
        '    vWorldPos = worldP;',
        '    vShadeMeta = aShadeMeta;',
        '    vNoiseSeed = vec2(fract(aScaleRot.w * 0.3183099), fract(aScaleRot.w * 0.7548776));',
        '    gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);',
        '}'
    ].join('\n');

    // Blurred Gaussian-Vapour 7-Puff Cumulus Impostor Shader:
    // - Quintic-Gaussian radial falloff (`u^3 * quintic(u)`) + blurred low-octave FBM gives out-of-focus dreamy cloud rims!
    // - Soft diffused shading & gentle cool-blue recesses without hard cel edges or busy grain!
    const TOWER_FRAG = [
        'precision highp float;',
        'uniform sampler2D uNoiseTex;',
        'uniform vec3 uSunDir;',
        'uniform vec3 uCamPos;',
        'uniform vec3 uSunlitColor;',
        'uniform vec3 uMidBlueColor;',
        'uniform vec3 uDeepBlueColor;',
        'uniform vec3 uBaseHazeColor;',
        'uniform vec3 uHorizonColor;',
        'varying vec2 vUvQuad;',
        'varying vec3 vWorldPos;',
        'varying vec3 vRightW;',
        'varying vec3 vUpW;',
        'varying vec4 vShadeMeta;',
        'varying vec2 vNoiseSeed;',
        '',
        'void accumGaussianPuff(vec2 p, vec2 c, float r, float wisp, inout float transProd, inout float bestW, inout float secondW, inout vec3 nSum, inout float wSum) {',
        '    vec2 q = (p - c) / r;',
        '    float dist = length(q);',
        '    // Wide Gaussian-like bell curve: dense core + broad blurry atmospheric mist halo!',
        '    float u = clamp(1.0 - (dist + wisp * 0.62) / 1.24, 0.0, 1.0);',
        '    if (u <= 0.002) return;',
        '    float w = u * u * (3.0 - 2.0 * u);',
        '    w *= u;',
        '    transProd *= (1.0 - w * 0.66);',
        '    if (w > bestW) {',
        '        secondW = bestW;',
        '        bestW = w;',
        '    } else if (w > secondW) {',
        '        secondW = w;',
        '    }',
        '    vec2 qClamped = q / max(1.0, dist * 1.05);',
        '    float nz = sqrt(max(0.14, 1.0 - dot(qClamped, qClamped)));',
        '    float nw = w * w;',
        '    nSum += vec3(qClamped.x, qClamped.y, nz) * nw;',
        '    wSum += nw;',
        '}',
        '',
        'void main() {',
        '    vec2 p = vUvQuad;',
        '    float radialQuad = length(p);',
        '    float quadEdge = 1.0 - smoothstep(0.66, 0.99, max(abs(p.x), abs(p.y)));',
        '    quadEdge *= (1.0 - smoothstep(0.78, 1.18, radialQuad));',
        '    if (quadEdge <= 0.002) discard;',
        '',
        '    // Low-frequency blurred FBM vapour modulation (no sharp fine octaves)',
        '    vec2 uv1 = p * 0.24 + vNoiseSeed;',
        '    vec2 uv2 = p * 0.48 + vNoiseSeed.yx * 1.5;',
        '    vec4 n1 = texture2D(uNoiseTex, uv1);',
        '    vec4 n2 = texture2D(uNoiseTex, uv2);',
        '    vec4 n2x = texture2D(uNoiseTex, uv2 + vec2(0.035, 0.0));',
        '    vec4 n2y = texture2D(uNoiseTex, uv2 + vec2(0.0, 0.035));',
        '',
        '    float wisp = (0.50 - n1.g) * 0.24 + (0.50 - n2.b) * 0.14;',
        '',
        '    vec2 j = vNoiseSeed - vec2(0.5);',
        '    float transProd = 1.0;',
        '    float bestW = 0.0;',
        '    float secondW = 0.0;',
        '    vec3 nSum = vec3(0.0);',
        '    float wSum = 0.0;',
        '    accumGaussianPuff(p, vec2(j.x * 0.09, -0.03 + j.y * 0.05), 0.58, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2(-0.30 + j.y * 0.07, -0.13 + j.x * 0.05), 0.47, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2( 0.30 - j.x * 0.07, -0.12 - j.y * 0.05), 0.47, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2(-0.20 - j.x * 0.06,  0.13 + j.y * 0.06), 0.45, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2( 0.20 + j.y * 0.06,  0.12 - j.x * 0.06), 0.44, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2(-0.07 + j.x * 0.08,  0.29 + j.y * 0.05), 0.40, wisp, transProd, bestW, secondW, nSum, wSum);',
        '    accumGaussianPuff(p, vec2( 0.09 - j.y * 0.07,  0.26 - j.x * 0.05), 0.37, wisp, transProd, bestW, secondW, nSum, wSum);',
        '',
        '    float rawDensity = clamp(1.0 - transProd, 0.0, 1.0);',
        '    // Soft airbrushed vapour falloff: blurry feathered outer mist + plush core',
        '    float density = smoothstep(0.02, 0.86, rawDensity * (0.86 + 0.22 * n2.a));',
        '    density = pow(density, 1.28);',
        '    float hTower = vShadeMeta.z;',
        '    if (hTower < 0.32) {',
        '        float flatBase = smoothstep(-0.62, 0.02, p.y + (n1.a - 0.5) * 0.16);',
        '        density *= mix(flatBase, 1.0, hTower / 0.32);',
        '    }',
        '    float alpha = density * quadEdge * vShadeMeta.w;',
        '    if (alpha <= 0.006) discard;',
        '',
        '    vec3 viewVec = vWorldPos - uCamPos;',
        '    float camDist = length(viewVec);',
        '    vec3 viewDir = viewVec / max(0.001, camDist);',
        '    vec3 sunDir = normalize(uSunDir);',
        '',
        '    vec3 nLocal = (wSum > 0.0001) ? normalize(nSum / wSum) : vec3(0.0, 0.5, 0.86);',
        '    // Subtle low-freq normal swell only (keeps interior shading velvety & blurry)',
        '    float bumpX = (n2x.g - n2.g) * 0.55;',
        '    float bumpY = (n2y.g - n2.g) * 0.55;',
        '    nLocal.xy += vec2(-bumpX, -bumpY) * 0.26;',
        '    nLocal = normalize(nLocal);',
        '',
        '    vec3 worldN = normalize(vRightW * nLocal.x + vUpW * (nLocal.y + 0.20) - viewDir * (nLocal.z * 0.34));',
        '    float ndotl = dot(worldN, sunDir);',
        '',
        '    float foldCrease = smoothstep(0.14, 0.72, secondW) * (1.0 - smoothstep(0.0, 0.52, abs(bestW - secondW)));',
        '    float creviceAO = clamp(foldCrease * 0.42 + (0.50 - n2.b) * 0.18, 0.0, 0.48);',
        '',
        '    // Broad, diffused gradient wrap from sunlit tops into soft sky-blue recesses',
        '    float puffDirect = smoothstep(-0.68, 0.84, ndotl);',
        '    float clusterSide = smoothstep(-0.82, 0.82, vShadeMeta.x);',
        '    float selfTrans = 1.0 - clamp(vShadeMeta.y * 0.60, 0.0, 0.52);',
        '    float altLift = mix(0.54, 1.05, smoothstep(0.0, 0.78, hTower));',
        '',
        '    float lit = (puffDirect * 0.60 + clusterSide * 0.40) * selfTrans * altLift * (1.0 - creviceAO * 0.44);',
        '    lit = clamp(lit, 0.0, 1.0);',
        '',
        '    vec3 col = mix(uDeepBlueColor, uMidBlueColor, smoothstep(0.0, 0.64, lit));',
        '    col = mix(col, uSunlitColor, smoothstep(0.32, 0.90, lit));',
        '    if (hTower < 0.28) {',
        '        col = mix(uBaseHazeColor, col, smoothstep(0.0, 0.28, hTower) * 0.68 + 0.32);',
        '    }',
        '',
        '    float cosSun = max(0.0, dot(viewDir, sunDir));',
        '    float thinRim = clamp(1.0 - density * 0.62, 0.20, 1.0);',
        '    float silver = (pow(cosSun, 5.0) * 0.30 + pow(cosSun, 1.8) * 0.10) * thinRim;',
        '    col = mix(col, uSunlitColor, clamp(silver, 0.0, 0.44));',
        '',
        '    float distHaze = smoothstep(520.0, 1650.0, camDist);',
        '    col = mix(col, uHorizonColor, distHaze * 0.74);',
        '    alpha *= (1.0 - distHaze * 0.28);',
        '    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.74));',
        '}'
    ].join('\n');

    const GROUND_SHADOW_VERT = [
        'varying vec3 vWorldPos;',
        'void main() {',
        '    vec4 wp = modelMatrix * vec4(position, 1.0);',
        '    vWorldPos = wp.xyz;',
        '    gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
    ].join('\n');

    // Broad, blurry penumbra ground cloud-shadow cushion (no sharp blotch edges!)
    const GROUND_SHADOW_FRAG = [
        'precision highp float;',
        'uniform sampler2D uNoiseTex;',
        'uniform vec3 uSunDir;',
        'uniform vec2 uArenaCenter;',
        'uniform vec2 uWindOffset;',
        'uniform float uCanopyAlt;',
        'varying vec3 vWorldPos;',
        'void main() {',
        '    vec2 xz = vWorldPos.xz;',
        '    float rArena = length(xz - uArenaCenter);',
        '    float arenaFade = 1.0 - smoothstep(230.0, 445.0, rArena);',
        '    if (arenaFade <= 0.004) discard;',
        '    vec3 sunDir = normalize(uSunDir);',
        '    vec2 projXZ = xz + (sunDir.xz / max(0.35, sunDir.y)) * uCanopyAlt;',
        '    vec4 nM = texture2D(uNoiseTex, projXZ * 0.00235 + uWindOffset * 1.1);',
        '    // Very wide [0.28..0.78] smoothstep creates soft, diffused cloud-shadow penumbras',
        '    float cloudPatch = smoothstep(0.28, 0.78, nM.r * 0.72 + nM.g * 0.28);',
        '    float alpha = cloudPatch * 0.22 * arenaFade;',
        '    if (alpha <= 0.004) discard;',
        '    gl_FragColor = vec4(0.08, 0.19, 0.38, alpha);',
        '}'
    ].join('\n');

    const SHAFT_VERT = [
        'varying vec2 vUv;',
        'varying vec3 vWorldPos;',
        'varying vec3 vNormalW;',
        'void main() {',
        '    vUv = uv;',
        '    vec4 wp = modelMatrix * vec4(position, 1.0);',
        '    vWorldPos = wp.xyz;',
        '    vNormalW = normalize(mat3(modelMatrix) * normal);',
        '    gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
    ].join('\n');

    const SHAFT_FRAG = [
        'precision highp float;',
        'uniform vec3 uCamPos;',
        'uniform vec3 uSunDir;',
        'varying vec2 vUv;',
        'varying vec3 vWorldPos;',
        'varying vec3 vNormalW;',
        'void main() {',
        '    vec3 vDir = normalize(vWorldPos - uCamPos);',
        '    float facing = abs(dot(vDir, vNormalW));',
        '    float sideFade = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);',
        '    sideFade *= sideFade;',
        '    float vertFade = smoothstep(0.0, 0.32, vUv.y) * (1.0 - smoothstep(0.58, 1.0, vUv.y));',
        '    float sunScatter = 0.50 + 0.50 * max(0.0, dot(vDir, normalize(uSunDir)));',
        '    float alpha = sideFade * vertFade * smoothstep(0.06, 0.54, facing) * sunScatter * 0.075;',
        '    if (alpha <= 0.002) discard;',
        '    gl_FragColor = vec4(0.95, 0.98, 1.0, alpha);',
        '}'
    ].join('\n');

    // =========================================================================
    // Runtime state & scene builders
    // =========================================================================

    const runtime = {
        cfg: parseQueryConfig(),
        initialized: false,
        scene: null,
        ground: null,
        sunVisual: null,
        battlefieldCenter: null,
        group: null,
        skyDome: null,
        horizonApronMesh: null,
        groundShadowMesh: null,
        seaCushionMesh: null,
        canopySlices: [],
        seaSlices: [],
        towerMesh: null,
        crownMesh: null,
        shaftMesh: null,
        noiseTex: null,
        sunDir: { x: -0.55, y: 0.82, z: -0.35 },
        center: { x: 10, z: 20 },
        windWorld: { x: 0, z: 0 },
        worldShadowUniforms: null,
        patchedMaterialCount: 0,
        towerLobes: [],
        towerOrder: null,
        towerDistSq: null,
        crownLobes: [],
        crownOrder: null,
        crownDistSq: null,
        lastSortCam: { x: 1e9, y: 1e9, z: 1e9, fx: 0, fy: 0, fz: 1 },
        startMs: 0,
        degradedPaneActive: false
    };

    function sharedPaletteUniforms() {
        return {
            uSunlitColor: { value: new THREE.Color(0xfafcff) },
            uMidBlueColor: { value: new THREE.Color(0x95bae8) },
            uDeepBlueColor: { value: new THREE.Color(0x5b83b8) },
            uBaseHazeColor: { value: new THREE.Color(0x7ca1d1) },
            uHorizonColor: { value: new THREE.Color(CLOUD_SCENE_FOG.colorHex) }
        };
    }

    function createNoiseTexture() {
        const bytes = buildPeriodicCloudNoiseData(NOISE_SIZE);
        const tex = new THREE.DataTexture(bytes, NOISE_SIZE, NOISE_SIZE, THREE.RGBAFormat);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
        return tex;
    }

    function ensureWorldShadowUniforms() {
        if (runtime.worldShadowUniforms) return runtime.worldShadowUniforms;
        if (typeof THREE === 'undefined') return null;
        runtime.worldShadowUniforms = {
            uCloudShadowTex: { value: runtime.noiseTex },
            uCloudSunDir: { value: new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize() },
            uCloudWindOffset: { value: new THREE.Vector2(0, 0) },
            uCloudArenaCenter: { value: new THREE.Vector2(runtime.center.x, runtime.center.z) },
            uCloudHorizonCol: { value: new THREE.Color(CLOUD_SCENE_FOG.colorHex) },
            uCloudDeckAlt: { value: 142.0 }
        };
        return runtime.worldShadowUniforms;
    }

    // Soft world-space cloud penumbra + seamless radial/square floor-edge feathering!
    function patchMaterialWithCloudShadow(mat, isGroundMat) {
        if (!mat || !mat.isMeshStandardMaterial || mat.userData._airArenaCloudShadowPatched) return false;
        const shared = ensureWorldShadowUniforms();
        if (!shared || !shared.uCloudShadowTex.value) return false;

        mat.userData._airArenaCloudShadowPatched = true;
        const groundFlag = isGroundMat ? '1.0' : '0.0';
        const prevCompile = mat.onBeforeCompile;
        mat.customProgramCacheKey = function () {
            return isGroundMat ? 'airarena-cloud2-ground-soft' : 'airarena-cloud2-world-soft';
        };
        mat.onBeforeCompile = function (shader, rendererRef) {
            if (typeof prevCompile === 'function') prevCompile.call(this, shader, rendererRef);
            shader.uniforms.uCloudShadowTex = shared.uCloudShadowTex;
            shader.uniforms.uCloudSunDir = shared.uCloudSunDir;
            shader.uniforms.uCloudWindOffset = shared.uCloudWindOffset;
            shader.uniforms.uCloudArenaCenter = shared.uCloudArenaCenter;
            shader.uniforms.uCloudHorizonCol = shared.uCloudHorizonCol;
            shader.uniforms.uCloudDeckAlt = shared.uCloudDeckAlt;

            shader.vertexShader = 'varying vec3 vCloudWorldPos;\n' + shader.vertexShader.replace(
                '#include <project_vertex>',
                '#include <project_vertex>\n\tvCloudWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
            );

            shader.fragmentShader = [
                'uniform sampler2D uCloudShadowTex;',
                'uniform vec3 uCloudSunDir;',
                'uniform vec2 uCloudWindOffset;',
                'uniform vec2 uCloudArenaCenter;',
                'uniform vec3 uCloudHorizonCol;',
                'uniform float uCloudDeckAlt;',
                'varying vec3 vCloudWorldPos;'
            ].join('\n') + '\n' + shader.fragmentShader.replace(
                '#include <dithering_fragment>',
                [
                    '{',
                    '    vec3 cSun = normalize(uCloudSunDir);',
                    '    float dy = max(8.0, uCloudDeckAlt - vCloudWorldPos.y);',
                    '    vec2 projXZ = vCloudWorldPos.xz + (cSun.xz / max(0.35, cSun.y)) * dy;',
                    '    vec4 cnM = texture2D(uCloudShadowTex, projXZ * 0.00235 + uCloudWindOffset * 1.1);',
                    '    // Wide [0.28..0.78] smoothstep produces broad, blurry, velvety cloud-shadow penumbras',
                    '    float cShadow = smoothstep(0.28, 0.78, cnM.r * 0.72 + cnM.g * 0.28);',
                    '    vec3 sunlitLift = vec3(1.05, 1.04, 1.00);',
                    '    vec3 coolCloudShadow = vec3(0.64, 0.74, 0.89);',
                    '    gl_FragColor.rgb *= mix(sunlitLift, coolCloudShadow, cShadow * 0.65);',
                    '    if (' + groundFlag + ' > 0.5) {',
                    '        // Feather the 1000x1000m ground square smoothly into horizon mist well before its 500m hard edge!',
                    '        vec2 dArena = vCloudWorldPos.xz - uCloudArenaCenter;',
                    '        float rDist = length(dArena);',
                    '        float boxDist = max(abs(dArena.x), abs(dArena.y));',
                    '        float edgeMist = max(smoothstep(245.0, 468.0, rDist), smoothstep(265.0, 478.0, boxDist));',
                    '        gl_FragColor.rgb = mix(gl_FragColor.rgb, uCloudHorizonCol, edgeMist);',
                    '    }',
                    '}',
                    '#include <dithering_fragment>'
                ].join('\n')
            );
        };
        mat.needsUpdate = true;
        runtime.patchedMaterialCount++;
        return true;
    }

    function patchWorldReceivers(rootObj, groundObj) {
        const preset = QUALITY_PRESETS[runtime.cfg.quality] || QUALITY_PRESETS.med;
        if (!runtime.cfg.enabled || !preset.worldMaterialShadow) return;
        const visit = (obj, forceGround) => {
            if (!obj || !obj.traverse) return;
            obj.traverse((child) => {
                if (!child.isMesh || !child.material) return;
                if (child.name && child.name.indexOf('CLOUD_') === 0) return;
                const isGnd = !!(forceGround || child === runtime.ground || child.name === 'TACTICAL_GROUND_PLANE');
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (let i = 0; i < mats.length; i++) {
                    patchMaterialWithCloudShadow(mats[i], isGnd);
                }
            });
        };
        if (groundObj) visit(groundObj, true);
        if (rootObj) visit(rootObj, false);
        if (runtime.scene) {
            const authored = runtime.scene.getObjectByName('AUTHORED_MAP_MESH');
            if (authored) visit(authored, false);
            if (typeof cityRoot !== 'undefined' && cityRoot) visit(cityRoot, false);
        }
    }

    function buildTowerClusterLobes(preset, center, sunDir) {
        const rng = mulberry32(0x41414359);
        const towerLobes = [];
        const crownLobes = [];

        // A. Soft Towering Cumulus Horizon & Perimeter Banks (larger, overlapping, lower alphaMul for blurry blend)
        const totalBanks = preset.towerBanks;
        for (let b = 0; b < totalBanks; b++) {
            const baseAng = (b / totalBanks) * Math.PI * 2 + (rng() - 0.5) * 0.26;
            const ringLayer = b % 3;
            const dist = (ringLayer === 0 ? 340 : (ringLayer === 1 ? 575 : 870)) + rng() * 155;
            const bx = center.x + Math.cos(baseAng) * dist;
            const bz = center.z + Math.sin(baseAng) * dist;

            const tangX = -Math.sin(baseAng);
            const tangZ = Math.cos(baseAng);
            const radX = Math.cos(baseAng);
            const radZ = Math.sin(baseAng);

            const distScale = 0.94 + (dist / 780) * 0.64;
            const bankHalfWidth = (116 + rng() * 86) * distScale;
            const bankDepth = (62 + rng() * 46) * distScale;
            const peakHeight = (148 + rng() * 132) * distScale;
            const baseY = (ringLayer === 0 ? 30 : 38) + rng() * 16;
            const nLobes = preset.lobesPerBank;

            for (let i = 0; i < nLobes; i++) {
                let tierFrac;
                let latFrac;
                const depthFrac = (rng() - 0.5) * 2.0;
                let rx;
                let ry;
                let alphaMul;

                if (i < 5) {
                    latFrac = ((i / 4) * 2 - 1) * (0.76 + rng() * 0.22);
                    tierFrac = 0.05 + rng() * 0.14;
                    rx = bankHalfWidth * (0.50 + rng() * 0.18);
                    ry = rx * (0.60 + rng() * 0.14);
                    alphaMul = 0.62;
                } else if (i < nLobes - 5) {
                    const midCount = Math.max(1, nLobes - 10);
                    const mIdx = i - 5;
                    const u = (mIdx + 0.5) / midCount;
                    tierFrac = 0.22 + rng() * 0.42;
                    const maxLat = 1.0 - tierFrac * 0.50;
                    latFrac = ((u * 2 - 1) + (rng() - 0.5) * 0.44) * maxLat;
                    rx = bankHalfWidth * (0.44 + (1 - tierFrac * 0.28) * 0.18 * rng());
                    ry = rx * (0.74 + rng() * 0.18);
                    alphaMul = 0.66;
                } else {
                    const topIdx = i - (nLobes - 5);
                    const topT = topIdx / 5;
                    tierFrac = 0.60 + topT * 0.38 + rng() * 0.05;
                    latFrac = (rng() - 0.5) * (0.64 - topT * 0.34);
                    rx = bankHalfWidth * (0.36 + (1 - topT * 0.22) * 0.16);
                    ry = rx * (0.82 + rng() * 0.16);
                    alphaMul = 0.68;
                }

                const lx = bx + tangX * (latFrac * bankHalfWidth) + radX * (depthFrac * bankDepth);
                const lz = bz + tangZ * (latFrac * bankHalfWidth) + radZ * (depthFrac * bankDepth);
                const ly = baseY + tierFrac * peakHeight;

                towerLobes.push({
                    bankId: b,
                    bankCx: bx,
                    bankCy: baseY + peakHeight * 0.42,
                    bankCz: bz,
                    bankSpan: Math.max(bankHalfWidth, peakHeight * 0.62),
                    x: lx,
                    y: ly,
                    z: lz,
                    rx,
                    ry,
                    rot: (rng() - 0.5) * 0.28,
                    seed: (b * 41 + i * 17 + rng() * 13),
                    hFrac: Math.max(0, Math.min(1, tierFrac)),
                    alphaMul,
                    selfOcc: 0,
                    sunSideBias: 0
                });
            }
        }

        // B. Surrounding Soft Cloud-Sea Vapour Clusters (r = 325..1240m, y = 24..94m)
        const seaClusters = preset.seaClusters;
        for (let s = 0; s < seaClusters; s++) {
            const sAng = (s / Math.max(1, seaClusters)) * Math.PI * 2 + (rng() - 0.5) * 0.36;
            const sDist = 330 + (s % 3) * 240 + rng() * 205;
            const sx = center.x + Math.cos(sAng) * sDist;
            const sz = center.z + Math.sin(sAng) * sDist;
            const sBaseY = 24 + rng() * 14;
            const sHeight = 46 + rng() * 48;
            const sRadius = 70 + rng() * 46;
            const nSea = preset.lobesPerSeaCluster;

            for (let k = 0; k < nSea; k++) {
                const hFrac = 0.10 + (k / Math.max(1, nSea - 1)) * 0.86;
                const lAng = rng() * Math.PI * 2;
                const spread = sRadius * (1.0 - hFrac * 0.44) * (0.18 + rng() * 0.72);
                const rx = sRadius * (0.55 + (1.0 - hFrac * 0.28) * 0.24);
                const ry = rx * (0.66 + hFrac * 0.20);
                towerLobes.push({
                    bankId: 500 + s,
                    bankCx: sx,
                    bankCy: sBaseY + sHeight * 0.40,
                    bankCz: sz,
                    bankSpan: Math.max(sRadius, sHeight * 0.70),
                    x: sx + Math.cos(lAng) * spread,
                    y: sBaseY + hFrac * sHeight,
                    z: sz + Math.sin(lAng) * spread,
                    rx,
                    ry,
                    rot: (rng() - 0.5) * 0.30,
                    seed: (300 + s * 29 + k * 13 + rng() * 11),
                    hFrac,
                    alphaMul: 0.64,
                    selfOcc: 0,
                    sunSideBias: 0
                });
            }
        }

        // C. Overhead Broken Soft Cumulus Islands (y = 132..212m)
        const nIslands = preset.overheadIslands;
        for (let c = 0; c < nIslands; c++) {
            const cAng = (c / Math.max(1, nIslands)) * Math.PI * 2 + (rng() - 0.5) * 0.42;
            const cDist = (c < 5) ? (65 + rng() * 125) : (175 + rng() * 295);
            const cx = center.x + Math.cos(cAng) * cDist;
            const cz = center.z + Math.sin(cAng) * cDist;
            const crownBaseY = (runtime.cfg.deckMode === 'low' ? 116 : 132) + rng() * 16;
            const crownH = 48 + rng() * 38;
            const crownW = 60 + rng() * 36;
            const nCrown = preset.lobesPerIsland;

            for (let j = 0; j < nCrown; j++) {
                const hFrac = 0.08 + (j / Math.max(1, nCrown - 1)) * 0.88;
                const lAng = rng() * Math.PI * 2;
                const spread = crownW * (1.0 - hFrac * 0.44) * (0.16 + rng() * 0.68);
                const rx = crownW * (0.55 + (1.0 - hFrac * 0.26) * 0.24);
                const ry = rx * (0.66 + hFrac * 0.20);
                crownLobes.push({
                    bankId: 1000 + c,
                    bankCx: cx,
                    bankCy: crownBaseY + crownH * 0.42,
                    bankCz: cz,
                    bankSpan: Math.max(crownW, crownH * 0.68),
                    x: cx + Math.cos(lAng) * spread,
                    y: crownBaseY + hFrac * crownH,
                    z: cz + Math.sin(lAng) * spread,
                    rx,
                    ry,
                    rot: (rng() - 0.5) * 0.30,
                    seed: (800 + c * 31 + j * 19 + rng() * 9),
                    hFrac,
                    alphaMul: 0.64,
                    selfOcc: 0,
                    sunSideBias: 0
                });
            }
        }

        computeClusterSelfOcclusion(towerLobes, sunDir);
        computeClusterSelfOcclusion(crownLobes, sunDir);
        return { towerLobes, crownLobes };
    }

    function createInstancedLobeMesh(lobes, noiseTex, renderOrder, name) {
        const baseGeo = new THREE.PlaneGeometry(1, 1);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = baseGeo.index;
        geo.attributes.position = baseGeo.attributes.position;
        geo.attributes.uv = baseGeo.attributes.uv;

        const count = lobes.length;
        const offsets = new Float32Array(count * 3);
        const scaleRot = new Float32Array(count * 4);
        const shadeMeta = new Float32Array(count * 4);

        const attrOffset = new THREE.InstancedBufferAttribute(offsets, 3);
        const attrScaleRot = new THREE.InstancedBufferAttribute(scaleRot, 4);
        const attrShadeMeta = new THREE.InstancedBufferAttribute(shadeMeta, 4);
        attrOffset.setUsage(THREE.DynamicDrawUsage);
        attrScaleRot.setUsage(THREE.DynamicDrawUsage);
        attrShadeMeta.setUsage(THREE.DynamicDrawUsage);

        geo.setAttribute('aOffset', attrOffset);
        geo.setAttribute('aScaleRot', attrScaleRot);
        geo.setAttribute('aShadeMeta', attrShadeMeta);
        geo.instanceCount = count;
        geo.maxInstancedCount = count;

        const pal = sharedPaletteUniforms();
        const mat = new THREE.ShaderMaterial({
            vertexShader: TOWER_VERT,
            fragmentShader: TOWER_FRAG,
            uniforms: {
                uNoiseTex: { value: noiseTex },
                uSunDir: { value: new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize() },
                uCamPos: { value: new THREE.Vector3(10, 45, -40) },
                uWindWorld: { value: new THREE.Vector2(0, 0) },
                uSunlitColor: pal.uSunlitColor,
                uMidBlueColor: pal.uMidBlueColor,
                uDeepBlueColor: pal.uDeepBlueColor,
                uBaseHazeColor: pal.uBaseHazeColor,
                uHorizonColor: pal.uHorizonColor
            },
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: THREE.DoubleSide
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = name;
        mesh.frustumCulled = false;
        mesh.renderOrder = renderOrder;
        mesh.userData.fullCount = count;
        return mesh;
    }

    function writeSortedInstances(mesh, lobes, order, distSq, camPos) {
        if (!mesh || !lobes.length) return;
        const n = lobes.length;
        const wx = runtime.windWorld.x;
        const wz = runtime.windWorld.z;
        const cx = camPos.x;
        const cy = camPos.y;
        const cz = camPos.z;

        for (let i = 0; i < n; i++) {
            order[i] = i;
            const lb = lobes[i];
            const dx = (lb.x + wx) - cx;
            const dy = lb.y - cy;
            const dz = (lb.z + wz) - cz;
            distSq[i] = dx * dx + dy * dy + dz * dz;
        }
        order.sort((a, b) => distSq[b] - distSq[a]);

        const geo = mesh.geometry;
        const aOff = geo.attributes.aOffset.array;
        const aSR = geo.attributes.aScaleRot.array;
        const aSM = geo.attributes.aShadeMeta.array;

        for (let slot = 0; slot < n; slot++) {
            const lb = lobes[order[slot]];
            const i3 = slot * 3;
            const i4 = slot * 4;
            aOff[i3] = lb.x;
            aOff[i3 + 1] = lb.y;
            aOff[i3 + 2] = lb.z;

            aSR[i4] = lb.rx;
            aSR[i4 + 1] = lb.ry;
            aSR[i4 + 2] = lb.rot;
            aSR[i4 + 3] = lb.seed;

            aSM[i4] = lb.sunSideBias;
            aSM[i4 + 1] = lb.selfOcc;
            aSM[i4 + 2] = lb.hFrac;
            aSM[i4 + 3] = lb.alphaMul;
        }
        geo.attributes.aOffset.needsUpdate = true;
        geo.attributes.aScaleRot.needsUpdate = true;
        geo.attributes.aShadeMeta.needsUpdate = true;
    }

    function buildSunShaftMesh(count, center, sunDir) {
        if (!count || count <= 0) return null;
        const rng = mulberry32(0x53484654);
        const sVec = new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize();
        const beamDir = sVec.clone().negate();
        const upAxis = new THREE.Vector3(0, 1, 0);
        const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), beamDir);
        const geometries = [];

        for (let i = 0; i < count; i++) {
            const ang = (i / Math.max(1, count)) * Math.PI * 2 + (rng() - 0.5) * 0.35;
            const dist = 65 + rng() * 215;
            const w = 44 + rng() * 34;
            const len = 145 + rng() * 38;
            const g = new THREE.PlaneGeometry(w, len, 1, 1);
            const rotY = new THREE.Quaternion().setFromAxisAngle(upAxis, ang + Math.PI * 0.5);
            const q = quat.clone().multiply(rotY);
            const mat4 = new THREE.Matrix4().compose(
                new THREE.Vector3(
                    center.x + Math.cos(ang) * dist,
                    74 + rng() * 18,
                    center.z + Math.sin(ang) * dist
                ),
                q,
                new THREE.Vector3(1, 1, 1)
            );
            g.applyMatrix4(mat4);
            geometries.push(g);
        }

        const totalVerts = geometries.reduce((s, g) => s + g.attributes.position.count, 0);
        const pos = new Float32Array(totalVerts * 3);
        const norm = new Float32Array(totalVerts * 3);
        const uv = new Float32Array(totalVerts * 2);
        const indices = [];
        let vOffset = 0;
        for (let i = 0; i < geometries.length; i++) {
            const g = geometries[i];
            pos.set(g.attributes.position.array, vOffset * 3);
            norm.set(g.attributes.normal.array, vOffset * 3);
            uv.set(g.attributes.uv.array, vOffset * 2);
            const idx = g.index.array;
            for (let k = 0; k < idx.length; k++) indices.push(idx[k] + vOffset);
            vOffset += g.attributes.position.count;
            g.dispose();
        }
        const merged = new THREE.BufferGeometry();
        merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
        merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        merged.setIndex(indices);

        const mat = new THREE.ShaderMaterial({
            vertexShader: SHAFT_VERT,
            fragmentShader: SHAFT_FRAG,
            uniforms: {
                uCamPos: { value: new THREE.Vector3(10, 45, -40) },
                uSunDir: { value: sVec.clone() }
            },
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: true,
            side: THREE.DoubleSide
        });

        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = 'CLOUD_VOLUMETRIC_SUN_SHAFTS';
        mesh.frustumCulled = false;
        mesh.renderOrder = -4;
        return mesh;
    }

    function createHorizontalSlabMesh(y, size, sliceFrac, sliceAlpha, deckKind, noiseTex, renderOrder, name) {
        const geo = new THREE.PlaneGeometry(size, size, 1, 1);
        geo.rotateX(-Math.PI / 2);
        const pal = sharedPaletteUniforms();
        const mat = new THREE.ShaderMaterial({
            vertexShader: SLAB_VERT,
            fragmentShader: SLAB_FRAG,
            uniforms: {
                uNoiseTex: { value: noiseTex },
                uSunDir: { value: new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize() },
                uCamPos: { value: new THREE.Vector3(10, 45, -40) },
                uArenaCenter: { value: new THREE.Vector2(runtime.center.x, runtime.center.z) },
                uWindOffset: { value: new THREE.Vector2(0, 0) },
                uSliceFrac: { value: sliceFrac },
                uSliceAlpha: { value: sliceAlpha },
                uDeckKind: { value: deckKind },
                uSunlitColor: pal.uSunlitColor,
                uMidBlueColor: pal.uMidBlueColor,
                uDeepBlueColor: pal.uDeepBlueColor,
                uHorizonColor: pal.uHorizonColor
            },
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: THREE.DoubleSide
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = name;
        mesh.position.set(runtime.center.x, y, runtime.center.z);
        mesh.frustumCulled = false;
        mesh.renderOrder = renderOrder;
        return mesh;
    }

    function applyCloudAtmosphere(sceneRef, ctx) {
        const s = sceneRef || runtime.scene;
        if (!s || !runtime.cfg.enabled) return;
        s.background = null;
        // Linear distance fog softens distant floor & outer city blocks (near=160, far=760)
        // while cloud ShaderMaterials (fog:false) render cleanly out to 2800m.
        s.fog = new THREE.Fog(CLOUD_SCENE_FOG.colorHex, CLOUD_SCENE_FOG.near, CLOUD_SCENE_FOG.far);

        const dLight = (ctx && ctx.dirLight) || (typeof dirLight !== 'undefined' ? dirLight : null);
        const hLight = (ctx && ctx.hemiLight) || (typeof hemiLight !== 'undefined' ? hemiLight : null);
        const aLight = (ctx && ctx.ambientLight) || (typeof ambientLight !== 'undefined' ? ambientLight : null);
        if (dLight) {
            // Softer sun-to-sky ratio + wide PCFSoftShadowMap penumbra radius so building shadows are airy, never harsh
            dLight.intensity = 0.68;
            dLight.color.setHex(0xfff5e6);
            if (dLight.shadow) {
                dLight.shadow.radius = 9.0;
                dLight.shadow.bias = -0.00025;
                if (dLight.shadow.camera) {
                    dLight.shadow.camera.left = -210;
                    dLight.shadow.camera.right = 210;
                    dLight.shadow.camera.top = 210;
                    dLight.shadow.camera.bottom = -210;
                    dLight.shadow.camera.far = 460;
                    dLight.shadow.camera.updateProjectionMatrix();
                }
            }
        }
        if (hLight) {
            hLight.color.setHex(0xa8cef5);
            hLight.groundColor.setHex(0x61706b);
            hLight.intensity = 0.92;
        }
        if (aLight) {
            aLight.color.setHex(0xb4cae2);
            aLight.intensity = 0.38;
        }

        if (runtime.worldShadowUniforms) {
            runtime.worldShadowUniforms.uCloudArenaCenter.value.set(runtime.center.x, runtime.center.z);
        }
        if (runtime.horizonApronMesh && runtime.ground && runtime.ground.material && runtime.ground.material.color) {
            runtime.horizonApronMesh.material.uniforms.uGroundColor.value.copy(runtime.ground.material.color);
            runtime.horizonApronMesh.material.uniforms.uArenaCenter.value.set(runtime.center.x, runtime.center.z);
        }

        if (runtime.sunVisual) {
            const sDir = new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize();
            const cVec = new THREE.Vector3(runtime.center.x, 0, runtime.center.z);
            runtime.sunVisual.position.copy(cVec).add(sDir.multiplyScalar(1920));
            runtime.sunVisual.scale.setScalar(4.4);
            runtime.sunVisual.renderOrder = -90;
            if (runtime.sunVisual.material) {
                runtime.sunVisual.material.depthWrite = false;
                runtime.sunVisual.material.opacity = 0.62;
            }
        }
        if (typeof camera !== 'undefined' && camera && camera.far < CLOUD_FAR_PLANE) {
            camera.far = CLOUD_FAR_PLANE;
            camera.updateProjectionMatrix();
        }
    }

    function ensureInitialized(ctx) {
        runtime.cfg = parseQueryConfig();
        if (!runtime.cfg.enabled) return false;
        if (runtime.initialized) return true;
        if (typeof THREE === 'undefined') return false;

        const sceneRef = (ctx && ctx.scene) || (typeof scene !== 'undefined' ? scene : null);
        if (!sceneRef) return false;

        runtime.scene = sceneRef;
        runtime.ground = (ctx && ctx.ground) || (typeof ground !== 'undefined' ? ground : null);
        runtime.sunVisual = (ctx && ctx.sunVisual) || (typeof sunVisual !== 'undefined' ? sunVisual : null);
        runtime.battlefieldCenter = (ctx && ctx.battlefieldCenter)
            || (typeof battlefieldCenter !== 'undefined' ? battlefieldCenter : null);
        if (runtime.battlefieldCenter) {
            runtime.center.x = Number(runtime.battlefieldCenter.x) || 10;
            runtime.center.z = Number(runtime.battlefieldCenter.z) || 20;
        }
        if (typeof sunDirection !== 'undefined' && sunDirection) {
            runtime.sunDir.x = sunDirection.x;
            runtime.sunDir.y = sunDirection.y;
            runtime.sunDir.z = sunDirection.z;
        }

        const preset = QUALITY_PRESETS[runtime.cfg.quality] || QUALITY_PRESETS.med;
        runtime.noiseTex = createNoiseTexture();
        ensureWorldShadowUniforms();

        runtime.group = new THREE.Group();
        runtime.group.name = 'LAYERED_CLOUDS_PROTOTYPE_ROOT';

        // 1. Soft Cobalt-Azure -> Misty Horizon Sky Dome
        const skyGeo = new THREE.SphereGeometry(2250, 48, 28);
        const skyMat = new THREE.ShaderMaterial({
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: {
                uSunDir: { value: new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize() },
                uZenithColor: { value: new THREE.Color(0x1b56a8) },
                uMidSkyColor: { value: new THREE.Color(0x4686d4) },
                uHorizonColor: { value: new THREE.Color(CLOUD_SCENE_FOG.colorHex) },
                uAbyssColor: { value: new THREE.Color(0x95bce3) }
            },
            side: THREE.BackSide,
            transparent: false,
            depthWrite: false,
            depthTest: true
        });
        runtime.skyDome = new THREE.Mesh(skyGeo, skyMat);
        runtime.skyDome.name = 'CLOUD_PROTO_SKY_DOME';
        runtime.skyDome.position.set(runtime.center.x, 0, runtime.center.z);
        runtime.skyDome.frustumCulled = false;
        runtime.skyDome.renderOrder = -100;
        runtime.group.add(runtime.skyDome);

        // 1b. Seamless Horizon Mist Apron extending beyond the 1000x1000m ground plane
        const groundY = (runtime.ground && runtime.ground.position) ? runtime.ground.position.y : -0.02;
        const initGroundCol = (runtime.ground && runtime.ground.material && runtime.ground.material.color)
            ? runtime.ground.material.color.clone()
            : new THREE.Color(0x4a5440);
        const apronGeo = new THREE.PlaneGeometry(4400, 4400, 1, 1);
        apronGeo.rotateX(-Math.PI / 2);
        const apronMat = new THREE.ShaderMaterial({
            vertexShader: APRON_VERT,
            fragmentShader: APRON_FRAG,
            uniforms: {
                uArenaCenter: { value: new THREE.Vector2(runtime.center.x, runtime.center.z) },
                uGroundColor: { value: initGroundCol },
                uHorizonColor: { value: new THREE.Color(CLOUD_SCENE_FOG.colorHex) }
            },
            transparent: true,
            depthWrite: false,
            depthTest: true
        });
        runtime.horizonApronMesh = new THREE.Mesh(apronGeo, apronMat);
        runtime.horizonApronMesh.name = 'CLOUD_HORIZON_APRON';
        runtime.horizonApronMesh.position.set(runtime.center.x, groundY - 0.04, runtime.center.z);
        runtime.horizonApronMesh.frustumCulled = false;
        runtime.horizonApronMesh.renderOrder = -40;
        runtime.group.add(runtime.horizonApronMesh);

        // 2. Soft Projected Ground Cloud Shadow Receiver + World Material Cloud Shadow Hook
        const canopyBaseY = runtime.cfg.deckMode === 'low' ? 116 : 130;
        const canopyTopY = runtime.cfg.deckMode === 'low' ? 142 : 158;
        const canopyMidY = 0.5 * (canopyBaseY + canopyTopY);
        if (runtime.worldShadowUniforms) {
            runtime.worldShadowUniforms.uCloudDeckAlt.value = canopyMidY;
        }

        if (preset.groundShadow) {
            const gShadowGeo = new THREE.PlaneGeometry(1050, 1050, 1, 1);
            gShadowGeo.rotateX(-Math.PI / 2);
            const gShadowMat = new THREE.ShaderMaterial({
                vertexShader: GROUND_SHADOW_VERT,
                fragmentShader: GROUND_SHADOW_FRAG,
                uniforms: {
                    uNoiseTex: { value: runtime.noiseTex },
                    uSunDir: { value: new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize() },
                    uArenaCenter: { value: new THREE.Vector2(runtime.center.x, runtime.center.z) },
                    uWindOffset: { value: new THREE.Vector2(0, 0) },
                    uCanopyAlt: { value: canopyMidY }
                },
                transparent: true,
                depthWrite: false,
                depthTest: true,
                polygonOffset: true,
                polygonOffsetFactor: -1,
                polygonOffsetUnits: -2
            });
            runtime.groundShadowMesh = new THREE.Mesh(gShadowGeo, gShadowMat);
            runtime.groundShadowMesh.name = 'CLOUD_GROUND_SHADOW_RECEIVER';
            runtime.groundShadowMesh.position.set(runtime.center.x, groundY + 0.015, runtime.center.z);
            runtime.groundShadowMesh.frustumCulled = false;
            runtime.groundShadowMesh.renderOrder = -28;
            runtime.group.add(runtime.groundShadowMesh);
        }

        // 3. Soft Outer Cloud-Sea Mist Cushion + Multi-Slice Vapour Carpet
        runtime.seaCushionMesh = createHorizontalSlabMesh(
            16, 2950, 0.0, 1.0, 2.0, runtime.noiseTex, -25, 'CLOUD_SEA_SHADOW_CUSHION'
        );
        runtime.group.add(runtime.seaCushionMesh);

        const seaBaseY = 24;
        const seaTopY = 50;
        const seaAlphaPerSlice = Math.min(0.50, 1.65 / Math.max(2, preset.seaSlices));
        for (let i = 0; i < preset.seaSlices; i++) {
            const frac = preset.seaSlices <= 1 ? 0.5 : (i / (preset.seaSlices - 1));
            const y = seaBaseY + frac * (seaTopY - seaBaseY);
            const m = createHorizontalSlabMesh(
                y, 2950, frac, seaAlphaPerSlice, 1.0, runtime.noiseTex, -24 + i, `CLOUD_SEA_SLICE_${i}`
            );
            m.userData.sliceIndex = i;
            runtime.seaSlices.push(m);
            runtime.group.add(m);
        }

        // 4. Soft Gaussian-Vapour Towering Cumulus Banks + Cloud-Sea Clusters (1 draw call)
        const clusters = buildTowerClusterLobes(preset, runtime.center, runtime.sunDir);
        runtime.towerLobes = clusters.towerLobes;
        runtime.towerOrder = new Int32Array(runtime.towerLobes.length);
        runtime.towerDistSq = new Float32Array(runtime.towerLobes.length);
        runtime.towerMesh = createInstancedLobeMesh(
            runtime.towerLobes, runtime.noiseTex, -16, 'CLOUD_TOWERING_CUMULUS_BANKS'
        );
        runtime.group.add(runtime.towerMesh);

        // 5. Soft Upper Cumulus Veil Slices (above combat ceiling)
        const canopyAlphaPerSlice = Math.min(0.46, 1.48 / Math.max(2, preset.canopySlices));
        for (let i = 0; i < preset.canopySlices; i++) {
            const frac = preset.canopySlices <= 1 ? 0.5 : (i / (preset.canopySlices - 1));
            const y = canopyBaseY + frac * (canopyTopY - canopyBaseY);
            const m = createHorizontalSlabMesh(
                y, 1650, frac, canopyAlphaPerSlice, 0.0, runtime.noiseTex, -14 + i, `CLOUD_CANOPY_SLICE_${i}`
            );
            m.userData.sliceIndex = i;
            runtime.canopySlices.push(m);
            runtime.group.add(m);
        }

        // 6. Soft Overhead Cumulus Puff Islands (1 draw call)
        runtime.crownLobes = clusters.crownLobes;
        runtime.crownOrder = new Int32Array(runtime.crownLobes.length);
        runtime.crownDistSq = new Float32Array(runtime.crownLobes.length);
        runtime.crownMesh = createInstancedLobeMesh(
            runtime.crownLobes, runtime.noiseTex, -7, 'CLOUD_OVERHEAD_ISLANDS'
        );
        runtime.group.add(runtime.crownMesh);

        // 7. Soft Crepuscular Volumetric Sun-Shaft Veils
        runtime.shaftMesh = buildSunShaftMesh(preset.sunShafts, runtime.center, runtime.sunDir);
        if (runtime.shaftMesh) runtime.group.add(runtime.shaftMesh);

        sceneRef.add(runtime.group);
        runtime.startMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
        runtime.initialized = true;
        applyCloudAtmosphere(sceneRef, ctx);
        patchWorldReceivers(null, runtime.ground);

        if (typeof camera !== 'undefined' && camera) {
            writeSortedInstances(runtime.towerMesh, runtime.towerLobes, runtime.towerOrder, runtime.towerDistSq, camera.position);
            writeSortedInstances(runtime.crownMesh, runtime.crownLobes, runtime.crownOrder, runtime.crownDistSq, camera.position);
        }
        return true;
    }

    function syncSunUniforms() {
        if (!runtime.initialized) return;
        const s = new THREE.Vector3(runtime.sunDir.x, runtime.sunDir.y, runtime.sunDir.z).normalize();
        const applyMat = (mesh) => {
            if (mesh && mesh.material && mesh.material.uniforms && mesh.material.uniforms.uSunDir) {
                mesh.material.uniforms.uSunDir.value.copy(s);
            }
        };
        applyMat(runtime.skyDome);
        applyMat(runtime.groundShadowMesh);
        applyMat(runtime.seaCushionMesh);
        applyMat(runtime.towerMesh);
        applyMat(runtime.crownMesh);
        applyMat(runtime.shaftMesh);
        runtime.canopySlices.forEach(applyMat);
        runtime.seaSlices.forEach(applyMat);
        if (runtime.worldShadowUniforms && runtime.worldShadowUniforms.uCloudSunDir) {
            runtime.worldShadowUniforms.uCloudSunDir.value.copy(s);
        }
    }

    function updateDynamicSliceOrders(camY) {
        const orderStack = (slices, baseOrder) => {
            const n = slices.length;
            if (!n) return;
            const pairs = [];
            for (let i = 0; i < n; i++) {
                pairs.push({ mesh: slices[i], dist: Math.abs(slices[i].position.y - camY) });
            }
            pairs.sort((a, b) => b.dist - a.dist);
            for (let i = 0; i < n; i++) {
                pairs[i].mesh.renderOrder = baseOrder + i * 0.14;
            }
        };
        orderStack(runtime.seaSlices, -23);
        orderStack(runtime.canopySlices, -13);
        if (runtime.crownMesh) {
            runtime.crownMesh.renderOrder = camY >= 142 ? -6 : -14.5;
        }
    }

    const _camFwdTmp = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;

    function updateForCamera(cam, forceSort) {
        if (!runtime.initialized || !cam) return;
        const cp = cam.position;
        if (cam.far < CLOUD_FAR_PLANE) {
            cam.far = CLOUD_FAR_PLANE;
            cam.updateProjectionMatrix();
        }
        if (runtime.skyDome) {
            runtime.skyDome.position.set(cp.x, 0, cp.z);
            runtime.skyDome.updateMatrixWorld();
        }

        const setCam = (mesh) => {
            if (mesh && mesh.material && mesh.material.uniforms && mesh.material.uniforms.uCamPos) {
                mesh.material.uniforms.uCamPos.value.copy(cp);
            }
        };
        setCam(runtime.seaCushionMesh);
        setCam(runtime.towerMesh);
        setCam(runtime.crownMesh);
        setCam(runtime.shaftMesh);
        for (let i = 0; i < runtime.canopySlices.length; i++) setCam(runtime.canopySlices[i]);
        for (let i = 0; i < runtime.seaSlices.length; i++) setCam(runtime.seaSlices[i]);

        updateDynamicSliceOrders(cp.y);

        let needSort = !!forceSort;
        if (!needSort && _camFwdTmp) {
            _camFwdTmp.set(0, 0, -1).applyQuaternion(cam.quaternion);
            const last = runtime.lastSortCam;
            const moveSq = (cp.x - last.x) * (cp.x - last.x)
                + (cp.y - last.y) * (cp.y - last.y)
                + (cp.z - last.z) * (cp.z - last.z);
            const dotFwd = _camFwdTmp.x * last.fx + _camFwdTmp.y * last.fy + _camFwdTmp.z * last.fz;
            if (moveSq > 25.0 || dotFwd < 0.9985) {
                needSort = true;
                last.x = cp.x; last.y = cp.y; last.z = cp.z;
                last.fx = _camFwdTmp.x; last.fy = _camFwdTmp.y; last.fz = _camFwdTmp.z;
            }
        }
        if (needSort) {
            writeSortedInstances(runtime.towerMesh, runtime.towerLobes, runtime.towerOrder, runtime.towerDistSq, cp);
            writeSortedInstances(runtime.crownMesh, runtime.crownLobes, runtime.crownOrder, runtime.crownDistSq, cp);
        }
    }

    function update(nowMs, activeCam) {
        if (!runtime.cfg.enabled) return;
        if (!runtime.initialized && !ensureInitialized()) return;

        if (runtime.patchedMaterialCount < 4) {
            patchWorldReceivers(null, runtime.ground);
        }

        const elapsedSec = Math.max(0, ((Number(nowMs) || 0) - runtime.startMs) * 0.001);
        const spd = runtime.cfg.windSpeed;
        const wx = elapsedSec * spd * 0.85;
        const wz = elapsedSec * spd * 0.42;
        runtime.windWorld.x = (wx % 960);
        runtime.windWorld.z = (wz % 960);

        const uvWindX = elapsedSec * spd * 0.0012;
        const uvWindZ = elapsedSec * spd * 0.00062;

        const setWindUv = (mesh) => {
            if (mesh && mesh.material && mesh.material.uniforms && mesh.material.uniforms.uWindOffset) {
                mesh.material.uniforms.uWindOffset.value.set(uvWindX, uvWindZ);
            }
        };
        setWindUv(runtime.groundShadowMesh);
        setWindUv(runtime.seaCushionMesh);
        for (let i = 0; i < runtime.canopySlices.length; i++) setWindUv(runtime.canopySlices[i]);
        for (let i = 0; i < runtime.seaSlices.length; i++) setWindUv(runtime.seaSlices[i]);
        if (runtime.worldShadowUniforms && runtime.worldShadowUniforms.uCloudWindOffset) {
            runtime.worldShadowUniforms.uCloudWindOffset.value.set(uvWindX, uvWindZ);
        }

        if (runtime.towerMesh && runtime.towerMesh.material.uniforms.uWindWorld) {
            runtime.towerMesh.material.uniforms.uWindWorld.value.set(
                Math.sin(elapsedSec * 0.015) * 6.5,
                Math.cos(elapsedSec * 0.012) * 5.0
            );
        }
        if (runtime.crownMesh && runtime.crownMesh.material.uniforms.uWindWorld) {
            runtime.crownMesh.material.uniforms.uWindWorld.value.set(
                Math.sin(elapsedSec * 0.022) * 9.0,
                Math.cos(elapsedSec * 0.017) * 6.5
            );
        }

        const cam = activeCam || (typeof camera !== 'undefined' ? camera : null);
        if (cam) updateForCamera(cam, false);
    }

    function onApplyEnvironment(ctx, lighting) {
        runtime.cfg = parseQueryConfig();
        if (!runtime.cfg.enabled) return false;
        if (lighting) {
            const sx = Number(lighting.sunDirX);
            const sy = Number(lighting.sunDirY);
            const sz = Number(lighting.sunDirZ);
            if (Number.isFinite(sx) && Number.isFinite(sy) && Number.isFinite(sz)) {
                runtime.sunDir.x = sx;
                runtime.sunDir.y = sy;
                runtime.sunDir.z = sz;
            }
        }
        if (ctx && ctx.battlefieldCenter) {
            runtime.center.x = Number(ctx.battlefieldCenter.x) || 10;
            runtime.center.z = Number(ctx.battlefieldCenter.z) || 20;
        }
        if (ctx && ctx.skyDomeHolder && ctx.skyDomeHolder.mesh && ctx.scene) {
            ctx.scene.remove(ctx.skyDomeHolder.mesh);
            ctx.skyDomeHolder.mesh = null;
        }
        ensureInitialized(ctx);
        if (runtime.initialized) {
            computeClusterSelfOcclusion(runtime.towerLobes, runtime.sunDir);
            computeClusterSelfOcclusion(runtime.crownLobes, runtime.sunDir);
            syncSunUniforms();
            const gY = (runtime.ground && runtime.ground.position) ? runtime.ground.position.y : -0.02;
            if (runtime.groundShadowMesh) {
                runtime.groundShadowMesh.position.set(runtime.center.x, gY + 0.015, runtime.center.z);
            }
            if (runtime.horizonApronMesh) {
                runtime.horizonApronMesh.position.set(runtime.center.x, gY - 0.04, runtime.center.z);
            }
            applyCloudAtmosphere((ctx && ctx.scene) || runtime.scene, ctx);
            patchWorldReceivers(null, (ctx && ctx.ground) || runtime.ground);
            if (typeof camera !== 'undefined' && camera) updateForCamera(camera, true);
        }
        return true;
    }

    function onMapMeshBuilt(mapRoot, groundMesh) {
        runtime.cfg = parseQueryConfig();
        if (!runtime.cfg.enabled) return false;
        ensureInitialized();
        if (groundMesh && runtime.horizonApronMesh && groundMesh.material && groundMesh.material.color) {
            runtime.horizonApronMesh.material.uniforms.uGroundColor.value.copy(groundMesh.material.color);
        }
        patchWorldReceivers(mapRoot, groundMesh || runtime.ground);
        return true;
    }

    function onPaneRender(paneIdx, paneCount, paneCam) {
        if (!runtime.initialized || !runtime.cfg.enabled) return;
        if (paneCount > 1 && runtime.cfg.splitPolicy === 'degrade' && paneIdx > 0) {
            runtime.degradedPaneActive = true;
            for (let i = 0; i < runtime.canopySlices.length; i++) {
                runtime.canopySlices[i].visible = (i % 2 === 0);
            }
            for (let i = 0; i < runtime.seaSlices.length; i++) {
                runtime.seaSlices[i].visible = (i % 2 === 0);
            }
            if (runtime.shaftMesh) runtime.shaftMesh.visible = false;
            if (runtime.crownMesh) runtime.crownMesh.visible = false;
            if (runtime.towerMesh && runtime.towerMesh.geometry) {
                runtime.towerMesh.geometry.instanceCount = Math.max(
                    1,
                    Math.floor(runtime.towerMesh.userData.fullCount * 0.55)
                );
            }
        } else if (runtime.degradedPaneActive) {
            onPaneRenderEnd();
        }
        if (paneCam) updateForCamera(paneCam, paneCount > 1);
    }

    function onPaneRenderEnd() {
        if (!runtime.degradedPaneActive || !runtime.initialized) return;
        runtime.degradedPaneActive = false;
        for (let i = 0; i < runtime.canopySlices.length; i++) runtime.canopySlices[i].visible = true;
        for (let i = 0; i < runtime.seaSlices.length; i++) runtime.seaSlices[i].visible = true;
        if (runtime.shaftMesh) runtime.shaftMesh.visible = true;
        if (runtime.crownMesh) runtime.crownMesh.visible = true;
        if (runtime.towerMesh && runtime.towerMesh.geometry) {
            runtime.towerMesh.geometry.instanceCount = runtime.towerMesh.userData.fullCount;
        }
    }

    function warmup() {
        runtime.cfg = parseQueryConfig();
        if (!runtime.cfg.enabled) return null;
        ensureInitialized();
        if (!runtime.initialized) return null;
        const meshes = [
            runtime.skyDome,
            runtime.horizonApronMesh,
            runtime.groundShadowMesh,
            runtime.seaCushionMesh,
            runtime.towerMesh,
            runtime.crownMesh,
            runtime.shaftMesh,
            runtime.canopySlices[0],
            runtime.seaSlices[0]
        ].filter(Boolean);
        return {
            textures: [runtime.noiseTex].filter(Boolean),
            meshes
        };
    }

    function isEnabled() {
        return !!parseQueryConfig().enabled;
    }

    function getSplitPolicy() {
        const c = parseQueryConfig();
        return c.enabled ? c.splitPolicy : 'default';
    }

    function shouldDisableSplit() {
        const c = parseQueryConfig();
        return !!(c.enabled && c.splitPolicy === 'off');
    }

    function getStats() {
        const c = parseQueryConfig();
        const fogObj = (runtime.scene && runtime.scene.fog) ? runtime.scene.fog : null;
        const drawCalls = runtime.initialized
            ? (1
                + (runtime.horizonApronMesh ? 1 : 0)
                + (runtime.groundShadowMesh ? 1 : 0)
                + (runtime.seaCushionMesh ? 1 : 0)
                + runtime.canopySlices.length
                + runtime.seaSlices.length
                + (runtime.towerMesh ? 1 : 0)
                + (runtime.crownMesh ? 1 : 0)
                + (runtime.shaftMesh ? 1 : 0))
            : 0;
        return {
            enabled: c.enabled,
            initialized: runtime.initialized,
            quality: c.quality,
            splitPolicy: c.splitPolicy,
            splitDisabled: shouldDisableSplit(),
            deckMode: c.deckMode,
            canopySliceCount: runtime.canopySlices.length,
            seaSliceCount: runtime.seaSlices.length,
            towerLobeCount: runtime.towerLobes.length,
            crownLobeCount: runtime.crownLobes.length,
            patchedMaterialCount: runtime.patchedMaterialCount,
            drawCalls,
            farPlane: (typeof camera !== 'undefined' && camera) ? camera.far : DEFAULT_FAR_PLANE,
            sceneFog: fogObj ? {
                colorHex: '0x' + fogObj.color.getHexString(),
                near: fogObj.near,
                far: fogObj.far
            } : null,
            sunDir: { x: runtime.sunDir.x, y: runtime.sunDir.y, z: runtime.sunDir.z }
        };
    }

    return {
        parseQueryConfig,
        buildPeriodicCloudNoiseData,
        computeClusterSelfOcclusion,
        CLOUD_SCENE_FOG,
        QUALITY_PRESETS,
        isEnabled,
        getSplitPolicy,
        shouldDisableSplit,
        ensureInitialized,
        update,
        onApplyEnvironment,
        onMapMeshBuilt,
        onPaneRender,
        onPaneRenderEnd,
        warmup,
        getStats
    };
});
