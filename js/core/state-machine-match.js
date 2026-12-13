// ============================================================================
// state-machine-match.js - Match Setup / seat activation API mixin
// ============================================================================

function matchLoadoutFromPylonStores(pylons, fallback) {
    const base = (typeof fallback === 'string' && fallback) ? fallback : 'standard';
    if (!Array.isArray(pylons) || pylons.length < 4) return base;
    const rocket = pylons.some((w) => w === 'rocket');
    const bomb = pylons.some((w) => w === 'bomb');
    if (rocket && bomb) return 'strike';
    if (rocket) return 'fox2-rocket';
    if (bomb) return 'strike';
    if (pylons.every((w) => w === 'empty')) return 'gun-priority';
    if (pylons.every((w) => w === 'fox1')) return 'fox1-priority';
    if (pylons.every((w) => w === 'fox2')) return 'fox2-priority';
    if (base === 'fox2-rocket' || base === 'strike'
        || base === 'gun-priority' || base === 'fox1-priority' || base === 'fox2-priority') {
        return 'standard';
    }
    return base;
}

window.StateMachineMatchApi = {
    /**
     * Place teams by altitude + red/blue centerline separation (Z).
     * Cross: axis opponents = sep; 斜鄰 = sep/√2 (283 → 200).
     * Pair: preserves wingman lateral offsets (+8x, ±4z).
     */
    applySpawnLayout(opts = {}) {
        const cfg = GameContext.getMatchConfig ? GameContext.getMatchConfig() : {};
        const altitude = (GameContext.sanitizeSpawnAltitude
            ? GameContext.sanitizeSpawnAltitude(opts.altitude != null ? opts.altitude : cfg.spawnAltitude)
            : Number(opts.altitude || cfg.spawnAltitude || 45));
        const separation = (GameContext.sanitizeSpawnSeparation
            ? GameContext.sanitizeSpawnSeparation(opts.separation != null ? opts.separation : cfg.spawnSeparation)
            : Number(opts.separation || cfg.spawnSeparation || 100));
        const formation = (opts.formation === 'cross' || cfg.spawnFormation === 'cross')
            ? 'cross'
            : 'pair';
        const facingRaw = opts.facing || opts.spawnFacing || cfg.spawnFacing;
        const facing = (facingRaw === 'face' || facingRaw === 'outbound' || facingRaw === 'tangent' || facingRaw === 'chase')
            ? facingRaw
            : (formation === 'cross' ? 'tangent' : 'face');
        const half = separation * 0.5;
        let cx = 10;
        let cz = 0;
        try {
            const map = (typeof CONFIG !== 'undefined' && CONFIG.map) ? CONFIG.map : {};
            if (Number.isFinite(Number(map.centerX))) cx = Number(map.centerX);
            if (formation === 'cross' && Number.isFinite(Number(map.centerZ))) cz = Number(map.centerZ);
        } catch (_) { /* keep defaults */ }
        let spots;
        const isBaseFlags = (typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.isBaseFlagsMode === 'function')
            ? AirArenaBaseFlags.isBaseFlagsMode(opts.gameRule ? { gameRule: opts.gameRule } : cfg)
            : (cfg && cfg.gameRule === 'base-flags');
        const activeDoc = (typeof window !== 'undefined' && window._activeMapDoc) || null;
        const hasMapRunways = !!(activeDoc && Array.isArray(activeDoc.runways) && activeDoc.runways.length >= 2);
        const isLabRun = !!(
            (typeof AirArenaChallenges !== 'undefined' && AirArenaChallenges.isLab && AirArenaChallenges.isLab(cfg && cfg.challengeId))
            || (typeof window !== 'undefined' && window.AirArenaBatchRun && typeof window.AirArenaBatchRun.isActive === 'function' && window.AirArenaBatchRun.isActive())
        );
        const useAirportSpawn = (isBaseFlags || (hasMapRunways && !isLabRun && formation !== 'cross' && facing !== 'chase'))
            && typeof AirArenaBaseFlags !== 'undefined'
            && typeof AirArenaBaseFlags.computeBaseSpawnSpots === 'function';
        if (useAirportSpawn) {
            const matchMode = GameContext.sanitizeMatchMode
                ? GameContext.sanitizeMatchMode(opts.mode || (cfg && cfg.mode))
                : ((cfg && cfg.mode) || '2v2');
            spots = AirArenaBaseFlags.computeBaseSpawnSpots({
                mapDoc: activeDoc,
                mode: matchMode,
                altitude: Math.max(45, altitude)
            });
        } else if (formation === 'cross') {
            // Cardinal cross around map center: red N, blue S, red2 W, blue2 E.
            // inbound yaw flies at the city; tangent = +90° clockwise orbit;
            // outbound = +180° away from center. faceOpponent is skipped unless facing=face.
            const inbound = {
                red: 0,
                blue: Math.PI,
                red2: Math.PI / 2,
                blue2: -Math.PI / 2
            };
            const extra = (facing === 'outbound'
                ? Math.PI
                : (facing === 'tangent' || facing === 'chase' ? Math.PI / 2 : 0)) - Math.PI / 2;
            const lowAltCross = altitude >= 78 ? Math.max(28, altitude - 14) : altitude;
            const highAltCross = Math.min(92, lowAltCross + 14);
            spots = {
                red:   { x: cx, y: lowAltCross, z: cz - half, yaw: inbound.red + extra },
                blue:  { x: cx, y: lowAltCross, z: cz + half, yaw: inbound.blue + extra },
                red2:  { x: cx - half, y: lowAltCross, z: cz, yaw: inbound.red2 + extra },
                blue2: { x: cx + half, y: lowAltCross, z: cz, yaw: inbound.blue2 + extra },
                red3:  { x: cx + 10, y: highAltCross, z: cz - half - 6, yaw: inbound.red + extra },
                red4:  { x: cx - half - 6, y: highAltCross, z: cz + 10, yaw: inbound.red2 + extra },
                blue3: { x: cx - 10, y: highAltCross, z: cz + half + 6, yaw: inbound.blue + extra },
                blue4: { x: cx + half + 6, y: highAltCross, z: cz - 10, yaw: inbound.blue2 + extra }
            };
        } else if (facing === 'chase') {
            // Lab booth: red behind blue, same heading. Rotate by batchIndex (0/90/180/270).
            let yaw = 0;
            try {
                const idx = (typeof AirArenaBatchRun !== 'undefined' && AirArenaBatchRun.readQuery)
                    ? AirArenaBatchRun.readQuery().batchIndex
                    : (cfg && cfg.batchIndex);
                yaw = (typeof AirArenaBatchRun !== 'undefined' && AirArenaBatchRun.chaseHeadingRad)
                    ? AirArenaBatchRun.chaseHeadingRad(idx)
                    : ((((Number(idx) || 1) - 1) % 4) * Math.PI / 2);
            } catch (_) { yaw = 0; }
            const fwdX = Math.sin(yaw);
            const fwdZ = Math.cos(yaw);
            const rightX = Math.cos(yaw);
            const rightZ = -Math.sin(yaw);
            const place = (along, right) => ({
                x: cx + fwdX * along + rightX * right,
                y: altitude,
                z: fwdZ * along + rightZ * right,
                yaw
            });
            spots = {
                red: place(-half, 0),
                red2: place(-half - 4, 8),
                red3: place(-half - 8, -16),
                red4: place(-half - 12, -8),
                blue: place(half, 0),
                blue2: place(half + 4, 8),
                blue3: place(half + 8, -16),
                blue4: place(half + 12, -8)
            };
        } else {
            const matchMode = GameContext.sanitizeMatchMode
                ? GameContext.sanitizeMatchMode(opts.mode || (cfg && cfg.mode))
                : ((cfg && cfg.mode) || '1v1');
            const lowAlt = altitude >= 78 ? Math.max(28, altitude - 14) : altitude;
            const highAlt = Math.min(92, lowAlt + 14);
            const placeRel = (ox, oz, yaw, along, right, y) => {
                const fx = Math.sin(yaw);
                const fz = Math.cos(yaw);
                const rvx = -fz;
                const rvz = fx;
                return {
                    x: Number((ox + fx * along + rvx * right).toFixed(2)),
                    y,
                    z: Number((oz + fz * along + rvz * right).toFixed(2)),
                    yaw
                };
            };
            // All spawn headings rotated right by 90° (-Math.PI / 2 in Y-up Three.js).
            const redYaw = -Math.PI / 2;
            const blueYaw = Math.PI / 2;
            if (matchMode === '4v4') {
                // 4v4: Stacked High/Low two-row formation (Element 1 = lower row, Element 2 = upper row +14m).
                spots = {
                    red:   placeRel(cx, -half, redYaw,   14, -7, lowAlt),
                    red2:  placeRel(cx, -half, redYaw,    8,  7, lowAlt),
                    red3:  placeRel(cx, -half, redYaw,   -6, -7, highAlt),
                    red4:  placeRel(cx, -half, redYaw,  -12,  7, highAlt),
                    blue:  placeRel(cx,  half, blueYaw,  14, -7, lowAlt),
                    blue2: placeRel(cx,  half, blueYaw,   8,  7, lowAlt),
                    blue3: placeRel(cx,  half, blueYaw,  -6, -7, highAlt),
                    blue4: placeRel(cx,  half, blueYaw, -12,  7, highAlt)
                };
            } else if (matchMode === '3v3') {
                // 3v3: 3-ship Vic formation aligned to right-turned heading.
                spots = {
                    red:   placeRel(cx, -half, redYaw,   0,   0, altitude),
                    red2:  placeRel(cx, -half, redYaw,  -5,  10, altitude),
                    red3:  placeRel(cx, -half, redYaw,  -5, -10, altitude),
                    red4:  placeRel(cx, -half, redYaw, -10,  10, highAlt),
                    blue:  placeRel(cx,  half, blueYaw,  0,   0, altitude),
                    blue2: placeRel(cx,  half, blueYaw, -5,  10, altitude),
                    blue3: placeRel(cx,  half, blueYaw, -5, -10, altitude),
                    blue4: placeRel(cx,  half, blueYaw,-10,  10, highAlt)
                };
            } else {
                // 1v1 / 2v2: right-turned 90° heading with clean wingman offset.
                spots = {
                    red:   placeRel(cx, -half, redYaw,   0,  -6, altitude),
                    red2:  placeRel(cx, -half, redYaw,  -4,   8, altitude),
                    red3:  placeRel(cx, -half, redYaw,  -8,  -6, highAlt),
                    red4:  placeRel(cx, -half, redYaw, -12,   8, highAlt),
                    blue:  placeRel(cx,  half, blueYaw,  0,  -6, altitude),
                    blue2: placeRel(cx,  half, blueYaw, -4,   8, altitude),
                    blue3: placeRel(cx,  half, blueYaw, -8,  -6, highAlt),
                    blue4: placeRel(cx,  half, blueYaw,-12,   8, highAlt)
                };
            }
        }
        Object.keys(spots).forEach((id) => {
            const t = this.getTeamOrNull(id);
            if (!t || !t.wrapper) return;
            const spot = spots[id];
            t.wrapper.position.set(spot.x, spot.y, spot.z);
            t.wrapper.rotation.set(0, spot.yaw, 0);
            t.wrapper.quaternion.setFromEuler(t.wrapper.rotation);
            t.wrapper.userData.logicalQuat = t.wrapper.quaternion.clone();
            if (!t.startPos) t.startPos = t.wrapper.position.clone();
            else t.startPos.copy(t.wrapper.position);
            if (!t.startQuat) t.startQuat = t.wrapper.quaternion.clone();
            else t.startQuat.copy(t.wrapper.quaternion);
            if (typeof initialPositions !== 'undefined' && initialPositions[id]) {
                if (initialPositions[id].pos) initialPositions[id].pos.copy(t.wrapper.position);
                if (initialPositions[id].quat) initialPositions[id].quat.copy(t.wrapper.quaternion);
            }
            t.pathPoints = null;
            t.pathQuats = null;
            t.chain = null;
        });
        if (GameContext.state) {
            if (!GameContext.state.matchConfig) {
                GameContext.state.matchConfig = GameContext.createDefaultMatchConfig(
                    (cfg && cfg.mode) || '1v1'
                );
            }
            GameContext.state.matchConfig.spawnAltitude = altitude;
            GameContext.state.matchConfig.spawnSeparation = separation;
            GameContext.state.matchConfig.spawnFormation = formation;
            GameContext.state.matchConfig.spawnFacing = facing;
        }
        return { altitude, separation, formation, facing };
    },

    applyMatchConfig(config) {
        const cfg = GameContext.setMatchConfig(config || GameContext.getMatchConfig());
        GameContext.state.matchReady = false;
        GameContext.state.lastAssetLoss = null;
        const perSide = GameContext.getTeamSizeForMode
            ? GameContext.getTeamSizeForMode(cfg.mode)
            : (cfg.mode === '4v4' ? 4 : (cfg.mode === '3v3' ? 3 : (cfg.mode === '2v2' ? 2 : 1)));
        const usedPilots = [];
        if (typeof window.clearAircraftDebris === 'function') {
            try { window.clearAircraftDebris(); } catch (_) { /* ignore */ }
        }
        if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.clearBombVisuals === 'function') {
            try { AirArenaBomb.clearBombVisuals({ dispose: true }); } catch (_) { /* ignore */ }
        }
        if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.clearRocketVisuals === 'function') {
            try { AirArenaRocket.clearRocketVisuals({ dispose: true }); } catch (_) { /* ignore */ }
        }
        if (typeof AirArenaGroundTargets !== 'undefined') {
            if (typeof AirArenaGroundTargets.loadFromMapDoc === 'function' && typeof window !== 'undefined' && window._activeMapDoc) {
                try {
                    AirArenaGroundTargets.loadFromMapDoc(window._activeMapDoc, { gameRule: cfg.gameRule });
                } catch (_) { /* ignore */ }
            } else if (typeof AirArenaGroundTargets.resetHp === 'function') {
                try { AirArenaGroundTargets.resetHp(); } catch (_) { /* ignore */ }
            }
        }
        if (typeof AirArenaAI !== 'undefined' && AirArenaAI.mergeDivergeMemory) {
            AirArenaAI.mergeDivergeMemory = {};
        }
        if (typeof AirArenaPairDoctrine !== 'undefined' && typeof AirArenaPairDoctrine.resetMemory === 'function') {
            AirArenaPairDoctrine.resetMemory();
        }
        if (typeof AirArenaTheaterCommander !== 'undefined' && typeof AirArenaTheaterCommander.resetMemory === 'function') {
            AirArenaTheaterCommander.resetMemory();
        }

        // Spawn altitude / separation before facing / AI enable.
        const laid = this.applySpawnLayout({
            mode: cfg.mode,
            altitude: cfg.spawnAltitude,
            separation: cfg.spawnSeparation,
            formation: cfg.spawnFormation,
            facing: cfg.spawnFacing
        });
        // Preserve the explicit right-turned 90° spawn headings (do not overwrite back to nose-on via faceOpponent).
        const faceOnEnable = false;

        const setUnitActive = (teamId, active) => {
            const t = this.getTeamOrNull(teamId);
            if (!t) return;
            const acCfg = (typeof CONFIG !== 'undefined' && CONFIG.aircrafts && CONFIG.aircrafts[t.type || 'mig21'])
                || { startAp: 120, startSpeed: 30 };
            const idleHeat = (typeof getEngineHeatIdle === 'function')
                ? getEngineHeatIdle()
                : ((typeof CONFIG !== 'undefined' && CONFIG.rules && Number.isFinite(Number(CONFIG.rules.minHeat))) ? Number(CONFIG.rules.minHeat) : 150);
            const initFlareAmmo = (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.flare && Number.isFinite(Number(CONFIG.weapons.flare.ammo)))
                ? Number(CONFIG.weapons.flare.ammo) : 3;
            const initChaffAmmo = (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.chaff && Number.isFinite(Number(CONFIG.weapons.chaff.ammo)))
                ? Number(CONFIG.weapons.chaff.ammo) : 3;
            const defFuze = (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.rocket && CONFIG.weapons.rocket.defaultFuze === 'impact')
                ? 'impact' : 'vt';

            t.matchActive = !!active;
            if (t.wrapper) t.wrapper.visible = !!active;
            t.ready = false;
            t.wpnQueued = false;
            t.queuedAction = 'none';
            t.isDestroyed = false;
            t.deathCause = null;
            t.deathStalled = null;
            t.deathAp = null;
            t.killedBy = null;
            t.lastCombatHitBy = null;
            t.killCredited = false;
            t.combatKills = 0;
            t.combatKillsGun = 0;
            t.combatKillsMsl = 0;
            t.combatKillsFox1 = 0;
            t.combatKillsFox2 = 0;
            t.missileShots = [];
            t.rocketShots = [];
            t.damageDealtByWeapon = { gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 };
            t.gunHitTurns = 0;
            t.gunHitSteps = 0;
            t.stallTurns = 0;
            t.flaresExpended = 0;
            t.chaffExpended = 0;
            t.wreckPhase = null;
            t.wreckBurstTurn = 0;
            t.hp = MAX_HP;
            t.ap = Number.isFinite(Number(acCfg.startAp)) ? Number(acCfg.startAp) : 120;
            t.speed = Number.isFinite(Number(acCfg.startSpeed)) ? Number(acCfg.startSpeed) : 30;
            t.heat = idleHeat;
            t.flameout = false;
            t.gunHeat = 0;
            t.stalled = false;
            t.flareAmmo = initFlareAmmo;
            t.chaffAmmo = initChaffAmmo;
            t.flaresArmed = false;
            t.chaffArmed = false;
            t.wasFlaresArmedThisTurn = false;
            t.wasChaffArmedThisTurn = false;
            t.lockedTargetId = null;
            t.designatedGroundTargetId = null;
            t.landed = false;
            t.landedCheckpointId = null;
            t.landingArmed = false;
            t.takingOffThisTurn = false;
            t.rearmedThisLanding = false;
            t.rocketFuze = defFuze;
            t.rocketSalvoCount = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketSalvoPerTurn === 'function')
                ? CONFIG.getRocketSalvoPerTurn()
                : 3;
            t.fox2LaunchCommit = null;
            t.activeMissiles = [];
            t.activeBombs = [];
            t.activeRockets = [];
            t.aiLastAction = null;
            t.aiPreDeathAction = null;
            t.aiTacticalRole = null;
            t.aiTacticalRoleWhy = null;
            t.aiTacticalRoleUntilTurn = -1;
            t.aiDecisionTrail = [];
            t.aiDecisionTrailFrozen = false;
            t.aiWeaponCounters = null;
            if (Array.isArray(t.aiDebugTrace)) t.aiDebugTrace = [];
            if (!active) {
                t.aiEnabled = false;
                t.aiState = 'player';
                t.aiStatusText = 'STANDBY';
            } else {
                if (t.wrapper) t.wrapper.visible = true;
            }
        };

        const allSeatPairs = [
            ['red-1', 'red', 1],
            ['red-2', 'red2', 2],
            ['red-3', 'red3', 3],
            ['red-4', 'red4', 4],
            ['blue-1', 'blue', 1],
            ['blue-2', 'blue2', 2],
            ['blue-3', 'blue3', 3],
            ['blue-4', 'blue4', 4]
        ];
        allSeatPairs.forEach(([, teamId, slotNum]) => {
            const active = slotNum <= perSide;
            setUnitActive(teamId, active);
            const t = this.getTeamOrNull(teamId);
            if (t && GameContext.getElementInfo) {
                const el = GameContext.getElementInfo(teamId, cfg.mode);
                t.elementId = el.elementId;
                t.elementRole = el.elementRole;
                t.elementLeadId = el.elementLeadId;
            }
        });

        const activeSeatIds = allSeatPairs.filter(([, , slotNum]) => slotNum <= perSide).map(([seatId]) => seatId);
        const lab = typeof AirArenaChallenges !== 'undefined'
            && AirArenaChallenges.isLab
            && AirArenaChallenges.isLab(cfg.challengeId);
        if (!lab && typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.assignCatalogPilots) {
            AirArenaPilotRoster.assignCatalogPilots(cfg.seats, activeSeatIds);
        }

        const applySeat = (seatId, teamId) => {
            const seat = cfg.seats[seatId];
            if (!seat || !teamId) return;
            const t = this.getTeamOrNull(teamId);
            if (!t || t.matchActive === false) return;
            seat.teamId = teamId;
            seat.deferred = false;

            if (seat.control === 'ai') {
                if (seat.loadout === 'fox2-priority') t.aiPolicyMode = 'fox2-first';
                else if (seat.loadout === 'fox1-priority') t.aiPolicyMode = 'fox1-first';
                else if (seat.loadout === 'gun-priority') t.aiPolicyMode = 'heuristic';
                else t.aiPolicyMode = 'hybrid';
                const modelId = (typeof AirArenaAIRegistry !== 'undefined' && AirArenaAIRegistry.isKnownModel && AirArenaAIRegistry.isKnownModel(seat.aiModel))
                    ? seat.aiModel
                    : ((typeof AirArenaAIRegistry !== 'undefined' && AirArenaAIRegistry.DEFAULT_MODEL) || 'Asuke_03');
                t.aiModel = modelId;
                this.setAIEnabled(teamId, true);
                if (seat.loadout === 'fox2-priority' || seat.loadout === 'fox1-priority') {
                    this.forceWeaponMode(teamId, 'missile');
                } else {
                    this.forceWeaponMode(teamId, 'gun');
                }
            } else {
                t.aiModel = null;
                this.setAIEnabled(teamId, false);
                if (seat.loadout === 'fox2-priority' || seat.loadout === 'fox1-priority') {
                    this.forceWeaponMode(teamId, 'missile');
                } else {
                    this.forceWeaponMode(teamId, 'gun');
                }
            }
            let pylons = seat.pylons;
            if (seat.loadout === 'gun-priority' || seat.loadout === 'fox1-priority' || seat.loadout === 'fox2-priority') {
                pylons = (typeof pylonsForLoadout === 'function')
                    ? pylonsForLoadout(seat.loadout)
                    : (seat.loadout === 'gun-priority'
                        ? ['empty', 'empty', 'empty', 'empty']
                        : (seat.loadout === 'fox1-priority'
                            ? ['fox1', 'fox1', 'fox1', 'fox1']
                            : ['fox2', 'fox2', 'fox2', 'fox2']));
            } else if (seat.loadout === 'fox2-rocket' || seat.loadout === 'strike') {
                const hasA2gCustom = Array.isArray(pylons) && pylons.length >= 4
                    && pylons.some((w) => w === 'bomb' || w === 'rocket' || w === 'empty');
                if (!hasA2gCustom) {
                    pylons = (typeof pylonsForLoadout === 'function')
                        ? pylonsForLoadout(seat.loadout)
                        : (seat.loadout === 'strike'
                            ? ['bomb', 'fox2', 'fox2', 'rocket']
                            : ['rocket', 'fox2', 'fox2', 'rocket']);
                }
            } else if (seat.loadout === 'standard') {
                // Migrate legacy 4×FOX-2 / empty "standard" seats to 2×F1+2×F2.
                const allFox2 = Array.isArray(pylons) && pylons.length >= 4 && pylons.every((w) => w === 'fox2');
                const allEmpty = Array.isArray(pylons) && pylons.length >= 4 && pylons.every((w) => w === 'empty');
                if (!Array.isArray(pylons) || pylons.length < 4 || allFox2 || allEmpty) {
                    pylons = (typeof defaultPylonLoadout === 'function')
                        ? defaultPylonLoadout()
                        : ['fox1', 'fox2', 'fox2', 'fox1'];
                }
            }
            if (seat.loadout !== 'gun-priority' && seat.loadout !== 'fox1-priority' && seat.loadout !== 'fox2-priority') {
                seat.loadout = matchLoadoutFromPylonStores(pylons, seat.loadout);
            }
            t.pendingPylonLoadout = (typeof sanitizePylonLoadout === 'function')
                ? sanitizePylonLoadout(pylons)
                : (Array.isArray(pylons) ? pylons.slice(0, 4) : ['fox1', 'fox2', 'fox2', 'fox1']);
            t.matchSeatId = seatId;
            t.matchLoadout = seat.loadout || 'standard';
            const defSalvo = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketSalvoPerTurn === 'function')
                ? CONFIG.getRocketSalvoPerTurn()
                : 3;
            if (seat.control === 'ai') {
                t.rocketSalvoCount = defSalvo;
            } else if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.loadPersistedSalvo === 'function') {
                const saved = AirArenaRocket.loadPersistedSalvo(seatId, t.matchLoadout);
                t.rocketSalvoCount = saved != null ? saved : defSalvo;
            } else {
                t.rocketSalvoCount = defSalvo;
            }
            if (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.applyToTeam) {
                const requested = seat.pilotId === 'random' ? null : seat.pilotId;
                const pid = AirArenaPilotRoster.resolveSeatPilotId(
                    seatId,
                    requested,
                    usedPilots,
                    `${cfg.challengeId || 'skirmish'}:${seatId}:${cfg.playerFaction || 'red'}`
                );
                seat.pilotId = pid;
                usedPilots.push(pid);
                AirArenaPilotRoster.applyToTeam(t, pid);
            }
            if (t.pylons) {
                t.pylons.forEach((p) => {
                    if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
                });
                t.pylons = null;
            }
        };

        allSeatPairs.forEach(([seatId, teamId, slotNum]) => {
            if (slotNum <= perSide) {
                applySeat(seatId, teamId);
            } else if (cfg.seats[seatId]) {
                cfg.seats[seatId].teamId = teamId;
                cfg.seats[seatId].deferred = true;
            }
        });

        if (typeof tryAttachAllPylons === 'function') {
            try { tryAttachAllPylons(); } catch (e) { /* ignore */ }
        }
        if (faceOnEnable) {
            allSeatPairs.forEach(([, teamId, slotNum]) => {
                if (slotNum > perSide) return;
                const t = this.getTeamOrNull(teamId);
                if (!t || !t.matchActive) return;
                this.faceOpponent(teamId);
            });
        }

        GameContext.state.matchReady = true;
        GameContext.state.phase = 'planning';
        if (window.AirArenaMultiView && typeof window.AirArenaMultiView.resetTo === 'function') {
            const prefer = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
            window.AirArenaMultiView.resetTo(prefer);
        }
        if (typeof window.uiRefreshTeamModeButtons === 'function') window.uiRefreshTeamModeButtons();
        return cfg;
    }
};
