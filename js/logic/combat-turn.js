// ============================================================================
// combat-turn.js - turn execution, finish settle, wreckFall auto-schedule
// ============================================================================
// ----------------------------------------------------------------------------
// 🎬 總指揮官 (Main Execution & Resolution) - Event Bus 廣播版
// ----------------------------------------------------------------------------

let wreckFallAutoTimer = null;
let turnExecutionLocked = false;

function clearWreckFallAutoTimer() {
    if (wreckFallAutoTimer) {
        clearTimeout(wreckFallAutoTimer);
        wreckFallAutoTimer = null;
    }
}

/** True for classic 1v1 (red vs blue only) — skip wreck-fall filler turns before game_over. */
function is1v1SkirmishMatch() {
    if (typeof GameContext === 'undefined' || typeof GameContext.getMatchConfig !== 'function') return false;
    const cfg = GameContext.getMatchConfig();
    if (!cfg || cfg.mode !== '1v1') return false;
    const active = combatActiveIds();
    if (active.length !== 2) return false;
    let hasRed = false;
    let hasBlue = false;
    for (let i = 0; i < active.length; i++) {
        const f = combatFactionOf(active[i]);
        if (f === 'red') hasRed = true;
        if (f === 'blue') hasBlue = true;
    }
    return hasRed && hasBlue;
}

function scheduleWreckFallTurn(delayMs = 450) {
    clearWreckFallAutoTimer();
    if (typeof window.uiClearAutoAIBattleTimer === 'function') {
        window.uiClearAutoAIBattleTimer();
    }
    wreckFallAutoTimer = setTimeout(() => {
        wreckFallAutoTimer = null;
        if (typeof window.executeTurnSimultaneously === 'function') {
            window.executeTurnSimultaneously();
        }
    }, delayMs);
}

