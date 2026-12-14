// ============================================================================
// base-flags.js — Capture-the-Flag (Base Flags) Mode + Aircraft Landing/Rearm
//                 + Dual Base-End AAA Autocannon Defense (Weakened Aim)
// Standalone zero-Three-dependency core logic module.
// ============================================================================
(function initBaseFlags(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaBaseFlags = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const GAME_RULES = Object.freeze(['standard', 'base-flags']);
    const BASE_FLAGS_MAX_TURNS = 300;

    const AAA_CONFIG = Object.freeze({
        range: 125,
        maxAlt: 95,
        roundsPerTurn: 14,
        // Slightly reduced damage per hit (-25%), mandatory fire-1-turn / pause-1-turn cycle,
        // and manual hand-cranked turret slew capped at 15 deg/turn!
        damagePerHit: 6,
        maxHitsPerGunPerTurn: 4,
        fireOneCoolOne: true,
        slewMaxDegPerTurn: 15,
        fireAlignMaxDeg: 12,
        // Accurate lead tracking & tight autocannon cone once turret barrel catches up.
        leadFactor: 0.95,
        spreadRad: 0.024, // ~1.38 deg tight flak cone
        hitRadius: 2.0,
        muzzleHeight: 2.4,
        muzzleSpeed: 195
    });

    function defaultAaaAimDir(faction) {
        const zDir = String(faction || '').toLowerCase() === 'blue' ? -1 : 1;
        const elev = 25 * Math.PI / 180;
        return { x: 0, y: Math.sin(elev), z: zDir * Math.cos(elev) };
    }

    function normVec3(v, fallback) {
        const x = Number(v && v.x) || 0;
        const y = Number(v && v.y) || 0;
        const z = Number(v && v.z) || 0;
        const l = Math.hypot(x, y, z);
        if (l > 1e-6) return { x: x / l, y: y / l, z: z / l };
        return fallback ? { x: fallback.x, y: fallback.y, z: fallback.z } : { x: 0, y: 0.4226, z: 0.9063 };
    }

    /**
     * Slew unit vector `cur` toward unit vector `dst` by at most `maxRad` radians (spherical lerp).
     */
    function slewUnitVec3(cur, dst, maxRad) {
        const c = normVec3(cur);
        const d = normVec3(dst, c);
        const dot = Math.max(-1, Math.min(1, c.x * d.x + c.y * d.y + c.z * d.z));
        const ang = Math.acos(dot);
        if (!Number.isFinite(ang) || ang <= 1e-6 || maxRad >= ang) {
            return { dir: d, movedRad: Number.isFinite(ang) ? ang : 0, remainingRad: 0 };
        }
        if (maxRad <= 0) {
            return { dir: c, movedRad: 0, remainingRad: ang };
        }
        if (ang > Math.PI - 1e-4) {
            // Exact antipodal: rotate around an orthogonal axis (prefer horizontal turn)
            let ax = -c.z, ay = 0, az = c.x;
            const al = Math.hypot(ax, ay, az);
            if (al < 1e-4) { ax = 1; ay = 0; az = 0; }
            else { ax /= al; az /= al; }
            const cs = Math.cos(maxRad);
            const sn = Math.sin(maxRad);
            return {
                dir: normVec3({ x: c.x * cs + ax * sn, y: c.y * cs + ay * sn, z: c.z * cs + az * sn }, c),
                movedRad: maxRad,
                remainingRad: ang - maxRad
            };
        }
        const t = maxRad / ang;
        const sinA = Math.sin(ang);
        const w0 = Math.sin((1 - t) * ang) / sinA;
        const w1 = Math.sin(t * ang) / sinA;
        return {
            dir: normVec3({ x: c.x * w0 + d.x * w1, y: c.y * w0 + d.y * w1, z: c.z * w0 + d.z * w1 }, c),
            movedRad: maxRad,
            remainingRad: ang - maxRad
        };
    }

    function getAaaGunHeatConfig() {
        const gun = (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.weapons && CONFIG.weapons.gun)
            ? CONFIG.weapons.gun : {};
        return {
            heatPerShot: Number.isFinite(Number(gun.heatPerShot)) ? Number(gun.heatPerShot) : 0.3,
            coolPerTurn: Number.isFinite(Number(gun.coolPerTurn)) ? Number(gun.coolPerTurn) : 0.4,
            overheatAt: Number.isFinite(Number(gun.overheatAt)) ? Number(gun.overheatAt) : 1.0
        };
    }

    function isAaaOverheated(aaa) {
        if (AAA_CONFIG.fireOneCoolOne && Number(aaa && aaa.cooldownTurns) > 0) {
            return true;
        }
        const cfg = getAaaGunHeatConfig();
        return Math.max(0, Math.min(1, Number(aaa && aaa.gunHeat) || 0)) >= cfg.overheatAt - 1e-6;
    }

    function settleAaaGunHeat(aaa, fired) {
        if (!aaa) return 0;
        if (AAA_CONFIG.fireOneCoolOne) {
            if (fired) {
                aaa.cooldownTurns = 1;
                aaa.gunHeat = 1;
                return aaa.gunHeat;
            }
            const nextCd = Math.max(0, (Number(aaa.cooldownTurns) || 0) - 1);
            aaa.cooldownTurns = nextCd;
            aaa.gunHeat = nextCd > 0 ? 1 : 0;
            return aaa.gunHeat;
        }
        const cfg = getAaaGunHeatConfig();
        let next = Math.max(0, Math.min(1, Number(aaa.gunHeat) || 0));
        if (fired) next += cfg.heatPerShot;
        else next -= cfg.coolPerTurn;
        aaa.gunHeat = Number(Math.max(0, Math.min(1, next)).toFixed(4));
        return aaa.gunHeat;
    }

    const LANDING_CONFIG = Object.freeze({
        touchdownBandY: 2.4,
        checkpointRadius: 30,
        runwayPadMargin: 6,
        maxDiveForwardY: -0.62,
        minUpY: 0.38,
        maxTouchdownThrottle: 3.6,
        assistRange: 175,
        assistMaxAlt: 65,
        takeoffGraceSteps: 36,
        parkedY: 0.65
    });

    const ASSET_LOSS_VALUES = Object.freeze({
        aircraft: 100,
        flag: 60,
        radar: 50,
        depot: 50,
        aaa: 40,
        bunker: 40,
        default: 40
    });

    function sanitizeGameRule(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (s === 'base-flags' || s === 'ctf' || s === 'flags' || s === 'flag') return 'base-flags';
        return 'standard';
    }

    function getMaxTurnsForRule(gameRuleOrCfg, defaultMax) {
        const isCtf = (typeof gameRuleOrCfg === 'string')
            ? sanitizeGameRule(gameRuleOrCfg) === 'base-flags'
            : isBaseFlagsMode(gameRuleOrCfg);
        if (isCtf) return BASE_FLAGS_MAX_TURNS;
        const n = Number(defaultMax);
        return Number.isFinite(n) && n > 0 ? n : 150;
    }

    /**
     * Compute combined aircraft + ground-facility asset losses for Red and Blue.
     * Used whenever a match ends without complete victory (time limit or mutual destruction).
     */
    function computeAssetLossSummary(opts = {}) {
        const teamsMap = opts.teams || null;
        const activeIds = Array.isArray(opts.activeIds)
            ? opts.activeIds
            : (teamsMap ? Object.keys(teamsMap).filter((id) => teamsMap[id] && teamsMap[id].matchActive !== false) : []);
        const gts = Array.isArray(opts.groundTargets) ? opts.groundTargets : [];
        const defaultAcMaxHp = Number.isFinite(Number(opts.aircraftMaxHp)) ? Number(opts.aircraftMaxHp) : 100;

        const makeSide = () => ({
            aircraftTotal: 0,
            aircraftLost: 0,
            aircraftLossScore: 0,
            aircraftHpLost: 0,
            groundTotal: 0,
            groundLost: 0,
            flagsLost: 0,
            groundLossScore: 0,
            groundHpLost: 0,
            totalLoss: 0,
            totalHpLost: 0
        });
        const out = { red: makeSide(), blue: makeSide() };

        for (let i = 0; i < activeIds.length; i++) {
            const id = activeIds[i];
            const t = teamsMap && teamsMap[id];
            if (!t || t.matchActive === false) continue;
            const fac = teamFaction(id) || (t.faction ? String(t.faction).toLowerCase() : null);
            if (fac !== 'red' && fac !== 'blue') continue;
            const s = out[fac];
            s.aircraftTotal += 1;
            const maxHp = Number.isFinite(Number(t.maxHp)) && Number(t.maxHp) > 0 ? Number(t.maxHp) : defaultAcMaxHp;
            const destroyed = !!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0));
            if (destroyed) {
                s.aircraftLost += 1;
                s.aircraftLossScore += ASSET_LOSS_VALUES.aircraft;
                s.aircraftHpLost += maxHp;
            } else if (typeof t.hp === 'number') {
                s.aircraftHpLost += Math.max(0, maxHp - Math.max(0, t.hp));
            }
        }

        for (let i = 0; i < gts.length; i++) {
            const gt = gts[i];
            if (!gt) continue;
            const fac = String(gt.faction || '').toLowerCase();
            if (fac !== 'red' && fac !== 'blue') continue;
            const s = out[fac];
            s.groundTotal += 1;
            const kind = String(gt.kind || 'default').toLowerCase();
            const val = ASSET_LOSS_VALUES[kind] != null ? ASSET_LOSS_VALUES[kind] : ASSET_LOSS_VALUES.default;
            const hpMax = Number.isFinite(Number(gt.hpMax)) && Number(gt.hpMax) > 0
                ? Number(gt.hpMax)
                : (Number.isFinite(Number(gt.hp)) && Number(gt.hp) > 0 ? Number(gt.hp) : 50);
            const destroyed = !!(gt.destroyed || (typeof gt.hp === 'number' && gt.hp <= 0));
            if (destroyed) {
                s.groundLost += 1;
                if (kind === 'flag') s.flagsLost += 1;
                s.groundLossScore += val;
                s.groundHpLost += hpMax;
            } else if (typeof gt.hp === 'number') {
                s.groundHpLost += Math.max(0, hpMax - Math.max(0, gt.hp));
            }
        }

        for (const fac of ['red', 'blue']) {
            const s = out[fac];
            s.aircraftHpLost = Math.round(s.aircraftHpLost);
            s.groundHpLost = Math.round(s.groundHpLost);
            s.totalLoss = s.aircraftLossScore + s.groundLossScore;
            s.totalHpLost = s.aircraftHpLost + s.groundHpLost;
        }
        return out;
    }

    /**
     * Settle non-complete-victory matches by comparing total asset losses (aircraft + ground facilities).
     * The faction with HIGHER asset loss loses; ties fall back to cumulative HP damage taken.
     */
    function evaluateAssetLossWinner(opts = {}) {
        const summary = computeAssetLossSummary(opts);
        const r = summary.red;
        const b = summary.blue;
        const prefix = opts.contextLabel ? `${opts.contextLabel} · ` : '';

        let winnerFaction = 'draw';
        let decidedBy = 'draw';
        if (r.totalLoss !== b.totalLoss) {
            winnerFaction = r.totalLoss < b.totalLoss ? 'red' : 'blue';
            decidedBy = 'asset_loss';
        } else if (r.totalHpLost !== b.totalHpLost) {
            winnerFaction = r.totalHpLost < b.totalHpLost ? 'red' : 'blue';
            decidedBy = 'hp_damage';
        }

        const countsPart = `戰機損 ${r.aircraftLost}:${b.aircraftLost} / 地面損 ${r.groundLost}:${b.groundLost}`;
        const hpTiePart = decidedBy === 'hp_damage' ? ` · 累計受損 紅 ${r.totalHpLost} : 藍 ${b.totalHpLost}` : '';
        const detailLine = `資產戰損 紅 ${r.totalLoss} : 藍 ${b.totalLoss}（${countsPart}${hpTiePart}）`;

        let winnerText;
        if (winnerFaction === 'red') {
            winnerText = `RED TEAM 勝利 (${prefix}資產戰損 紅 ${r.totalLoss}:${b.totalLoss})`;
        } else if (winnerFaction === 'blue') {
            winnerText = `BLUE TEAM 勝利 (${prefix}資產戰損 紅 ${r.totalLoss}:${b.totalLoss})`;
        } else {
            winnerText = `DRAW (${prefix}資產戰損平手 ${r.totalLoss}:${b.totalLoss})`;
        }

        return {
            winnerFaction,
            winnerText,
            detailLine,
            decidedBy,
            red: r,
            blue: b
        };
    }

    function evaluateTimeLimitWinner(groundTargets, maxTurns, opts = {}) {
        const cap = Number(maxTurns) || BASE_FLAGS_MAX_TURNS;
        const res = evaluateAssetLossWinner({
            teams: opts && opts.teams,
            activeIds: opts && opts.activeIds,
            groundTargets,
            maxTurns: cap,
            contextLabel: `回合上限 ${cap}`
        });
        return res.winnerText;
    }

    function isBaseFlagsMode(matchCfg) {
        if (matchCfg && typeof matchCfg === 'object') {
            return sanitizeGameRule(matchCfg.gameRule) === 'base-flags';
        }
        if (typeof GameContext !== 'undefined' && typeof GameContext.getMatchConfig === 'function') {
            const cfg = GameContext.getMatchConfig();
            return sanitizeGameRule(cfg && cfg.gameRule) === 'base-flags';
        }
        return false;
    }

    function teamFaction(teamId) {
        const s = String(teamId || '').toLowerCase();
        if (s.startsWith('blue')) return 'blue';
        if (s.startsWith('red')) return 'red';
        return null;
    }

    /**
     * Resolve runways (each with 3 checkpoints: West end, Middle, East end) for the active map.
     * Uses explicit mapDoc.runways (e.g. nyc_theater.json) or synthesizes symmetric fallback runways.
     */
    function getRunwaysForMap(mapDoc) {
        if (mapDoc && Array.isArray(mapDoc.runways) && mapDoc.runways.length >= 2) {
            return mapDoc.runways.map((r) => ({
                id: String(r.id || `runway_${r.faction || 'neutral'}`),
                faction: String(r.faction || 'neutral').toLowerCase(),
                name: String(r.name || '基地跑道'),
                x: Number(r.x) || 0,
                y: Number(r.y) || 0.35,
                z: Number(r.z) || 0,
                halfW: Number(r.halfW) || 84,
                halfD: Number(r.halfD) || 18,
                headingYaw: Number.isFinite(Number(r.headingYaw)) ? Number(r.headingYaw) : (String(r.faction).toLowerCase() === 'blue' ? Math.PI : 0),
                checkpoints: Array.isArray(r.checkpoints) ? r.checkpoints.map((cp) => Object.assign({}, cp)) : []
            }));
        }
        const env = (mapDoc && (mapDoc.envelope || mapDoc.ground)) || {};
        const cx = Number.isFinite(Number(env.centerX)) ? Number(env.centerX) : 10;
        const cz = Number.isFinite(Number(env.centerZ)) ? Number(env.centerZ) : 0;
        const softR = (Number(env.diameter) || 1000) * 0.5 - (Number(env.softMargin) || 360);
        const zOff = Math.max(95, Math.min(255, Math.round(softR * 0.78)));
        const span = 62;
        return [
            {
                id: 'runway_red',
                faction: 'red',
                name: '紅方基地跑道',
                x: cx, y: 0.35, z: cz - zOff,
                halfW: span + 14, halfD: 18,
                headingYaw: 0,
                checkpoints: [
                    { id: 'flag_red_w', name: '紅方西端旗幟', x: cx - span, y: 0, z: cz - zOff, radius: 11, hp: 50, kind: 'flag', faction: 'red' },
                    { id: 'flag_red_c', name: '紅方中段旗幟', x: cx,        y: 0, z: cz - zOff, radius: 11, hp: 50, kind: 'flag', faction: 'red' },
                    { id: 'flag_red_e', name: '紅方東端旗幟', x: cx + span, y: 0, z: cz - zOff, radius: 11, hp: 50, kind: 'flag', faction: 'red' }
                ]
            },
            {
                id: 'runway_blue',
                faction: 'blue',
                name: '藍方基地跑道',
                x: cx, y: 0.35, z: cz + zOff,
                halfW: span + 14, halfD: 18,
                headingYaw: Math.PI,
                checkpoints: [
                    { id: 'flag_blue_w', name: '藍方西端旗幟', x: cx - span, y: 0, z: cz + zOff, radius: 11, hp: 50, kind: 'flag', faction: 'blue' },
                    { id: 'flag_blue_c', name: '藍方中段旗幟', x: cx,        y: 0, z: cz + zOff, radius: 11, hp: 50, kind: 'flag', faction: 'blue' },
                    { id: 'flag_blue_e', name: '藍方東端旗幟', x: cx + span, y: 0, z: cz + zOff, radius: 11, hp: 50, kind: 'flag', faction: 'blue' }
                ]
            }
        ];
    }

    function buildBaseFlagTargets(mapDoc) {
        const runways = getRunwaysForMap(mapDoc);
        const out = [];
        runways.forEach((rwy) => {
            (rwy.checkpoints || []).forEach((cp, idx) => {
                out.push({
                    id: String(cp.id || `flag_${rwy.faction}_${idx}`),
                    name: String(cp.name || `${rwy.faction} 檢查點 ${idx + 1}`),
                    x: Number(cp.x) || rwy.x,
                    y: Number(cp.y) || 0,
                    z: Number(cp.z) || rwy.z,
                    radius: Math.max(6, Number(cp.radius) || 11),
                    hp: Math.max(20, Number(cp.hp) || 50),
                    kind: 'flag',
                    faction: String(cp.faction || rwy.faction || 'neutral').toLowerCase()
                });
            });
        });
        return out;
    }

    /**
     * Merge map groundTargets with the 6 runway checkpoints when gameRule === 'base-flags'.
     */
    function buildCombinedGroundTargets(mapDoc, gameRule) {
        const base = (mapDoc && Array.isArray(mapDoc.groundTargets))
            ? mapDoc.groundTargets.map((g) => Object.assign({}, g))
            : [];
        if (sanitizeGameRule(gameRule) !== 'base-flags') return base;
        const flags = buildBaseFlagTargets(mapDoc);
        const existingIds = new Set(base.map((g) => g && g.id));
        flags.forEach((f) => {
            if (!existingIds.has(f.id)) base.push(f);
        });
        return base;
    }

    /**
     * Compute aircraft spawn spots directly above each team's own military base runway.
     * All spawn headings are rotated right by 90° (yaw -= Math.PI / 2, aligning with E-W runways).
     * 4v4 forms a stacked 2-tier High/Low two-row formation (Element 1 low row, Element 2 high row +14m).
     */
    function computeBaseSpawnSpots(opts = {}) {
        const mapDoc = opts.mapDoc || null;
        const mode = String(opts.mode || '2v2').toLowerCase();
        const alt = Math.max(28, Math.min(92, Number(opts.altitude) || 52));
        const runways = getRunwaysForMap(mapDoc);
        const redRwy = runways.find((r) => r.faction === 'red') || runways[0];
        const blueRwy = runways.find((r) => r.faction === 'blue') || runways[1] || runways[0];

        const rx = redRwy ? redRwy.x : 10;
        const rz = redRwy ? redRwy.z : -255;
        const bx = blueRwy ? blueRwy.x : 10;
        const bz = blueRwy ? blueRwy.z : 255;

        // Base heading toward opposing base, then rotated RIGHT 90° (-Math.PI / 2 in Y-up Three.js).
        const baseRedYaw = bz >= rz ? 0 : Math.PI;
        const baseBlueYaw = bz >= rz ? Math.PI : 0;
        const redYaw = baseRedYaw - Math.PI / 2;   // -Math.PI/2 (-X, West along Red runway)
        const blueYaw = baseBlueYaw - Math.PI / 2; // +Math.PI/2 (+X, East along Blue runway)

        const placeRel = (ox, oz, yaw, along, right, y) => {
            const fx = Math.sin(yaw);
            const fz = Math.cos(yaw);
            // Right vector in Y-up Three.js = fwd × up = (-fz, 0, fx)
            const rvx = -fz;
            const rvz = fx;
            return {
                x: Number((ox + fx * along + rvx * right).toFixed(2)),
                y,
                z: Number((oz + fz * along + rvz * right).toFixed(2)),
                yaw
            };
        };

        const lowAlt = alt >= 78 ? Math.max(28, alt - 14) : alt;
        const highAlt = Math.min(92, lowAlt + 14);

        if (mode === '4v4') {
            // 4-ship stacked High/Low two-row formation tightly centered over the airport runway (width 28m -> right ±7m)
            return {
                red:   placeRel(rx, rz, redYaw,   14, -7, lowAlt),
                red2:  placeRel(rx, rz, redYaw,    8,  7, lowAlt),
                red3:  placeRel(rx, rz, redYaw,   -6, -7, highAlt),
                red4:  placeRel(rx, rz, redYaw,  -12,  7, highAlt),
                blue:  placeRel(bx, bz, blueYaw,  14, -7, lowAlt),
                blue2: placeRel(bx, bz, blueYaw,   8,  7, lowAlt),
                blue3: placeRel(bx, bz, blueYaw,  -6, -7, highAlt),
                blue4: placeRel(bx, bz, blueYaw, -12,  7, highAlt)
            };
        }
        if (mode === '3v3') {
            return {
                red:   placeRel(rx, rz, redYaw,   10,  0, alt),
                red2:  placeRel(rx, rz, redYaw,   -2,  8, alt),
                red3:  placeRel(rx, rz, redYaw,   -2, -8, alt),
                red4:  placeRel(rx, rz, redYaw,  -12,  7, highAlt),
                blue:  placeRel(bx, bz, blueYaw,  10,  0, alt),
                blue2: placeRel(bx, bz, blueYaw,  -2,  8, alt),
                blue3: placeRel(bx, bz, blueYaw,  -2, -8, alt),
                blue4: placeRel(bx, bz, blueYaw, -12,  7, highAlt)
            };
        }
        // 1v1 / 2v2: centered right over the airport runway strip
        return {
            red:   placeRel(rx, rz, redYaw,    8, -6, alt),
            red2:  placeRel(rx, rz, redYaw,   -4,  6, alt),
            red3:  placeRel(rx, rz, redYaw,   -8, -6, highAlt),
            red4:  placeRel(rx, rz, redYaw,  -14,  6, highAlt),
            blue:  placeRel(bx, bz, blueYaw,   8, -6, alt),
            blue2: placeRel(bx, bz, blueYaw,  -4,  6, alt),
            blue3: placeRel(bx, bz, blueYaw,  -8, -6, highAlt),
            blue4: placeRel(bx, bz, blueYaw, -14,  6, highAlt)
        };
    }

    /**
     * Find a living friendly runway checkpoint under pos (within checkpointRadius OR on the friendly runway while >= 1 flag lives).
     */
    function findFriendlyCheckpointAt(pos, faction, groundTargets, runways) {
        if (!pos || !faction) return null;
        const fac = String(faction).toLowerCase();
        const px = Number(pos.x) || 0;
        const pz = Number(pos.z) || 0;

        const flags = (Array.isArray(groundTargets) ? groundTargets : []).filter((gt) =>
            gt && gt.kind === 'flag' && !gt.destroyed && (gt.hp == null || gt.hp > 0) &&
            String(gt.faction || '').toLowerCase() === fac
        );
        if (!flags.length) return null;

        let nearest = null;
        let nearestD = Infinity;
        for (let i = 0; i < flags.length; i++) {
            const f = flags[i];
            const d = Math.hypot(px - (Number(f.x) || 0), pz - (Number(f.z) || 0));
            if (d < nearestD) {
                nearestD = d;
                nearest = f;
            }
        }
        if (nearest && nearestD <= LANDING_CONFIG.checkpointRadius) {
            return { checkpoint: nearest, distXZ: nearestD, onPad: true };
        }

        // Also allow touching down anywhere along the friendly runway strip if at least 1 friendly flag is alive.
        const rwy = (Array.isArray(runways) ? runways : []).find((r) => String(r.faction || '').toLowerCase() === fac);
        if (rwy && nearest) {
            const dx = Math.abs(px - rwy.x);
            const dz = Math.abs(pz - rwy.z);
            if (dx <= rwy.halfW + LANDING_CONFIG.runwayPadMargin && dz <= rwy.halfD + LANDING_CONFIG.runwayPadMargin) {
                return { checkpoint: nearest, distXZ: nearestD, onPad: true };
            }
        }
        return null;
    }

    /**
     * Evaluate whether low-altitude ground contact counts as a safe runway landing instead of a ground crash.
     */
    function evaluateLandingTouchdown(pos, attitude = {}, team = {}, opts = {}) {
        if (!pos) return { ok: false, reason: 'no_pos' };
        const minH = Number.isFinite(Number(opts.minH)) ? Number(opts.minH) : 0.5;
        const y = Number(pos.y);
        if (!Number.isFinite(y) || y > minH + LANDING_CONFIG.touchdownBandY) {
            return { ok: false, reason: 'too_high' };
        }
        const fac = teamFaction(opts.teamId || team.id) || (team.faction ? String(team.faction).toLowerCase() : null);
        if (!fac) return { ok: false, reason: 'no_faction' };

        const hit = findFriendlyCheckpointAt(pos, fac, opts.groundTargets, opts.runways);
        if (!hit) return { ok: false, reason: 'off_friendly_checkpoint' };

        const fwdY = Number.isFinite(Number(attitude.forwardY)) ? Number(attitude.forwardY) : 0;
        const upY = Number.isFinite(Number(attitude.upY)) ? Number(attitude.upY) : 1;
        const throttle = Number.isFinite(Number(opts.throttle)) ? Number(opts.throttle) : (Number(team.throttle) || 2);
        const landingArmed = !!(opts.landingArmed || team.landingArmed);

        const maxDive = landingArmed ? -0.74 : LANDING_CONFIG.maxDiveForwardY;
        if (fwdY < maxDive) return { ok: false, reason: 'steep_dive' };
        if (upY < LANDING_CONFIG.minUpY) return { ok: false, reason: 'inverted' };
        if (!landingArmed && throttle > LANDING_CONFIG.maxTouchdownThrottle) return { ok: false, reason: 'too_fast' };

        return {
            ok: true,
            checkpoint: hit.checkpoint,
            distXZ: hit.distXZ
        };
    }

    /**
     * Check if aircraft is close enough to a living friendly checkpoint to offer HUD Landing Assist.
     */
    function findNearestFriendlyCheckpoint(pos, faction, groundTargets) {
        if (!pos || !faction) return null;
        const fac = String(faction).toLowerCase();
        const px = Number(pos.x) || 0;
        const pz = Number(pos.z) || 0;
        const flags = (Array.isArray(groundTargets) ? groundTargets : []).filter((gt) =>
            gt && gt.kind === 'flag' && !gt.destroyed && (gt.hp == null || gt.hp > 0) &&
            String(gt.faction || '').toLowerCase() === fac
        );
        let best = null;
        let bestD = Infinity;
        for (let i = 0; i < flags.length; i++) {
            const f = flags[i];
            const d = Math.hypot(px - (Number(f.x) || 0), pz - (Number(f.z) || 0));
            if (d < bestD) {
                bestD = d;
                best = f;
            }
        }
        return best ? { checkpoint: best, distXZ: bestD } : null;
    }

    /**
     * Compute gentle glide-slope controls toward the nearest living friendly checkpoint for Landing Assist.
     */
    function computeLandingAssistStick(pos, fwd, checkpoint) {
        if (!pos || !fwd || !checkpoint) return null;
        const dx = (Number(checkpoint.x) || 0) - (Number(pos.x) || 0);
        const dz = (Number(checkpoint.z) || 0) - (Number(pos.z) || 0);
        const distXZ = Math.hypot(dx, dz);
        const fx = Number(fwd.x) || 0;
        const fz = Number(fwd.z) || 1;
        const fl = Math.hypot(fx, fz) || 1;

        // Horizontal cross: positive = target to left (+joyX), negative = right (-joyX)
        const cross = distXZ > 0.5 ? (fz * dx - fx * dz) / (fl * distXZ) : 0;
        const dot = distXZ > 0.5 ? (fx * dx + fz * dz) / (fl * distXZ) : 1;
        let joyX = Math.max(-0.75, Math.min(0.75, cross * 1.35));
        if (dot < -0.15 && Math.abs(joyX) < 0.45) {
            joyX = cross >= 0 ? 0.65 : -0.65;
        }

        const alt = Math.max(0, Number(pos.y) || 0);
        const targetAlt = distXZ < 35 ? 0.5 : Math.min(24, distXZ * 0.18);
        const altErr = targetAlt - alt;
        // Negative joyY pitches nose down; positive pitches nose up.
        // Smooth steep glide when high above runway, gentle flare near tarmac.
        const maxDown = alt > 14 ? -0.58 : -0.26;
        const joyY = Math.max(maxDown, Math.min(0.24, altErr * 0.032));
        const throttle = alt > 18 ? 2.2 : 1.5;

        return {
            joyX: Number(joyX.toFixed(2)),
            joyY: Number(joyY.toFixed(2)),
            throttle,
            roll: Number((joyX * (Math.PI / 8)).toFixed(3)),
            distXZ: Math.round(distXZ)
        };
    }

    /**
     * Count living vs total runway checkpoints (flags) per faction.
     */
    function countFlagsByFaction(groundTargets) {
        const list = Array.isArray(groundTargets) ? groundTargets : [];
        const res = { redAlive: 0, redTotal: 0, blueAlive: 0, blueTotal: 0 };
        for (let i = 0; i < list.length; i++) {
            const gt = list[i];
            if (!gt || gt.kind !== 'flag') continue;
            const fac = String(gt.faction || '').toLowerCase();
            const alive = !gt.destroyed && (gt.hp == null || gt.hp > 0);
            if (fac === 'red') {
                res.redTotal++;
                if (alive) res.redAlive++;
            } else if (fac === 'blue') {
                res.blueTotal++;
                if (alive) res.blueAlive++;
            }
        }
        return res;
    }

    /**
     * Evaluate 3-checkpoint destruction defeat rule.
     */
    function evaluateFlagVictory(groundTargets) {
        const counts = countFlagsByFaction(groundTargets);
        const redLost = counts.redTotal > 0 && counts.redAlive === 0;
        const blueLost = counts.blueTotal > 0 && counts.blueAlive === 0;
        if (!redLost && !blueLost) {
            return Object.assign({ gameOver: false, winner: null, reason: null }, counts);
        }
        if (redLost && blueLost) {
            return Object.assign({ gameOver: true, winner: 'DRAW (雙方基地旗幟全毀)', reason: 'flags_draw' }, counts);
        }
        if (redLost) {
            return Object.assign({ gameOver: true, winner: 'BLUE TEAM 勝利 (紅方基地 3 旗全毀)', reason: 'red_flags_destroyed' }, counts);
        }
        return Object.assign({ gameOver: true, winner: 'RED TEAM 勝利 (藍方基地 3 旗全毀)', reason: 'blue_flags_destroyed' }, counts);
    }

    /**
     * Deterministic lightweight hash PRNG in [0, 1) for AAA spread.
     */
    function seededRand01(seed) {
        let x = (seed | 0) ^ 0x9e3779b9;
        x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
        x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
        return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
    }

    /**
     * Plan & resolve weakened-aim AAA autocannon bursts from all living `kind === 'aaa'` emplacements for one turn.
     *
     * @param {object} opts
     *   - turnNo: number
     *   - stepsPerTurn: number (default 100)
     *   - groundTargets: array of ground targets
     *   - aircrafts: array of { id, faction, alive, samplePos(ratio) -> {x,y,z} }
     *   - isLosBlocked?: (origin, targetPos) => boolean
     */
    function planAaaFireForTurn(opts = {}) {
        const turnNo = Number(opts.turnNo) || 1;
        const steps = Math.max(10, Number(opts.stepsPerTurn) || 100);
        const gts = Array.isArray(opts.groundTargets) ? opts.groundTargets : [];
        const acs = Array.isArray(opts.aircrafts) ? opts.aircrafts : [];
        const isLosBlocked = typeof opts.isLosBlocked === 'function' ? opts.isLosBlocked : null;

        const aaas = gts.filter((g) => g && g.kind === 'aaa' && !g.destroyed && (g.hp == null || g.hp > 0));
        const shots = [];
        const hitsByTeam = {};
        const aaaHeatById = {};
        const aaaAimDirById = {};
        const maxSlewRad = (Number(AAA_CONFIG.slewMaxDegPerTurn) || 15) * Math.PI / 180;
        const fireAlignMaxRad = (Number(AAA_CONFIG.fireAlignMaxDeg) || 12) * Math.PI / 180;

        for (let ai = 0; ai < aaas.length; ai++) {
            const aaa = aaas[ai];
            const aaaFac = String(aaa.faction || '').toLowerCase();
            if (!aaaFac) continue;

            let curDir = aaa.aimDir ? normVec3(aaa.aimDir, defaultAaaAimDir(aaaFac)) : defaultAaaAimDir(aaaFac);
            const origin = {
                x: Number(aaa.x) || 0,
                y: (Number(aaa.y) || 0) + AAA_CONFIG.muzzleHeight,
                z: Number(aaa.z) || 0
            };

            // Pick nearest living hostile aircraft within range at mid-turn.
            let target = null;
            let bestDist = Infinity;
            for (let ti = 0; ti < acs.length; ti++) {
                const ac = acs[ti];
                if (!ac || !ac.alive || String(ac.faction || '').toLowerCase() === aaaFac) continue;
                const pMid = ac.samplePos(0.5);
                if (!pMid || pMid.y > AAA_CONFIG.maxAlt) continue;
                const d = Math.hypot(pMid.x - origin.x, pMid.y - origin.y, pMid.z - origin.z);
                if (d <= AAA_CONFIG.range && d < bestDist) {
                    if (isLosBlocked && isLosBlocked(origin, pMid)) continue;
                    bestDist = d;
                    target = ac;
                }
            }

            // During mandatory cooldown/overheat turn, gunner still manually cranks turret (<=15 deg/turn) while cooling!
            if (isAaaOverheated(aaa)) {
                if (target) {
                    const pMid = target.samplePos(0.5);
                    if (pMid) {
                        const des = normVec3({ x: pMid.x - origin.x, y: pMid.y - origin.y, z: pMid.z - origin.z }, curDir);
                        curDir = slewUnitVec3(curDir, des, maxSlewRad).dir;
                    }
                }
                aaa.aimDir = curDir;
                aaaAimDirById[aaa.id] = curDir;
                aaaHeatById[aaa.id] = settleAaaGunHeat(aaa, false);
                continue;
            }

            if (!target) {
                aaa.aimDir = curDir;
                aaaAimDirById[aaa.id] = curDir;
                aaaHeatById[aaa.id] = settleAaaGunHeat(aaa, false);
                continue;
            }

            let gunHits = 0;
            let firedAny = false;
            let prevRatio = 0;
            const nRounds = AAA_CONFIG.roundsPerTurn;
            for (let r = 0; r < nRounds; r++) {
                const ratio = (r + 0.5) / nRounds;
                const dRatio = Math.max(0, ratio - prevRatio);
                prevRatio = ratio;
                const step = Math.max(1, Math.min(steps - 1, Math.round(ratio * steps)));
                const pNow = target.samplePos(ratio);
                if (!pNow || pNow.y > AAA_CONFIG.maxAlt) continue;
                const distNow = Math.hypot(pNow.x - origin.x, pNow.y - origin.y, pNow.z - origin.z);
                if (distNow > AAA_CONFIG.range + 10) continue;
                if (isLosBlocked && isLosBlocked(origin, pNow)) continue;

                // Desired lead aim direction, slewed manually at <= 15 deg/turn.
                const flightRatio = Math.min(0.25, (distNow / AAA_CONFIG.muzzleSpeed) * 0.45);
                const pFuture = target.samplePos(Math.min(1, ratio + flightRatio));
                const aimX = pNow.x + (pFuture.x - pNow.x) * AAA_CONFIG.leadFactor;
                const aimY = pNow.y + (pFuture.y - pNow.y) * AAA_CONFIG.leadFactor;
                const aimZ = pNow.z + (pFuture.z - pNow.z) * AAA_CONFIG.leadFactor;
                const desiredDir = normVec3({ x: aimX - origin.x, y: aimY - origin.y, z: aimZ - origin.z }, curDir);
                const slewed = slewUnitVec3(curDir, desiredDir, maxSlewRad * dRatio);
                curDir = slewed.dir;

                // Gunner only pulls trigger once manually cranked barrel is within fireAlignMaxDeg (12 deg).
                if (slewed.remainingRad > fireAlignMaxRad) {
                    continue;
                }
                firedAny = true;

                // Fire along ACTUAL slewed barrel vector (so fast crossing targets out-turn the manual turret!).
                const dx = curDir.x;
                const dy = curDir.y;
                const dz = curDir.z;

                // Orthonormal basis perpendicular to barrel ray
                let rx = dz, ry = 0, rz = -dx;
                let rl = Math.hypot(rx, ry, rz);
                if (rl < 1e-4) { rx = 1; ry = 0; rz = 0; rl = 1; }
                rx /= rl; rz /= rl;
                const ux = dy * rz - dz * ry;
                const uy = dz * rx - dx * rz;
                const uz = dx * ry - dy * rx;

                const s1 = seededRand01(turnNo * 1315423 + ai * 9187 + r * 3571 + 17);
                const s2 = seededRand01(turnNo * 1315423 + ai * 9187 + r * 3571 + 53);
                const angle = s1 * Math.PI * 2;
                const mag = Math.sqrt(s2) * AAA_CONFIG.spreadRad;
                const offR = Math.cos(angle) * mag;
                const offU = Math.sin(angle) * mag;

                let dirX = dx + rx * offR + ux * offU;
                let dirY = dy + ry * offR + uy * offU;
                let dirZ = dz + rz * offR + uz * offU;
                const dirL = Math.hypot(dirX, dirY, dirZ) || 1;
                dirX /= dirL; dirY /= dirL; dirZ /= dirL;

                // Evaluate closest point of this round against actual aircraft position at arrival time.
                const arrRatio = Math.min(1, ratio + flightRatio);
                const pArr = target.samplePos(arrRatio);
                const toTx = pArr.x - origin.x;
                const toTy = pArr.y - origin.y;
                const toTz = pArr.z - origin.z;
                const proj = Math.max(0, toTx * dirX + toTy * dirY + toTz * dirZ);
                const cx = origin.x + dirX * proj;
                const cy = origin.y + dirY * proj;
                const cz = origin.z + dirZ * proj;
                const missDist = Math.hypot(pArr.x - cx, pArr.y - cy, pArr.z - cz);

                let hitTeamId = null;
                let hitStep = null;
                let damage = 0;
                const traceLen = Math.min(AAA_CONFIG.range + 15, Math.max(35, proj + 15));
                let endX = origin.x + dirX * traceLen;
                let endY = Math.max(0.5, origin.y + dirY * traceLen);
                let endZ = origin.z + dirZ * traceLen;

                if (
                    gunHits < AAA_CONFIG.maxHitsPerGunPerTurn &&
                    proj > 4 && proj <= AAA_CONFIG.range + 10 &&
                    missDist <= AAA_CONFIG.hitRadius
                ) {
                    gunHits++;
                    hitTeamId = target.id;
                    hitStep = Math.max(step, Math.min(steps, Math.round(arrRatio * steps)));
                    damage = AAA_CONFIG.damagePerHit;
                    endX = pArr.x;
                    endY = pArr.y;
                    endZ = pArr.z;
                    if (!hitsByTeam[target.id]) hitsByTeam[target.id] = [];
                    hitsByTeam[target.id].push({
                        step: hitStep,
                        damage,
                        aaaId: aaa.id,
                        faction: aaaFac,
                        pos: { x: pArr.x, y: pArr.y, z: pArr.z }
                    });
                }

                shots.push({
                    aaaId: aaa.id,
                    faction: aaaFac,
                    origin: { x: origin.x, y: origin.y, z: origin.z },
                    endPos: { x: endX, y: endY, z: endZ },
                    step,
                    hitTeamId,
                    hitStep,
                    damage
                });
            }
            // Apply remaining fractional slew budget from last round to end-of-turn (ratio -> 1.0).
            if (prevRatio < 1 && target) {
                const pEnd = target.samplePos(1);
                if (pEnd) {
                    const desEnd = normVec3({ x: pEnd.x - origin.x, y: pEnd.y - origin.y, z: pEnd.z - origin.z }, curDir);
                    curDir = slewUnitVec3(curDir, desEnd, maxSlewRad * (1 - prevRatio)).dir;
                }
            }
            aaa.aimDir = curDir;
            aaaAimDirById[aaa.id] = curDir;
            aaaHeatById[aaa.id] = settleAaaGunHeat(aaa, firedAny);
        }

        return { shots, hitsByTeam, aaaHeatById, aaaAimDirById };
    }

    /**
     * Rearm & repair an aircraft that has safely landed on a friendly runway checkpoint.
     */
    function rearmTeamPylons(team, pylonTypes, opts = {}) {
        if (!team) return false;
        const types = Array.isArray(pylonTypes) && pylonTypes.length === 4
            ? pylonTypes.map((w) => {
                const s = String(w || 'empty').toLowerCase();
                return (s === 'fox1' || s === 'fox2' || s === 'rocket' || s === 'bomb' || s === 'empty') ? s : 'empty';
            })
            : null;

        const maxHp = Number(opts.maxHp) || (typeof MAX_HP !== 'undefined' ? MAX_HP : 100);
        const flareMax = Number(opts.flareAmmo) || (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.flare ? Number(CONFIG.weapons.flare.ammo) || 3 : 3);
        const chaffMax = Number(opts.chaffAmmo) || (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.chaff ? Number(CONFIG.weapons.chaff.ammo) || 3 : 3);
        const rocketCap = Number(opts.rocketPodAmmo) || (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.rocket ? Number(CONFIG.weapons.rocket.podAmmo) || 6 : 6);

        team.hp = maxHp;
        team.flareAmmo = flareMax;
        team.chaffAmmo = chaffMax;
        team.gunHeat = 0;
        team.flameout = false;
        team.stalled = false;

        if (types && Array.isArray(team.pylons)) {
            for (let i = 0; i < Math.min(4, team.pylons.length); i++) {
                const p = team.pylons[i];
                if (!p) continue;
                const wt = types[i];
                p.weaponType = wt;
                p.state = wt === 'empty' ? 'empty' : 'standby';
                p.emptySinceTurn = null;
                p.emptyPod = false;
                if (wt === 'rocket') {
                    p.ammo = rocketCap;
                    p.ammoMax = rocketCap;
                } else {
                    delete p.ammo;
                    delete p.ammoMax;
                }
            }
        } else if (Array.isArray(team.pylons)) {
            // Refill existing pylon types if no custom array provided.
            team.pylons.forEach((p) => {
                if (!p) return;
                const wt = String(p.weaponType || 'empty').toLowerCase();
                if (wt === 'empty') return;
                p.state = 'standby';
                p.emptySinceTurn = null;
                p.emptyPod = false;
                if (wt === 'rocket') {
                    p.ammo = rocketCap;
                    p.ammoMax = rocketCap;
                }
            });
        }
        team.rearmedThisLanding = true;
        return true;
    }

    return {
        GAME_RULES,
        BASE_FLAGS_MAX_TURNS,
        ASSET_LOSS_VALUES,
        AAA_CONFIG,
        LANDING_CONFIG,
        sanitizeGameRule,
        isBaseFlagsMode,
        getMaxTurnsForRule,
        computeAssetLossSummary,
        evaluateAssetLossWinner,
        evaluateTimeLimitWinner,
        teamFaction,
        getRunwaysForMap,
        buildBaseFlagTargets,
        buildCombinedGroundTargets,
        computeBaseSpawnSpots,
        findFriendlyCheckpointAt,
        findNearestFriendlyCheckpoint,
        evaluateLandingTouchdown,
        computeLandingAssistStick,
        countFlagsByFaction,
        evaluateFlagVictory,
        getAaaGunHeatConfig,
        isAaaOverheated,
        settleAaaGunHeat,
        planAaaFireForTurn,
        slewUnitVec3,
        defaultAaaAimDir,
        rearmTeamPylons
    };
});
