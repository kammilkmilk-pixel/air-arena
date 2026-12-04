/**
 * Smoke: condensation AoA / fog-amount helpers (no WebGL).
 * Run: node tools/condensation-vfx-smoke.js
 */
'use strict';

global.THREE = {
    Vector3: function Vector3(x, y, z) {
        this.x = x || 0; this.y = y || 0; this.z = z || 0;
    },
    Quaternion: function Quaternion() {},
    Sphere: function Sphere() {},
    BufferGeometry: function BufferGeometry() {},
    BufferAttribute: function BufferAttribute() {},
    PlaneGeometry: function PlaneGeometry() {},
    Mesh: function Mesh() {},
    MeshBasicMaterial: function MeshBasicMaterial() {},
    CanvasTexture: function CanvasTexture() {},
    AdditiveBlending: 2,
    DoubleSide: 2
};
THREE.Vector3.prototype.set = function (x, y, z) { this.x = x; this.y = y; this.z = z; return this; };
THREE.Vector3.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
THREE.Vector3.prototype.clone = function () { return new THREE.Vector3(this.x, this.y, this.z); };
THREE.Vector3.prototype.add = function () { return this; };
THREE.Vector3.prototype.subVectors = function () { return this; };
THREE.Vector3.prototype.divideScalar = function () { return this; };
THREE.Vector3.prototype.length = function () { return 0; };
THREE.Vector3.prototype.lengthSq = function () { return 0; };
THREE.Vector3.prototype.normalize = function () { return this; };
THREE.Vector3.prototype.applyQuaternion = function () { return this; };
THREE.Vector3.prototype.dot = function () { return 1; };
THREE.Vector3.prototype.crossVectors = function () { return this; };
THREE.Vector3.prototype.multiplyScalar = function () { return this; };

global.CONFIG = {
    visuals: {
        condensation: {
            enabled: true,
            onlyDuringFlightAnim: true,
            centerWakeTurns: 12,
            centerWakeHideMargin: 0.4,
            centerWakeFeatherDist: 5,
            centerWakeTailFadeTurns: 1.2,
            centerWakeSamplesPerTurn: 32,
            vortexPts: 400,
            trailPersistMs: 2800,
            aoaFogStart: 0.55,
            aoaFogFull: 1.8
        }
    }
};

require('../js/view/condensation-vfx.js');

const C = global.AirArenaCondensation;
if (!C) {
    console.error('condensation-vfx-smoke: AirArenaCondensation missing');
    process.exit(1);
}

function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL:', msg);
        process.exit(1);
    }
}

const aligned = C.estimateAoaFromNoseVel(1);
assert(aligned < 1e-6, 'nose||vel → AoA≈0, got ' + aligned);

const ninety = C.estimateAoaFromNoseVel(0);
assert(Math.abs(ninety - Math.PI / 2) < 1e-6, 'perp → AoA≈π/2, got ' + ninety);

assert(C.fogAmount(0.0, 0.55, 1.8) === 0, 'below start → fog 0');
assert(C.fogAmount(0.55, 0.55, 1.8) === 0, 'at start → fog 0');
assert(C.fogAmount(1.8, 0.55, 1.8) === 1, 'at full → fog 1');
const mid = C.fogAmount(1.175, 0.55, 1.8);
assert(mid > 0.4 && mid < 0.7, 'mid AoA fog in (0.4,0.7), got ' + mid);

const knobs = C.cfg();
assert(knobs.enabled === true, 'cfg.enabled');
assert(knobs.onlyDuringFlightAnim === true, 'onlyDuringFlightAnim');
assert(knobs.aoaFogStart === 0.55, 'cfg.aoaFogStart');
assert(knobs.trailPersistMs >= 2000, 'trailPersistMs should cover ~1–2 turns, got ' + knobs.trailPersistMs);
assert(knobs.centerWakeTurns === 12, 'center wake must span 12 turns, got ' + knobs.centerWakeTurns);
assert(knobs.centerWakeSamplesPerTurn === 32, '32 history samples per turn, got ' + knobs.centerWakeSamplesPerTurn);
assert(knobs.vortexPts >= knobs.centerWakeTurns * knobs.centerWakeSamplesPerTurn,
    'vortexPts must cover 12 turns × samples/turn, got ' + knobs.vortexPts);