function executeTurnSimultaneously() {
    if (turnExecutionLocked || GameContext.isAnimating() || GameContext.isReplayMode()) return;
    // Guest never resolves — waits for host turn-log replay.
    if (typeof AirArenaNetplay !== 'undefined' && AirArenaNetplay.isGuest && AirArenaNetplay.isGuest()) {
        return;
    }
    turnExecutionLocked = true;
    clearWreckFallAutoTimer();
    if (typeof window.uiClearAutoAIBattleTimer === 'function') {
        window.uiClearAutoAIBattleTimer();
    }

    // Paint "運算中" before sync path/missile resolution blocks the main thread.
    window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'calculating' } }));
    if (typeof window.uiShowComputingOverlay === 'function') {
        window.uiShowComputingOverlay('戰術結算中…');
    }
    if (window.ghostWrapper) window.ghostWrapper.visible = false;

    const runHeavy = () => {
        const hitch = { t0: 0, paths: 0, resolve: 0, total: 0 };
        const nowMs = () => (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        hitch.t0 = nowMs();
        if (typeof performance !== 'undefined' && performance.mark) {
            performance.mark('aa-turn-start');
        }
        try {
            let steps = CONFIG.rules.stepsPerTurn; let arrayLen = steps + 1;
            const ids = combatActiveIds();

            let ctx = {
                log: { turn: currentTurn, flaresTrack: [], chaffTrack: [], vfxTriggers: [], hpTrack: {} },
                hp: {},
                death: {},
                flares: Array.from({ length: arrayLen }, () => []),
                chaff: Array.from({ length: arrayLen }, () => [])
            };
            ids.forEach((id) => {
                ctx.log[id] = {};
                ctx.log[`${id}MslTracks`] = {};
                ctx.log[`${id}ExplodedAt`] = {};
                ctx.hp[id] = teams[id].hp;
                ctx.death[id] = -1;
                ctx.log.hpTrack[id] = new Array(arrayLen).fill(0);
                // Track takeoff state if currently landed and throttle > 2.2
                const thr0 = (teams[id].chain && teams[id].chain[0] && teams[id].chain[0].throttle != null)
                    ? Number(teams[id].chain[0].throttle)
                    : Number(teams[id].throttle);
                teams[id].takingOffThisTurn = !!(teams[id].landed && thr0 > 2.2);
            });

            processFlightPaths(ctx);

            // Base dual AAA autocannon defense (weakened aim, building-occluded LOS).
            let aaaHitsByTeam = {};
            if (typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.planAaaFireForTurn === 'function'
                && typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function') {
                const gtsNow = AirArenaGroundTargets.list();
                const aaaAcs = ids.map((id) => {
                    const t = teams[id];
                    return {
                        id,
                        faction: combatFactionOf(id),
                        alive: !!(t && !t.isDestroyed && t.pathPoints && t.pathPoints.length >= 2),
                        samplePos: (r) => getPosAt(r, t.pathPoints, t.pathQuats)
                    };
                });
                const hasObs = (typeof obstacles !== 'undefined' && Array.isArray(obstacles) && obstacles.length > 0);
                const isLosBlocked = (hasObs && typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.anyHitBetween)
                    ? (o, p) => AirArenaObstacleBvh.anyHitBetween(new THREE.Vector3(o.x, o.y, o.z), new THREE.Vector3(p.x, p.y, p.z), 0, obstacles, 1e-4)
                    : null;
                const aaaPlan = AirArenaBaseFlags.planAaaFireForTurn({
                    turnNo: currentTurn,
                    stepsPerTurn: steps,
                    groundTargets: gtsNow,
                    aircrafts: aaaAcs,
                    isLosBlocked
                });
                if (aaaPlan && Array.isArray(aaaPlan.shots) && aaaPlan.shots.length) {
                    ctx.log.aaaShots = aaaPlan.shots;
                    aaaHitsByTeam = aaaPlan.hitsByTeam || {};
                }
            }
            if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.processBombDrops === 'function') {
                AirArenaBomb.processBombDrops(ctx);
            } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
                GameContext.callService('processBombDrops', ctx);
            }
            if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.processRocketSalvos === 'function') {
                AirArenaRocket.processRocketSalvos(ctx);
            } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
                GameContext.callService('processRocketSalvos', ctx);
            }
            if (typeof AirArenaLaunchStagger !== 'undefined' && typeof AirArenaLaunchStagger.applyGlobalLaunchStagger === 'function') {
                AirArenaLaunchStagger.applyGlobalLaunchStagger();
            }
            processFlares(ctx);
            if (typeof processChaff === 'function') processChaff(ctx);
            hitch.paths = nowMs() - hitch.t0;
            if (typeof performance !== 'undefined' && performance.mark) performance.mark('aa-turn-paths');

            for (let step = 0; step <= steps; step++) {
                let ratio = step / steps;
                resolveGunsForStep(step, ratio, ctx);
                resolveMissilesForStep(step, ratio, ctx);
                if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.resolveBombsForStep === 'function') {
                    AirArenaBomb.resolveBombsForStep(step, ratio, ctx);
                } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
                    GameContext.callService('resolveBombsForStep', step, ratio, ctx);
                }
                if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.resolveRocketsForStep === 'function') {
                    AirArenaRocket.resolveRocketsForStep(step, ratio, ctx);
                } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
                    GameContext.callService('resolveRocketsForStep', step, ratio, ctx);
                }
                // Apply scheduled AAA autocannon hits for this step
                Object.keys(aaaHitsByTeam).forEach((victimId) => {
                    if (ctx.death[victimId] !== -1) return;
                    const arr = aaaHitsByTeam[victimId];
                    for (let hi = 0; hi < arr.length; hi++) {
                        const hit = arr[hi];
                        if (hit.step !== step) continue;
                        ctx.hp[victimId] -= hit.damage;
                        if (ctx.log[victimId]) {
                            ctx.log[victimId].damageTaken += hit.damage;
                            if (!Array.isArray(ctx.log[victimId].damageSteps)) ctx.log[victimId].damageSteps = [];
                            ctx.log[victimId].damageSteps.push(step);
                        }
                        if (hit.pos && typeof sparkBurstTrigger === 'function') {
                            ctx.log.vfxTriggers.push(sparkBurstTrigger(step, new THREE.Vector3(hit.pos.x, hit.pos.y, hit.pos.z), 12, 0.5));
                        }
                    }
                });
                resolveDamageAndDeathForStep(step, ratio, ctx);
            }
            hitch.resolve = nowMs() - hitch.t0 - hitch.paths;
            if (typeof performance !== 'undefined' && performance.mark) performance.mark('aa-turn-resolve');

            ctx.log.destroyed = {};
            ids.forEach((id) => {
                ctx.log.destroyed[id] = ctx.death[id] !== -1 || ctx.hp[id] <= 0;
            });
            const redGone = ids.filter((id) => combatFactionOf(id) === 'red').every((id) => ctx.log.destroyed[id]);
            const blueGone = ids.filter((id) => combatFactionOf(id) === 'blue').every((id) => ctx.log.destroyed[id]);
            if (redGone || blueGone) {
                ctx.log.winner = "DRAW (雙方同歸於盡)";
                if (redGone && !blueGone) ctx.log.winner = "BLUE TEAM 勝利";
                if (!redGone && blueGone) ctx.log.winner = "RED TEAM 勝利";
            }
            // Capture-the-Flag (Base Flags) 3-checkpoint destruction defeat rule
            if (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.isBaseFlagsMode && AirArenaBaseFlags.isBaseFlagsMode()
                && typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function') {
                const flagRes = AirArenaBaseFlags.evaluateFlagVictory(AirArenaGroundTargets.list({ includeDestroyed: true }));
                ctx.log.flagStatus = flagRes;
                if (flagRes && flagRes.gameOver && !ctx.log.winner) {
                    ctx.log.winner = flagRes.winner;
                    ctx.log.flagVictory = flagRes;
                }
            }

            ids.forEach(id => {
                let t = teams[id];
                GameContext.stateMachine.pruneActiveMissiles(id);
                if (ctx.death[id] !== -1) {
                    if (typeof drawTrajectoryLine === 'function') drawTrajectoryLine(t);
                    if (trajectoryMeshes[id]) {
                        const splitHide = !!(window.AirArenaMultiView && window.AirArenaMultiView.isSplit && window.AirArenaMultiView.isSplit());
                        let isCurrentPlayer = (typeof tAct !== 'undefined' && id === tAct) || (id === window.tAct);
                        trajectoryMeshes[id].visible = splitHide ? false : (isCurrentPlayer ? true : !!(t.userData && t.userData.showEnvelope));
                    }
                }
            });

            hitch.total = nowMs() - hitch.t0;
            ctx.log.hitch = {
                pathsMs: Math.round(hitch.paths),
                resolveMs: Math.round(hitch.resolve),
                totalMs: Math.round(hitch.total)
            };
            if (typeof AirArenaRadioCues !== 'undefined' && AirArenaRadioCues.buildFromTurn) {
                ctx.log.radioCues = AirArenaRadioCues.buildFromTurn(ctx.log, {
                    teams,
                    activeIds: ids
                });
            }
            if (typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.toSerializable === 'function') {
                ctx.log.groundTargetsState = AirArenaGroundTargets.toSerializable();
            }
            if (typeof GameContext !== 'undefined' && GameContext.state && Array.isArray(GameContext.state.globalChaff)) {
                ctx.log.globalChaffEnd = GameContext.state.globalChaff.map((c) => ({
                    pos: c.pos && c.pos.clone ? c.pos.clone() : c.pos,
                    vel: c.vel && c.vel.clone ? c.vel.clone() : c.vel,
                    ageSteps: c.ageSteps,
                    teamId: c.teamId
                }));
            }
            // Authoritative per-seat post-launch snapshot for Guest netplay synchronization.
            ctx.log.seatEndState = {};
            ids.forEach((id) => {
                const t = teams[id];
                if (!t) return;
                ctx.log.seatEndState[id] = {
                    hp: Math.max(0, Number(ctx.hp[id] != null ? ctx.hp[id] : t.hp) || 0),
                    throttle: Number(t.throttle != null ? t.throttle : 2),
                    flareAmmo: Number(t.flareAmmo != null ? t.flareAmmo : 0),
                    chaffAmmo: Number(t.chaffAmmo != null ? t.chaffAmmo : 0),
                    rocketFuze: t.rocketFuze || 'vt',
                    rocketSalvoCount: Math.max(1, Math.min(
                        (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketSalvoPerTurn === 'function')
                            ? CONFIG.getRocketSalvoPerTurn() : 3,
                        Math.floor(Number(t.rocketSalvoCount) || 3)
                    )),
                    pylons: Array.isArray(t.pylons)
                        ? t.pylons.map((p) => ({
                            id: p.id,
                            weaponType: p.weaponType,
                            state: p.state,
                            ammo: p.ammo,
                            ammoMax: p.ammoMax,
                            emptySinceTurn: p.emptySinceTurn,
                            emptyPod: !!(p.emptyPod || (p.mesh && p.mesh.userData && p.mesh.userData.emptyPod))
                        }))
                        : []
                };
            });
            if (typeof window !== 'undefined') {
                window.AirArenaHitchLast = Object.assign({}, window.AirArenaHitchLast || {}, ctx.log.hitch);
            }
            if (typeof performance !== 'undefined' && performance.measure) {
                try {
                    performance.measure('aa-turn-paths', 'aa-turn-start', 'aa-turn-paths');
                    performance.measure('aa-turn-resolve', 'aa-turn-paths', 'aa-turn-resolve');
                } catch (e) { /* marks missing */ }
            }

            GameContext.stateMachine.commitTurn(ctx.log);
            if (typeof AirArenaHostAuthority !== 'undefined' && AirArenaHostAuthority.broadcastTurn) {
                AirArenaHostAuthority.broadcastTurn(ctx.log);
            }
            window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'playing', maxLog: battleLog.length } }));
            if (batchFast && typeof finishTurnSimultaneously === 'function') {
                finishTurnSimultaneously();
            } else if (GameContext.services.startCombatAnimation) {
                GameContext.callService('startCombatAnimation');
            } else {
                GameContext.setAnimating(true);
                GameContext.state.animProgress = 0;
            }
        } catch (error) {
            console.error('回合運算發生錯誤：', error);
            if (typeof window.uiHideComputingOverlay === 'function') {
                window.uiHideComputingOverlay();
            }
            window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'planning' } }));
        } finally {
            // Unlock once animation owns the turn; finishTurn may start another turn later.
            turnExecutionLocked = false;
        }
    };

    const batchFast = !!(window.AirArenaBatchRun && typeof AirArenaBatchRun.isActive === 'function'
        && AirArenaBatchRun.isActive()
        && AirArenaBatchRun.readQuery
        && AirArenaBatchRun.readQuery().batchFast);
    if (batchFast) {
        runHeavy();
        return;
    }

    let started = false;
    const kick = () => {
        if (started) return;
        started = true;
        setTimeout(runHeavy, 0);
    };
    setTimeout(kick, 80);
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            requestAnimationFrame(kick);
        });
    } else {
        kick();
    }
}
window.executeTurnSimultaneously = executeTurnSimultaneously;