assert(knobs.centerWakeHideMargin === 0.4, 'centerWakeHideMargin, got ' + knobs.centerWakeHideMargin);
assert(knobs.centerWakeFeatherDist === 5, 'centerWakeFeatherDist, got ' + knobs.centerWakeFeatherDist);
assert(knobs.centerWakeTailFadeTurns === 1.2, 'centerWakeTailFadeTurns, got ' + knobs.centerWakeTailFadeTurns);
assert(Math.abs(knobs.tipWakeTurns - 0.55) < 1e-6, 'tip wake stays 0.55 turns, got ' + knobs.tipWakeTurns);
assert(knobs.centerWakeTurns > knobs.tipWakeTurns, 'centerWakeTurns (' + knobs.centerWakeTurns + ') must exceed shorter tipWakeTurns (' + knobs.tipWakeTurns + ')');
assert(knobs.centerWakeWidth >= 0.1 && knobs.centerWakeWidth <= 0.15, 'centerWakeWidth should stay subtle (0.10–0.15), got ' + knobs.centerWakeWidth);
assert(knobs.centerWakeOpacity >= 0.5 && knobs.centerWakeOpacity <= 0.78, 'centerWakeOpacity should stay moderate (0.50–0.78), got ' + knobs.centerWakeOpacity);
assert(knobs.tipWakeWidth <= 0.095, 'tipWakeWidth should stay delicate (<=0.095), got ' + knobs.tipWakeWidth);
assert(C.centerWakeIntensity({ stallFactor: 0, forwardSpeed: 4.16 }) === 1, 'MIL cruise (4.16 u/turn) must render center wake');
assert(C.centerWakeIntensity({ stallFactor: 0, forwardSpeed: 0.5 }) === 0, 'near-zero speed must suppress center wake');
assert(C.tipCondensationIntensity({ pullRate: 0.65, rollRate: 0, turnRate: 0, climbDeg: 18, bankDeg: 0, forwardSpeed: 3.0, stallFactor: 0 }) === 0, 'low/medium speed maneuver must NOT trigger wingtip condensation');

// Wingtip condensation maneuver gating checks
assert(typeof C.tipCondensationIntensity === 'function', 'tipCondensationIntensity exported');
assert(C.tipCondensationIntensity({ pullRate: 0, rollRate: 0, turnRate: 0, climbDeg: 0, bankDeg: 0, speed: 20 }) === 0,
    'straight & level cruise must have 0 wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0.12, rollRate: 0.10, turnRate: 0.10, climbDeg: 8, bankDeg: 10, speed: 20 }) === 0,
    'gentle climb/turn must have 0 wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: -0.35, rollRate: 0, turnRate: 0, climbDeg: -15, bankDeg: 0, speed: 25 }) === 0,
    'push-over dive must have 0 wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0.8, rollRate: 0.8, turnRate: 0, climbDeg: 40, bankDeg: 45, speed: 0.5 }) === 0,
    'near-zero speed / stall must suppress wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0.65, rollRate: 0, turnRate: 0, climbDeg: 18, bankDeg: 0, speed: 20 }) > 0.9,
    'high-G pull-up must strongly trigger wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0.05, rollRate: 0, turnRate: 0, climbDeg: 38, bankDeg: 0, speed: 20 }) > 0.7,
    'steep climb attitude must trigger wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0, rollRate: 0.60, turnRate: 0, climbDeg: 0, bankDeg: 35, speed: 20 }) > 0.9,
    'hard roll must strongly trigger wingtip condensation');
assert(C.tipCondensationIntensity({ pullRate: 0, rollRate: 0.05, turnRate: 0.60, climbDeg: 0, bankDeg: 38, speed: 20 }) > 0.7,
    'hard banked turn must trigger wingtip condensation');