function finishTurnSimultaneously() {
    GameContext.state.animProgress = 0;
    GameContext.setAnimating(false);
    let lastLog = battleLog[battleLog.length - 1];
    try {
        lastLog = battleLog[battleLog.length-1];

        combatActiveIds().forEach(id => {
            let t = teams[id];
            if (!t) return;
            const destroyedByLog = !!(lastLog && lastLog.destroyed && lastLog.destroyed[id]);
            const logCause = lastLog && lastLog.deathCause ? lastLog.deathCause[id] : null;
            const flags = lastLog && lastLog.deathFlags ? lastLog.deathFlags[id] : null;
            const softFlag = lastLog && lastLog.softWreck ? lastLog.softWreck[id] : null;
            const inferredCause = logCause
                || (softFlag === false && destroyedByLog ? 'impact' : null)
                || 'combat';
            const hitInfo = lastLog && lastLog.damageFrom ? lastLog.damageFrom[id] : null;
            const killInfo = lastLog && lastLog.killedBy ? lastLog.killedBy[id] : null;
            if (hitInfo) t.lastCombatHitBy = hitInfo;
            const deathMeta = {
                cause: inferredCause,
                stalled: flags && flags.stalled != null ? !!flags.stalled : !!t.stalled,
                ap: flags && Number.isFinite(Number(flags.ap)) ? Number(flags.ap) : t.ap,
                lastHit: hitInfo || t.lastCombatHitBy || null,
                killedBy: killInfo
                    || (inferredCause === 'combat' ? (hitInfo || t.lastCombatHitBy || null) : null)
            };
            if (!t.isDestroyed && lastLog[id] && lastLog[id].damageTaken > 0) {
                GameContext.stateMachine.applyDamage(id, lastLog[id].damageTaken, deathMeta);
            }
            if (!t.isDestroyed && destroyedByLog) {
                GameContext.stateMachine.applyDamage(id, Math.max(100, t.hp || 100), deathMeta);
            }
            if (
                (destroyedByLog || (t.isDestroyed && inferredCause === 'airspace')) &&
                inferredCause === 'airspace' &&
                !t.aiEnabled &&
                typeof showSMSAlert === 'function'
            ) {
                showSMSAlert(`${String(id).toUpperCase()} 離開作戰空域 — 判定擊落`, '#ffeb3b');
            } else if (
                !t.isDestroyed &&
                lastLog &&
                lastLog.airspacePenalty &&
                lastLog.airspacePenalty[id] &&
                !t.aiEnabled &&
                typeof showSMSAlert === 'function'
            ) {
                const pen = Number(lastLog.airspacePenalty[id]) || 0;
                showSMSAlert(
                    `${String(id).toUpperCase()} 空域越界 −${pen} HP（強制回場）`,
                    '#ffeb3b'
                );
            }

            const logBlock = lastLog && lastLog[id] ? lastLog[id] : null;
            const seatSnap = lastLog && lastLog.seatEndState ? lastLog.seatEndState[id] : null;
            const isNetGuest = typeof AirArenaNetplay !== 'undefined' && AirArenaNetplay.isGuest && AirArenaNetplay.isGuest();
            const logPts = (logBlock && Array.isArray(logBlock.pts) && logBlock.pts.length) ? logBlock.pts : null;
            const logQuats = (logBlock && Array.isArray(logBlock.quats) && logBlock.quats.length) ? logBlock.quats : null;

            // Track full-match stall turns and per-weapon damage dealt / gun hit turns for telemetry & export.
            if (logBlock && logBlock.stalled) {
                t.stallTurns = (Number(t.stallTurns) || 0) + 1;
            }
            if (lastLog && lastLog.weaponDamageDealt && lastLog.weaponDamageDealt[id]) {
                const wd = lastLog.weaponDamageDealt[id];
                if (!t.damageDealtByWeapon) t.damageDealtByWeapon = { gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 };
                ['gun', 'fox1', 'fox2', 'rocket', 'bomb'].forEach((k) => {
                    if (Number(wd[k]) > 0) t.damageDealtByWeapon[k] = Number(((t.damageDealtByWeapon[k] || 0) + Number(wd[k])).toFixed(2));
                });
                if (Number(wd.gun) > 0 || Number(wd.gunSteps) > 0) {
                    t.gunHitTurns = (Number(t.gunHitTurns) || 0) + 1;
                    t.gunHitSteps = (Number(t.gunHitSteps) || 0) + (Number(wd.gunSteps) || 0);
                }
            }
            if (logBlock && logBlock.wasFlaresArmed) {
                t.flaresExpended = (Number(t.flaresExpended) || 0) + 1;
            }
            if (logBlock && logBlock.wasChaffArmed) {
                t.chaffExpended = (Number(t.chaffExpended) || 0) + 1;
            }

            const toVec3 = (v) => (v && typeof v.clone === 'function' ? v.clone() : (v ? new THREE.Vector3(v.x || 0, v.y || 0, v.z || 0) : null));
            const toQuat = (q) => (q && typeof q.clone === 'function' ? q.clone() : (q ? new THREE.Quaternion(q.x || 0, q.y || 0, q.z || 0, q.w != null ? q.w : 1) : null));

            const finalPos = logPts
                ? toVec3(logPts[logPts.length - 1])
                : ((t.flightCurve && t.pathQuats && t.pathQuats.length)
                    ? t.flightCurve.getPointAt(1.0)
                    : (t.wrapper ? t.wrapper.position.clone() : null));
            const finalQuat = logQuats
                ? toQuat(logQuats[logQuats.length - 1])
                : ((t.pathQuats && t.pathQuats.length)
                    ? getQuatAt(1.0, t.pathQuats)
                    : (t.wrapper && t.wrapper.userData.logicalQuat
                        ? t.wrapper.userData.logicalQuat.clone()
                        : (t.wrapper ? t.wrapper.quaternion.clone() : null)));
            
            if (t.isDestroyed || destroyedByLog) {
                t.isDestroyed = true;
                if (trajectoryMeshes[id]) { scene.remove(trajectoryMeshes[id]); trajectoryMeshes[id] = null; }

                if (finalPos && finalQuat) GameContext.stateMachine.setPostTurnPose(id, finalPos, finalQuat);

                const softKill = !!(lastLog && lastLog.softWreck && lastLog.softWreck[id]);
                const groundBurst = !!(lastLog && lastLog.wreckGroundBurst && lastLog.wreckGroundBurst[id]);
                const turnNow = Number(GameContext.state.currentTurn || 1);

                if (t.wreckPhase === 'falling') {
                    if (groundBurst) {
                        GameContext.stateMachine.finalizeWreckBurst(id);
                    } else {
                        GameContext.stateMachine.markDestroyedFlightState(id);
                        if (t.wrapper) t.wrapper.visible = true;
                    }
                    return;
                }

                if (t.wreckPhase === 'gone') {
                    GameContext.stateMachine.markDestroyedFlightState(id);
                    if (t.wrapper) t.wrapper.visible = false;
                    return;
                }

                // Combat soft kill: smoke trail until ground impact, then ground_explosion VFX (no mid-air vanish).
                if (softKill) {
                    if (groundBurst) {
                        GameContext.stateMachine.finalizeWreckBurst(id);
                    } else {
                        GameContext.stateMachine.beginWreckFall(id, 0);
                    }
                } else {
                    t.wreckPhase = 'gone';
                    GameContext.stateMachine.markDestroyedFlightState(id);
                    if (t.wrapper) t.wrapper.visible = false;
                    if (typeof window.spawnAircraftDebris === 'function' && finalPos) {
                        window.spawnAircraftDebris(finalPos, finalQuat, t.colorMain);
                    }
                    if (window.AirArenaMultiView) {
                        if (typeof window.AirArenaMultiView.close === 'function') window.AirArenaMultiView.close(id);
                        if (typeof window.AirArenaMultiView.pruneDestroyed === 'function') window.AirArenaMultiView.pruneDestroyed();
                        if (typeof window.uiRefreshTeamModeButtons === 'function') window.uiRefreshTeamModeButtons();
                    }
                }
                return; 
            }
            
            GameContext.stateMachine.setPostTurnPose(id, finalPos, finalQuat);

            // Settle runway landing / takeoff state
            const landedInfo = lastLog && lastLog.landed ? lastLog.landed[id] : null;
            if (landedInfo) {
                t.landed = true;
                t.landedCheckpointId = landedInfo.checkpointId || null;
                t.landingArmed = false;
                t.takingOffThisTurn = false;
                t.rearmedThisLanding = false;
                t.stalled = false;
                t.ap = 60;
                t.speed = 12;
                if (t.aiEnabled && typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.rearmTeamPylons) {
                    let adaptivePylons = null;
                    if (typeof AirArenaAI !== 'undefined' && AirArenaAI._activeTheaterOrderByTeam && AirArenaAI._activeTheaterOrderByTeam[id]) {
                        adaptivePylons = AirArenaAI._activeTheaterOrderByTeam[id].rearmPylons || null;
                    }
                    AirArenaBaseFlags.rearmTeamPylons(t, adaptivePylons);
                    if (typeof rebuildAircraftPylons === 'function') rebuildAircraftPylons(t);
                } else if (!t.aiEnabled) {
                    if (typeof showSMSAlert === 'function') {
                        showSMSAlert(`🛬 ${String(id).toUpperCase()} 已降落「${landedInfo.checkpointName || '跑道檢查點'}」— 可重新選擇武裝與補給！`, '#38bdf8');
                    }
                    if (typeof window.uiOpenRearmModal === 'function') {
                        setTimeout(() => window.uiOpenRearmModal(id), 120);
                    }
                }
            } else if (t.takingOffThisTurn && finalPos && finalPos.y > 4) {
                t.landed = false;
                t.landedCheckpointId = null;
                t.takingOffThisTurn = false;
                t.rearmedThisLanding = false;
                t.landingArmed = false;
                if (!t.aiEnabled && typeof showSMSAlert === 'function') {
                    showSMSAlert(`🛫 ${String(id).toUpperCase()} 已升空離地！`, '#4ade80');
                }
            }

            const authChain = (logBlock && Array.isArray(logBlock.chain) && logBlock.chain.length > 0)
                ? logBlock.chain
                : (t.chain && t.chain.length > 0 ? t.chain : null);
            const authThrottle = (authChain && authChain[0] && authChain[0].throttle != null)
                ? Number(authChain[0].throttle)
                : (seatSnap && Number.isFinite(Number(seatSnap.throttle)) ? Number(seatSnap.throttle) : t.throttle);
            if (isNetGuest && Number.isFinite(authThrottle)) t.throttle = authThrottle;

            let finalStepAP = (authChain && typeof authChain[0].resultingAP === 'number' && !isNaN(authChain[0].resultingAP))
                ? authChain[0].resultingAP
                : (logBlock && Number.isFinite(Number(logBlock.endAP))
                    ? Number(logBlock.endAP)
                    : simulateFlight(t, authChain || [{ yaw: 0, pitch: 0, roll: 0, throttle: authThrottle }]).finalAP);
            let stats = (typeof getThrottleStats === 'function')
                ? getThrottleStats(authThrottle, t.type || 'mig21')
                : (CONFIG.aircrafts[t.type || 'mig21'].throttleStats[Math.round(authThrottle)] || { thrust: 15, heat: 0 });
            let heatDelta = (authChain && typeof authChain[0].heatDelta === 'number') ? authChain[0].heatDelta : stats.heat;
            
            GameContext.stateMachine.updateHeat(id, heatDelta);
            GameContext.stateMachine.updateAP(id, finalStepAP, stats.thrust);
            const firedGun = !!(authChain && authChain[0].fire === 'gun');
            GameContext.stateMachine.settleGunHeat(id, firedGun);

            // Sync authoritative ordnance & countermeasure state onto Guest.
            if (isNetGuest && seatSnap) {
                if (Number.isFinite(Number(seatSnap.hp))) t.hp = Math.max(0, Number(seatSnap.hp));
                if (Number.isFinite(Number(seatSnap.flareAmmo))) t.flareAmmo = Math.max(0, Number(seatSnap.flareAmmo));
                if (Number.isFinite(Number(seatSnap.chaffAmmo))) t.chaffAmmo = Math.max(0, Number(seatSnap.chaffAmmo));
                t.flaresArmed = false;
                t.chaffArmed = false;
                if (seatSnap.rocketFuze) t.rocketFuze = seatSnap.rocketFuze;
                if (seatSnap.rocketSalvoCount != null && Number.isFinite(Number(seatSnap.rocketSalvoCount))) {
                    t.rocketSalvoCount = Math.max(1, Math.min(
                        (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketSalvoPerTurn === 'function')
                            ? CONFIG.getRocketSalvoPerTurn() : 3,
                        Math.floor(Number(seatSnap.rocketSalvoCount))
                    ));
                }
                if (Array.isArray(seatSnap.pylons) && Array.isArray(t.pylons)) {
                    seatSnap.pylons.forEach((sp) => {
                        const localP = t.pylons.find((p) => p && p.id === sp.id);
                        if (!localP) return;
                        if (sp.weaponType) localP.weaponType = sp.weaponType;
                        if (sp.state) localP.state = sp.state;
                        if (sp.ammo !== undefined) localP.ammo = sp.ammo;
                        if (sp.ammoMax !== undefined) localP.ammoMax = sp.ammoMax;
                        if (sp.emptySinceTurn !== undefined) localP.emptySinceTurn = sp.emptySinceTurn;
                        if (sp.emptyPod !== undefined) {
                            localP.emptyPod = !!sp.emptyPod;
                            if (localP.mesh && localP.mesh.userData) localP.mesh.userData.emptyPod = !!sp.emptyPod;
                        }
                    });
                }
            }
            GameContext.stateMachine.resetPlanningChain(id);
            let freshRes = simulateFlight(t, t.chain); t.pathPoints = freshRes.points; t.pathQuats = freshRes.quats;
            GameContext.stateMachine.resetTurnStatus(id);

            // 1. 清除舊回合規劃光帶（飛機後方尾跡改由白色尾跡光帶呈現，不再保留紅/藍殘影）
            if (trajectoryMeshes[id]) {
                scene.remove(trajectoryMeshes[id]);
                if (trajectoryMeshes[id].geometry) trajectoryMeshes[id].geometry.dispose();
                trajectoryMeshes[id] = null;
            }
            while (pastTrajectories.length > 0) {
                const oldMesh = pastTrajectories.shift();
                if (oldMesh) {
                    scene.remove(oldMesh);
                    if (oldMesh.geometry) oldMesh.geometry.dispose();
                }
            }

            // 2. 🟢 救命神藥：確保新回合一開始，立刻為敵方建立未來網格，否則 HUD 將無實體可操作！
            if (typeof drawTrajectoryLine === 'function') {
                drawTrajectoryLine(t);
                if (trajectoryMeshes[id]) {
                    const splitHide = !!(window.AirArenaMultiView && window.AirArenaMultiView.isSplit && window.AirArenaMultiView.isSplit());
                    let isCurrentPlayer = (typeof tAct !== 'undefined' && id === tAct) || (id === window.tAct);
                    trajectoryMeshes[id].visible = splitHide ? false : (isCurrentPlayer ? true : !!(t.userData && t.userData.showEnvelope));
                }
            }
        });

        // Carry flares AFTER destroy settle — never keep a dead aircraft's flares into wreck/ACMI turns.
        {
            const stepN = (CONFIG.rules && CONFIG.rules.stepsPerTurn) || 100;
            const finalFlares = (lastLog && lastLog.flaresTrack && lastLog.flaresTrack[stepN])
                ? lastLog.flaresTrack[stepN]
                : [];
            const maxAge = (typeof getFlareMaxAge === 'function') ? getFlareMaxAge() : 2;
            const carried = finalFlares
                .filter((f) => f && f.teamId && Number.isFinite(Number(f.age)) && Number(f.age) < maxAge)
                .filter((f) => !(typeof isFlareOwnerGone === 'function' && isFlareOwnerGone(f.teamId)))
                .filter((f) => {
                    const heat = (typeof getFlareStageHeat === 'function')
                        ? getFlareStageHeat(f.age)
                        : (Number(f.heat) || 0);
                    return heat > 0;
                })
                .map((f) => ({
                    pos: f.pos && typeof f.pos.clone === 'function' ? f.pos.clone() : new THREE.Vector3(f.pos.x || 0, f.pos.y || 0, f.pos.z || 0),
                    vel: f.vel
                        ? (typeof f.vel.clone === 'function' ? f.vel.clone() : new THREE.Vector3(f.vel.x || 0, f.vel.y || 0, f.vel.z || 0))
                        : new THREE.Vector3(0, -0.0005, 0),
                    age: Number(f.age) + 1,
                    teamId: f.teamId
                }));
            GameContext.stateMachine.setGlobalFlares(carried);

            // Sync authoritative ground target & chaff state on Guest netplay.
            const isNetGuestEnd = typeof AirArenaNetplay !== 'undefined' && AirArenaNetplay.isGuest && AirArenaNetplay.isGuest();
            if (isNetGuestEnd && lastLog && Array.isArray(lastLog.groundTargetsState)
                && typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.hydrate === 'function') {
                AirArenaGroundTargets.hydrate(lastLog.groundTargetsState);
            }
            if (isNetGuestEnd && lastLog && Array.isArray(lastLog.globalChaffEnd)
                && GameContext.stateMachine && typeof GameContext.stateMachine.setGlobalChaff === 'function') {
                const carriedChaff = lastLog.globalChaffEnd
                    .filter((c) => c && c.pos)
                    .map((c) => ({
                        pos: typeof c.pos.clone === 'function' ? c.pos.clone() : new THREE.Vector3(c.pos.x || 0, c.pos.y || 0, c.pos.z || 0),
                        vel: c.vel
                            ? (typeof c.vel.clone === 'function' ? c.vel.clone() : new THREE.Vector3(c.vel.x || 0, c.vel.y || 0, c.vel.z || 0))
                            : new THREE.Vector3(0, 0.01, 0),
                        ageSteps: Number(c.ageSteps) || 0,
                        teamId: c.teamId
                    }));
                GameContext.stateMachine.setGlobalChaff(carriedChaff);
            }
        }
    } catch (error) { console.error("回合結算錯誤：", error); }

    const redElim = GameContext.isFactionEliminated('red');
    const blueElim = GameContext.isFactionEliminated('blue');
    const wreckPending = combatActiveIds().some((id) => teams[id] && teams[id].wreckPhase === 'falling');

    const evalNonCompleteAssetLoss = (contextLabel) => {
        if (typeof AirArenaBaseFlags === 'undefined' || typeof AirArenaBaseFlags.evaluateAssetLossWinner !== 'function') {
            return null;
        }
        const gts = (typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function')
            ? AirArenaGroundTargets.list({ includeDestroyed: true })
            : [];
        return AirArenaBaseFlags.evaluateAssetLossWinner({
            teams,
            activeIds: combatActiveIds(),
            groundTargets: gts,
            contextLabel
        });
    };

    // Capture-the-Flag 3-checkpoint destruction game-over settlement
    if (lastLog && lastLog.flagVictory && lastLog.flagVictory.gameOver) {
        let flagWinner = lastLog.flagVictory.winner || lastLog.winner || 'DRAW (基地旗幟全毀)';
        let assetLoss = null;
        if (lastLog.flagVictory.reason === 'flags_draw') {
            assetLoss = evalNonCompleteAssetLoss('雙方旗幟同毀');
            if (assetLoss) {
                flagWinner = assetLoss.winnerText;
                lastLog.winner = flagWinner;
                lastLog.assetLoss = assetLoss;
            }
        }
        GameContext.state.lastAssetLoss = assetLoss;
        clearWreckFallAutoTimer();
        GameContext.state.phase = 'game_over';
        window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'game_over', winner: flagWinner, assetLoss } }));
        return;
    }

    if (redElim || blueElim) {
        let settleLog = battleLog[battleLog.length-1];
        let winner = (settleLog && settleLog.winner) ? settleLog.winner : "DRAW (雙方同歸於盡)";
        let assetLoss = null;
        if (redElim && !blueElim) winner = "BLUE TEAM 勝利";
        if (!redElim && blueElim) winner = "RED TEAM 勝利";
        if (redElim && blueElim) {
            assetLoss = evalNonCompleteAssetLoss('雙方全滅');
            winner = assetLoss ? assetLoss.winnerText : "DRAW (雙方同歸於盡)";
            if (settleLog) {
                settleLog.winner = winner;
                if (assetLoss) settleLog.assetLoss = assetLoss;
            }
        }

        if (wreckPending && !is1v1SkirmishMatch()) {
            // Delay game-over until soft wrecks finish their fall + debris burst.
            // 1v1 declares victory as soon as the last foe is eliminated (falling wreck OK).
            // Single auto-path only — do not also schedule the both-AI planner.
            GameContext.stateMachine.advanceTurn();
            if (typeof window.uiForceHumanControlView === 'function') {
                window.uiForceHumanControlView();
            } else {
                const living = GameContext.getLivingTeamIds ? GameContext.getLivingTeamIds() : [];
                const humanIds = living.filter((id) => teams[id] && !teams[id].aiEnabled);
                let nextControlTeam = humanIds[0] || GameContext.getActiveTeamId() || 'red';
                if (humanIds.includes(GameContext.getActiveTeamId())) nextControlTeam = GameContext.getActiveTeamId();
                if (typeof selectTeam === 'function') selectTeam(nextControlTeam);
            }
            GameContext.state.phase = 'planning';
            window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'planning', turn: currentTurn, wreckFall: true } }));
            scheduleWreckFallTurn(450);
            return;
        }

        combatActiveIds().forEach((id) => {
            if (teams[id] && teams[id].isDestroyed) GameContext.stateMachine.markDestroyedFlightState(id);
        });
        GameContext.state.lastAssetLoss = assetLoss;
        clearWreckFallAutoTimer();
        GameContext.state.phase = 'game_over';
        window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'game_over', winner: winner, assetLoss } }));
        return; 
    }

    const isBaseFlagsNow = (typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.isBaseFlagsMode === 'function')
        ? AirArenaBaseFlags.isBaseFlagsMode()
        : false;
    const baseMaxTurns = Number(CONFIG.rules.maxEngagementTurns || 0);
    const batchExplicitMax = (typeof window !== 'undefined' && window.AirArenaBatchRun && typeof window.AirArenaBatchRun.readQuery === 'function')
        ? window.AirArenaBatchRun.readQuery().maxTurns
        : null;
    const maxEngagementTurns = (batchExplicitMax != null && batchExplicitMax > 0)
        ? batchExplicitMax
        : ((typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.getMaxTurnsForRule === 'function')
            ? AirArenaBaseFlags.getMaxTurnsForRule(isBaseFlagsNow ? 'base-flags' : 'standard', baseMaxTurns)
            : baseMaxTurns);
    const turnNow = Number(GameContext.state.currentTurn || 1);
    if (maxEngagementTurns > 0 && turnNow >= maxEngagementTurns) {
        const assetLoss = evalNonCompleteAssetLoss(`回合上限 ${maxEngagementTurns}`);
        const winner = assetLoss ? assetLoss.winnerText : `DRAW (回合上限 ${maxEngagementTurns})`;
        if (lastLog) {
            lastLog.winner = winner;
            if (assetLoss) lastLog.assetLoss = assetLoss;
        }
        GameContext.state.lastAssetLoss = assetLoss;
        clearWreckFallAutoTimer();
        GameContext.state.phase = 'game_over';
        window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'game_over', winner, assetLoss } }));
        return;
    }
    
    GameContext.stateMachine.advanceTurn();
    // Prefer living human seat + stick panel (planning event also re-asserts this).
    if (typeof window.uiForceHumanControlView === 'function') {
        window.uiForceHumanControlView();
    } else {
        const living = GameContext.getLivingTeamIds ? GameContext.getLivingTeamIds() : combatActiveIds();
        const humanIds = living.filter((id) => teams[id] && !teams[id].aiEnabled);
        let nextControlTeam = humanIds[0] || GameContext.getActiveTeamId() || 'red';
        if (humanIds.includes(GameContext.getActiveTeamId())) nextControlTeam = GameContext.getActiveTeamId();
        selectTeam(nextControlTeam);
    }
    GameContext.state.phase = 'planning';
    window.dispatchEvent(new CustomEvent('EnginePhaseChanged', { detail: { phase: 'planning', turn: currentTurn } }));
}