assert(typeof C.wakeHeadAlpha === 'function', 'wakeHeadAlpha exported');
assert(typeof C.wakeTailAlpha === 'function', 'wakeTailAlpha exported');
assert(typeof C.centerWakeHideDistance === 'function', 'centerWakeHideDistance exported');

const hide = 3.14;
const feather = 5;
assert(C.wakeHeadAlpha(0, hide, feather) === 0, 'inside afterburner gap → alpha 0');
assert(C.wakeHeadAlpha(hide - 0.01, hide, feather) === 0, 'just inside flame tip → alpha 0');
assert(C.wakeHeadAlpha(hide, hide, feather) === 0, 'gap end / feather start → alpha 0 (no hard cut)');
const midFeather = C.wakeHeadAlpha(hide + feather * 0.5, hide, feather);
assert(midFeather > 0.45 && midFeather < 0.55, 'smoothstep mid-feather ≈ 0.5, got ' + midFeather);
const quarter = C.wakeHeadAlpha(hide + feather * 0.25, hide, feather);
assert(quarter > 0.10 && quarter < 0.22, 'first quarter of 羽化 is a soft taper, got ' + quarter);
assert(C.wakeHeadAlpha(hide + feather, hide, feather) === 1, 'past feather → full alpha');
assert(C.wakeHeadAlpha(hide + feather + 4, hide, feather) === 1, 'well down the trail → full');
assert(C.cfg().centerWakeHideMargin === 0.4, 'hide margin unchanged');

assert(C.wakeTailAlpha(0, 0.1) === 1, 'newest samples are not tail-faded');
assert(C.wakeTailAlpha(0.85, 0.1) === 1, 'before last 10% still full');
assert(C.wakeTailAlpha(1, 0.1) === 0, 'oldest tip is transparent');
const tailMid = C.wakeTailAlpha(0.95, 0.1);
assert(tailMid > 0 && tailMid < 1, 'last 10% is a soft tail fade, got ' + tailMid);

const hideAb = C.centerWakeHideDistance({
    wrapper: { userData: { exhaust: { group: { scale: { z: 1.125 }, position: { z: -0.49 } } } } }
});
assert(Math.abs(hideAb - (0.49 + 2.0 * 1.125 + 0.4)) < 1e-6, 'AB hide = nozzle + flame*scaleZ + margin, got ' + hideAb);
const hideFallback = C.centerWakeHideDistance(null);
assert(Math.abs(hideFallback - (0.49 + 2.0 * 1.0 + 0.4)) < 1e-6, 'no exhaust → scaleZ 1 fallback, got ' + hideFallback);

const condSrc = require('fs').readFileSync(require('path').join(__dirname, '../js/view/condensation-vfx.js'), 'utf8');
assert(/hideDist/.test(condSrc) && /featherDist/.test(condSrc), 'center ribbon passes hide/feather opts');
assert(/hideWakesInSplit:\s*false/.test(require('fs').readFileSync(require('path').join(__dirname, '../js/core/config.js'), 'utf8')),
    'config hideWakesInSplit defaults false so MultiView shows condensation wakes');
assert(/hideWakesForSplit = splitView && !isReplay && hideWakesInSplitCfg/.test(condSrc),
    'split hide is opt-in via CONFIG; ACMI replay must not inherit the split hide');
assert(/GameContext.isReplayMode && GameContext.isReplayMode\(\)/.test(condSrc),
    'replay detection uses GameContext.isReplayMode');
assert(/centerWakeTurns: 12/.test(require('fs').readFileSync(require('path').join(__dirname, '../js/core/config.js'), 'utf8')),
    'config centerWakeTurns is 12');
assert(typeof C.prebakeWakeCaches === 'function', 'exposes prebakeWakeCaches');
assert(typeof C.prebakeWakeCachesAsync === 'function', 'exposes prebakeWakeCachesAsync');
assert(typeof C.prebakeRecentWakeCaches === 'function', 'exposes prebakeRecentWakeCaches');
assert(/function prebakeWakeCaches/.test(condSrc) && /function getTurnWakeCache/.test(condSrc),
    'prebakeWakeCaches eagerly fills _condWakeCache via getTurnWakeCache');

console.log('condensation-vfx-smoke: PASS');
