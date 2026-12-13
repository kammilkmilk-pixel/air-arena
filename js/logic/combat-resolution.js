// ============================================================================
// combat-resolution.js - per-step guns, missiles, damage & death
// ============================================================================
function recordCombatHit(ctx, victimId, attackerId, weapon, step) {
    if (!ctx || !ctx.log || !victimId || !attackerId || victimId === attackerId) return;
    if (!ctx.log.damageFrom) ctx.log.damageFrom = {};
    const friendly = (typeof combatFactionOf === 'function')
        ? combatFactionOf(victimId) === combatFactionOf(attackerId)
        : false;
    ctx.log.damageFrom[victimId] = { attackerId, weapon: weapon || 'unknown', friendly, step };
}

function combatCurrentTurn() {
    return (typeof GameContext !== 'undefined' && GameContext.state)
        ? GameContext.state.currentTurn
        : 0;
}

function finishLiveMissileShot(team, missile, outcome) {
    if (typeof closeMissileShot === 'function') {
        closeMissileShot(team, missile, outcome, combatCurrentTurn());
    }
}

/**
 * Precompute per-round ballistic stop times (`log[id].gunStops`) and surface
 * impact triggers (`building` / `ground`) once per turn so render playback
 * needs ZERO per-frame raycasts and tracers stop cleanly at exact impact points.
 */
function precomputeGunRoundStops(id, t, ctx) {
    const B = (typeof AirArenaGunBallistics !== 'undefined') ? AirArenaGunBallistics : null;
    if (!B || !t || !t.pathPoints || t.pathPoints.length < 2 || !t.pathQuats || t.pathQuats.length < 2) return;
    if (!ctx || !ctx.log || !ctx.log[id]) return;

    const vcfg = B.vfxConfig();
    const rounds = vcfg.roundsPerTurn;
    const maxFlight = vcfg.maxFlightTime;
    const throttle = (t.chain && t.chain[0] && t.chain[0].throttle != null) ? t.chain[0].throttle : (t.throttle || 4);
    const params = B.resolveGunParams(t.type || 'mig21', throttle);
    const stops = new Array(rounds);
    const logIdx = (typeof battleLog !== 'undefined' && Array.isArray(battleLog)) ? battleLog.length : 0;
    const hasObs = (typeof obstacles !== 'undefined' && Array.isArray(obstacles) && obstacles.length > 0);
    const bvhApi = (hasObs && typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.raycastFirst)
        ? AirArenaObstacleBvh : null;
    const ray = (hasObs && !bvhApi) ? new THREE.Raycaster() : null;
    const bvhHit = bvhApi ? { point: new THREE.Vector3(), normal: new THREE.Vector3(), distance: 0, object: null } : null;
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const acVel = new THREE.Vector3();
    const muzzle = new THREE.Vector3();
    const vel0 = new THREE.Vector3();
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const segDir = new THREE.Vector3();
    const hitNorm = new THREE.Vector3();
    const hitPos = new THREE.Vector3();
    const scratchA = new THREE.Vector3();
    const scratchB = new THREE.Vector3();
    const stepsPerTurn = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stepsPerTurn)
        ? Number(CONFIG.rules.stepsPerTurn) : 100;

    for (let b = 0; b < rounds; b++) {
        const tSpawn = B.roundSpawnTime(b, rounds);
        B.samplePosAt(tSpawn, t.pathPoints, pos, t.pathQuats);
        B.sampleQuatAt(tSpawn, t.pathQuats, quat);
        B.sampleAircraftVelocity(tSpawn, t.pathPoints, acVel, scratchA, scratchB, t.pathQuats);
        const barrel = params.barrels[b % params.barrels.length];
        B.computeMuzzleWorldPos(pos, quat, barrel, muzzle);
        const sp = B.roundSpread(b, logIdx, vcfg.spreadRad);
        B.computeBulletVelocity(quat, acVel, params.muzzleSpeed, params.elevation, sp.right, sp.up, vel0);

        let bestT = maxFlight;
        let hitKind = null;

        // Analytic ground intersection
        const gHitT = B.groundImpactTime(muzzle.y, vel0.y, params.gravity, vcfg.groundY);
        if (gHitT != null && gHitT > 0.002 && gHitT < bestT) {
            bestT = gHitT;
            hitKind = 'ground';
            B.evalBallisticPoint(muzzle, vel0, params.gravity, gHitT, hitPos);
            hitPos.y = Math.max(vcfg.groundY + 0.02, hitPos.y);
            hitNorm.set(0, 1, 0);
        }

        // Parabolic chord-sampled building intersection (4 chords covers full arc accurately)
        if (bvhApi || ray) {
            const chords = 4;
            B.evalBallisticPoint(muzzle, vel0, params.gravity, 0, pA);
            for (let c = 1; c <= chords; c++) {
                const t0 = ((c - 1) / chords) * bestT;
                const t1 = (c / chords) * bestT;
                B.evalBallisticPoint(muzzle, vel0, params.gravity, t1, pB);
                segDir.subVectors(pB, pA);
                const segLen = segDir.length();
                if (segLen > 1e-4) {
                    segDir.divideScalar(segLen);
                    if (bvhApi) {
                        const hit = bvhApi.raycastFirst(pA, segDir, 0, segLen, obstacles, bvhHit);
                        if (hit && hit.distance <= segLen) {
                            const frac = hit.distance / segLen;
                            bestT = t0 + (t1 - t0) * frac;
                            hitKind = 'building';
                            hitPos.copy(hit.point);
                            hitNorm.copy(hit.normal);
                            if (hitNorm.dot(segDir) > 0) hitNorm.negate();
                            break;
                        }
                    } else {
                        ray.set(pA, segDir);
                        ray.far = segLen;
                        const hits = ray.intersectObjects(obstacles, false);
                        if (hits.length > 0 && hits[0].distance <= segLen) {
                            const frac = hits[0].distance / segLen;
                            bestT = t0 + (t1 - t0) * frac;
                            hitKind = 'building';
                            hitPos.copy(hits[0].point);
                            if (hits[0].face && hits[0].face.normal) {
                                hitNorm.copy(hits[0].face.normal).transformDirection(hits[0].object.matrixWorld).normalize();
                            } else {
                                hitNorm.copy(segDir).negate();
                            }
                            break;
                        }
                    }
                }
                pA.copy(pB);
            }
        }

        stops[b] = Number(bestT.toFixed(4));

        // Emit surface gun_hit trigger at exact arrival step (staggered every 2nd round to keep VFX crisp & fast)
        if (hitKind && (b % 2 === 0)) {
            const arrivalStep = Math.round((tSpawn + bestT) * stepsPerTurn);
            if (arrivalStep >= 0 && arrivalStep <= stepsPerTurn + 40) {
                const seed = (typeof sparkSeedFrom === 'function')
                    ? sparkSeedFrom(arrivalStep, hitPos)
                    : (((b + 1) * 73856093) >>> 0);
                ctx.log.vfxTriggers.push({
                    type: 'gun_hit',
                    step: arrivalStep,
                    pos: hitPos.clone(),
                    normal: hitNorm.clone(),
                    surface: hitKind,
                    seed
                });
            }
        }
    }

    ctx.log[id].gunStops = stops;
}

function resolveGunsForStep(step, ratio, ctx) {
    const B = (typeof AirArenaGunBallistics !== 'undefined') ? AirArenaGunBallistics : null;
    const allIds = combatActiveIds();
    allIds.forEach(id => {
        let t = teams[id];
        if (!t || t.isDestroyed || ctx.death[id] !== -1) return;

        if (t.chain && t.chain.length > 0 && t.chain[0].fire === 'gun') {
            if (step === 0 && B) precomputeGunRoundStops(id, t, ctx);

            const myFac = combatFactionOf(id);
            const throttle = (t.chain[0].throttle != null) ? t.chain[0].throttle : (t.throttle || 2);
            const params = B ? B.resolveGunParams(t.type || 'mig21', throttle) : null;
            let stats = (typeof getThrottleStats === 'function')
                ? getThrottleStats(throttle, t.type || 'mig21')
                : (CONFIG.aircrafts[t.type || 'mig21'].throttleStats[Math.round(throttle)] || { gunAngleMult: 1.0, gunRangeMult: 1.0 });
            let dRange = params ? params.dRange : ((typeof GUN_RANGE !== 'undefined' ? GUN_RANGE : 35) * stats.gunRangeMult);
            let dAngle = params ? params.dAngle : ((typeof GUN_ANGLE !== 'undefined' ? GUN_ANGLE : Math.PI/12) * stats.gunAngleMult);

            let p1 = getPosAt(ratio, t.pathPoints, t.pathQuats);
            let q1 = getQuatAt(ratio, t.pathQuats); 
            
            let el = params ? params.elevation : (CONFIG.weapons['gun'].elevation || 0);
            let fwd = new THREE.Vector3(0, Math.sin(el), Math.cos(el)).applyQuaternion(q1).normalize();
            let gunMuzzlePos = params
                ? B.computeMuzzleWorldPos(p1, q1, params.centerMuzzle, new THREE.Vector3())
                : p1.clone().add(new THREE.Vector3(0, -0.12, 0.45).applyQuaternion(q1));

            // Allow autocannon strafing against living hostile ground targets (flags / AAA / radar / depot).
            if (step % 5 === 0 && typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function') {
                const gts = AirArenaGroundTargets.list();
                for (let gi = 0; gi < gts.length; gi++) {
                    const gt = gts[gi];
                    if (!gt || gt.destroyed) continue;
                    const gtFac = gt.faction ? String(gt.faction).toLowerCase() : null;
                    if (gtFac && myFac && gtFac === myFac) continue;
                    const gtPos = new THREE.Vector3(gt.x || 0, (gt.y || 0) + 1.5, gt.z || 0);
                    const toGt = gtPos.clone().sub(gunMuzzlePos);
                    const fDist = toGt.dot(fwd);
                    if (fDist <= 2 || fDist > dRange * 1.25) continue;
                    const closestPt = gunMuzzlePos.clone().addScaledVector(fwd, fDist);
                    const latDist = closestPt.distanceTo(gtPos);
                    if (latDist <= Math.max(4.5, (Number(gt.radius) || 6) * 0.72)) {
                        let blocked = false;
                        if (typeof obstacles !== 'undefined' && obstacles.length > 0 && typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.anyHitBetween) {
                            blocked = AirArenaObstacleBvh.anyHitBetween(gunMuzzlePos, gtPos, 0, obstacles, 1e-4);
                        }
                        if (!blocked && typeof AirArenaGroundTargets.applyBlastDamage === 'function') {
                            const hits = AirArenaGroundTargets.applyBlastDamage(gtPos, Math.max(4, gt.radius || 6), 5.5, { ownerId: id });
                            if (hits && hits.length) {
                                if (typeof sparkBurstTrigger === 'function') {
                                    ctx.log.vfxTriggers.push(sparkBurstTrigger(step, gtPos, 10, 0.45, { fountain: true }));
                                }
                                if (hits.some((h) => h.destroyed)) {
                                    ctx.log.vfxTriggers.push({
                                        type: 'ground_explosion',
                                        step,
                                        pos: gtPos.clone(),
                                        radius: 8,
                                        scale: 1.05,
                                        seed: ((step * 7919 + gi * 3571) >>> 0),
                                        surface: 'ground'
                                    });
                                }
                            }
                        }
                    }
                }
            }

            const enemyTargets = allIds
                .map((eid) => teams[eid])
                .filter((et) => et && !et.isDestroyed && ctx.death[et.id] === -1 && combatFactionOf(et.id) !== myFac && et.pathPoints && et.pathPoints.length);
            if (!enemyTargets.length) return;

            let muzzleSpeed = params ? params.muzzleSpeed : (dRange * 2.0);
            let gravity = params ? params.gravity : (CONFIG.rules.gravity * (CONFIG.weapons['gun'].gravityMult !== undefined ? CONFIG.weapons['gun'].gravityMult : 1.0));
            let acVel = B ? B.sampleAircraftVelocity(ratio, t.pathPoints, new THREE.Vector3()) : new THREE.Vector3();
            let v0 = B
                ? B.computeBulletVelocity(q1, acVel, muzzleSpeed, el, 0, 0, new THREE.Vector3())
                : fwd.clone().multiplyScalar(muzzleSpeed);
            let closingSpeed = Math.max(1.0, v0.dot(fwd));
            const gunCfg = CONFIG.weapons.gun || {};
            const vcfg = B ? B.vfxConfig() : { roundsPerTurn: 33, maxFlightTime: 0.92, spreadRad: 0.012 };
            const logIdx = (typeof battleLog !== 'undefined' && Array.isArray(battleLog)) ? battleLog.length : 0;
            const gunStops = (ctx.log[id] && Array.isArray(ctx.log[id].gunStops)) ? ctx.log[id].gunStops : null;
            const roundScratch = B ? {
                pos: new THREE.Vector3(),
                quat: new THREE.Quaternion(),
                acVel: new THREE.Vector3(),
                muzzle: new THREE.Vector3(),
                vel0: new THREE.Vector3(),
                tmpA: new THREE.Vector3(),
                tmpB: new THREE.Vector3()
            } : null;
            const roundPos = new THREE.Vector3();

            // Check every living hostile in 2v2 (sorted nearest along bore so bullets hit closest jet first).
            let hitCandidates = [];
            for (let ei = 0; ei < enemyTargets.length; ei++) {
                const enemy = enemyTargets[ei];
                const p2 = getPosAt(ratio, enemy.pathPoints, enemy.pathQuats);
                const vecToEnemy = new THREE.Vector3().subVectors(p2, gunMuzzlePos);
                const forwardDist = vecToEnemy.dot(fwd);
                if (forwardDist > 0 && forwardDist <= dRange) {
                    hitCandidates.push({ enemy, p2, forwardDist });
                }
            }
            if (!hitCandidates.length) return;
            hitCandidates.sort((a, b) => a.forwardDist - b.forwardDist);

            for (let ci = 0; ci < hitCandidates.length; ci++) {
                const { enemy, p2, forwardDist } = hitCandidates[ci];
                let timeSinceSpawn = forwardDist / closingSpeed;
                const hitRadius = typeof gunHitRadiusAt === 'function'
                    ? gunHitRadiusAt(forwardDist, vcfg.spreadRad, gunCfg)
                    : Math.min(1.20, Math.max(0.90, Number(gunCfg.hitRadius) || 1.05));

                // Same deterministic roundSpread rays as the tracers — score only if a
                // flying shell is actually inside the airframe cylinder.
                let hitRound = -1;
                let hitDt = timeSinceSpawn;
                if (B && params && t.pathPoints && t.pathQuats) {
                    const rounds = vcfg.roundsPerTurn;
                    for (let b = 0; b < rounds; b++) {
                        const dt = B.evalRoundPoint(
                            b, logIdx, ratio, t.pathPoints, t.pathQuats, params, roundPos, roundScratch
                        );
                        if (dt == null) continue;
                        if (gunStops && Number.isFinite(Number(gunStops[b])) && dt > Number(gunStops[b]) + 0.008) continue;
                        if (roundPos.distanceTo(p2) <= hitRadius) {
                            hitRound = b;
                            hitDt = dt;
                            break;
                        }
                    }
                } else {
                    const expectedBulletPos = gunMuzzlePos.clone().add(fwd.clone().multiplyScalar(forwardDist))
                        .add(new THREE.Vector3(0, -0.5 * gravity * timeSinceSpawn * timeSinceSpawn, 0));
                    if (expectedBulletPos.distanceTo(p2) <= hitRadius) hitRound = 0;
                }

                if (hitRound >= 0) {
                    // Building occlusion raycast ONLY when target is actually inside hit envelope (big perf win!)
                    let isGunBlockedByBuilding = false;
                    if (typeof obstacles !== 'undefined' && obstacles.length > 0) {
                        if (typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.anyHitBetween) {
                            isGunBlockedByBuilding = AirArenaObstacleBvh.anyHitBetween(gunMuzzlePos, p2, 0, obstacles, 1e-4);
                        } else {
                            const losDir = new THREE.Vector3().subVectors(p2, gunMuzzlePos);
                            const losDist = losDir.length();
                            if (losDist > 1e-4) {
                                const raycaster = new THREE.Raycaster(gunMuzzlePos, losDir.divideScalar(losDist), 0, losDist);
                                const hits = raycaster.intersectObjects(obstacles, false);
                                if (hits.length > 0 && hits[0].distance < losDist) {
                                    isGunBlockedByBuilding = true;
                                }
                            }
                        }
                    }

                    if (!isGunBlockedByBuilding) {
                        // Range falloff: ≤hitFalloffStart → 100%; beyond that −hitFalloffPerBand per band.
                        const falloffStart = Number.isFinite(Number(gunCfg.hitFalloffStart)) ? Number(gunCfg.hitFalloffStart) : 45;
                        const falloffBand = Number.isFinite(Number(gunCfg.hitFalloffBand)) ? Number(gunCfg.hitFalloffBand) : 10;
                        const falloffPer = Number.isFinite(Number(gunCfg.hitFalloffPerBand)) ? Number(gunCfg.hitFalloffPerBand) : 0.15;
                        let hitChance = 1;
                        if (forwardDist > falloffStart && falloffBand > 0) {
                            hitChance = Math.max(0, 1 - falloffPer * ((forwardDist - falloffStart) / falloffBand));
                        }
                        if (hitChance < 1 && Math.random() > hitChance) {
                            continue;
                        }
                        const gunStepDmg = GUN_DAMAGE / 100;
                        ctx.hp[enemy.id] -= gunStepDmg;
                        ctx.log[enemy.id].damageTaken += gunStepDmg;
                        if (!Array.isArray(ctx.log[enemy.id].damageSteps)) ctx.log[enemy.id].damageSteps = [];
                        ctx.log[enemy.id].damageSteps.push(step);
                        recordCombatHit(ctx, enemy.id, id, 'gun', step);
                        if (!ctx.log.weaponDamageDealt) ctx.log.weaponDamageDealt = {};
                        if (!ctx.log.weaponDamageDealt[id]) ctx.log.weaponDamageDealt[id] = {};
                        ctx.log.weaponDamageDealt[id].gun = (ctx.log.weaponDamageDealt[id].gun || 0) + gunStepDmg;
                        ctx.log.weaponDamageDealt[id].gunSteps = (ctx.log.weaponDamageDealt[id].gunSteps || 0) + 1;

                        // Clamp the tracer that actually struck so it dies on the fuselage.
                        if (B && ctx.log[id] && Array.isArray(ctx.log[id].gunStops) && hitRound >= 0
                            && hitRound < ctx.log[id].gunStops.length) {
                            if (hitDt < ctx.log[id].gunStops[hitRound]) {
                                ctx.log[id].gunStops[hitRound] = Number(hitDt.toFixed(4));
                            }
                        }

                        // Compact GPU-batched aircraft skin hit effect (metallic sparks + flash + slipstream smoke)
                        if (step % 3 === 0) {
                            const q2 = getQuatAt(ratio, enemy.pathQuats);
                            const noseDir = new THREE.Vector3(0, 0, 1).applyQuaternion(q2).normalize();
                            const tailDir = noseDir.clone().multiplyScalar(-1);
                            const towardShooter = new THREE.Vector3().subVectors(p1, p2);
                            if (towardShooter.lengthSq() < 1e-6) towardShooter.copy(fwd).multiplyScalar(-1);
                            else towardShooter.normalize();
                            const skinOffset = 0.18;
                            const hitPos = p2.clone()
                                .add(towardShooter.clone().multiplyScalar(skinOffset))
                                .add(new THREE.Vector3(
                                    (Math.random() - 0.5) * 0.12,
                                    (Math.random() - 0.5) * 0.08,
                                    (Math.random() - 0.5) * 0.16
                                ).applyQuaternion(q2));
                            const wakeWind = tailDir.clone().multiplyScalar(0.036).add(new THREE.Vector3(0, -0.004, 0));
                            const seed = (typeof sparkSeedFrom === 'function')
                                ? sparkSeedFrom(step, hitPos)
                                : (((step + 1) * 2654435761) >>> 0);
                            ctx.log.vfxTriggers.push({
                                type: 'gun_hit',
                                step: step,
                                pos: hitPos,
                                normal: towardShooter,
                                wind: wakeWind,
                                surface: 'aircraft',
                                victimId: enemy.id,
                                seed
                            });
                        }
                        break; // Round struck the nearest hostile along the stream.
                    }
                }
            }
        }
    });
}

function resolveMissilesForStep(step, ratio, ctx) {
    let cFlares = ctx.flares[step] || [];
    combatActiveIds().forEach(id => {
        let t = teams[id];
        if (t.isDestroyed || !t.activeMissiles) return;
        const preferredEnemy = combatEnemyOf(id);
        
        t.activeMissiles.forEach(activeM => {
            if (activeM.exploded || activeM.ap <= 0) return; 
            
            if (!activeM.active) {
                if (step < activeM.launchStep) { ctx.log[`${id}MslTracks`][activeM.pylonId].push(null); return; }
                if (step === activeM.launchStep) {
                    activeM.active = true; 
                    let acPos = getPosAt(ratio, t.pathPoints, t.pathQuats); let acQuat = getQuatAt(ratio, t.pathQuats);
                    let pylonConfig = t.pylons.find(p => p.id === activeM.pylonId);
                    activeM.pos.copy(acPos).add(pylonConfig.localPosition.clone().add(new THREE.Vector3(0, -0.05, 0.2)).applyQuaternion(acQuat));
                    activeM.quat.copy(acQuat);
                    activeM.launchPos = activeM.pos.clone();
                    activeM.traveled = 0;
                    activeM.guided = false;
                    const tgtId = activeM.supportTargetId
                        || (preferredEnemy && preferredEnemy.id)
                        || null;
                    const tgtTeam = (tgtId && typeof teams !== 'undefined' && teams[tgtId])
                        ? teams[tgtId]
                        : preferredEnemy;
                    let tgtPos = null;
                    if (tgtTeam && tgtTeam.pathPoints && tgtTeam.pathPoints.length) {
                        tgtPos = getPosAt(ratio, tgtTeam.pathPoints, tgtTeam.pathQuats);
                    } else if (tgtTeam && tgtTeam.wrapper && tgtTeam.wrapper.position) {
                        tgtPos = tgtTeam.wrapper.position;
                    }
                    const tgtFwd = tgtTeam && tgtTeam.wrapper
                        ? (tgtTeam.wrapper.quaternion || tgtTeam.wrapper.forward)
                        : null;
                    const geom = (typeof computeMissileLaunchGeometry === 'function')
                        ? computeMissileLaunchGeometry(activeM.pos, activeM.quat, tgtPos, tgtFwd)
                        : { dist: null, angDeg: null, frontAspect: false };
                    if (typeof openMissileShot === 'function') {
                        openMissileShot(t, activeM, geom, combatCurrentTurn(), tgtId);
                    }
                    ctx.log[`${id}MslTracks`][activeM.pylonId].push({ pos: activeM.pos.clone(), quat: activeM.quat.clone() });
                    return; 
                }
            }

            let oldPos = activeM.pos.clone();
            const heatSources = buildMissileHeatSources(id, ratio, cFlares);
            let fallbackPos = null;
            let fallbackQuat = null;
            if (preferredEnemy && preferredEnemy.pathPoints && preferredEnemy.pathPoints.length) {
                fallbackPos = getPosAt(ratio, preferredEnemy.pathPoints, preferredEnemy.pathQuats);
                fallbackQuat = getQuatAt(ratio, preferredEnemy.pathQuats);
            }
            let stepRes = simulateMissileStep(
                activeM.pos,
                activeM.quat,
                fallbackPos,
                fallbackQuat,
                activeM.ap,
                t,
                preferredEnemy,
                cFlares,
                activeM,
                {
                    shooterId: id,
                    ratio,
                    heatSources,
                    step,
                    turn: (typeof GameContext !== 'undefined' && GameContext.state)
                        ? GameContext.state.currentTurn
                        : undefined,
                    chaffList: (ctx.chaff && ctx.chaff[step]) ? ctx.chaff[step] : [],
                    illuminatorPos: getPosAt(ratio, t.pathPoints, t.pathQuats),
                    illuminatorQuat: getQuatAt(ratio, t.pathQuats)
                }
            );

            let isMissileCrashedIntoBuilding = false;
            if (typeof obstacles !== 'undefined' && obstacles.length > 0 && stepRes.pos) {
                let moveVec = new THREE.Vector3().subVectors(stepRes.pos, oldPos);
                let dist = moveVec.length();
                if (dist > 0.0001) {
                    moveVec.divideScalar(dist);
                    if (typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.raycastFirst) {
                        const hit = AirArenaObstacleBvh.raycastFirst(oldPos, moveVec, 0, dist, obstacles);
                        if (hit && hit.distance <= dist) {
                            isMissileCrashedIntoBuilding = true;
                            stepRes.pos.copy(hit.point);
                        }
                    } else {
                        let raycaster = new THREE.Raycaster(oldPos, moveVec, 0, dist);
                        let hits = raycaster.intersectObjects(obstacles, false);
                        if (hits.length > 0 && hits[0].distance <= dist) {
                            isMissileCrashedIntoBuilding = true;
                            stepRes.pos.copy(hits[0].point); 
                        }
                    }
                }
            }    

            if (stepRes.pos) activeM.pos.copy(stepRes.pos); 
            if (stepRes.quat) activeM.quat.copy(stepRes.quat); 
            if (stepRes.ap !== undefined) activeM.ap = stepRes.ap;
            if (stepRes.trackId) activeM.trackId = stepRes.trackId;
            if (stepRes.trackKind) activeM.trackKind = stepRes.trackKind;
            if (typeof stepRes.traveled === 'number') activeM.traveled = stepRes.traveled;
            if (typeof stepRes.guided === 'boolean') activeM.guided = stepRes.guided;
            if (stepRes.lostTarget) activeM.lostTarget = true;

            if (isMissileCrashedIntoBuilding) {
                stepRes.exploded = true;
                activeM.ap = 0; 
                if (CONFIG.debug) console.log(`🚀💥 [武器事故] 飛彈在攔截途中撞擊城市建築物，發生劇烈殉爆！`);
            }

            ctx.log[`${id}MslTracks`][activeM.pylonId].push({ pos: activeM.pos.clone(), quat: activeM.quat.clone() });

            if (stepRes.exploded) { 
                activeM.exploded = true; ctx.log[`${id}ExplodedAt`][activeM.pylonId] = step;
                ctx.log[`${id}MslIsSelfDestruct`] = ctx.log[`${id}MslIsSelfDestruct`] || {}; 
                ctx.log[`${id}MslIsSelfDestruct`][activeM.pylonId] = stepRes.lostTarget || stepRes.selfDestructed; 

                const mType = activeM.missileType === 'fox1' ? 'fox1' : 'fox2';
                const mCfg = (CONFIG.weapons && CONFIG.weapons[mType]) ? CONFIG.weapons[mType] : (CONFIG.weapons['fox2'] || {});
                const fuseRange = mCfg.fuseRange ? mCfg.fuseRange : 3.5;
                const frontFuseMult = (mType === 'fox2' && stepRes.frontAspect) ? (mCfg.frontAspectFuseRangeMult || 0.45) : 1;
                const frontDamageMult = (mType === 'fox2' && stepRes.frontAspect) ? (mCfg.frontAspectDamageMult || 0.45) : 1;
                const effectiveFuseRange = (fuseRange * frontFuseMult) + ((mType === 'fox2' && stepRes.frontAspect) ? 0.25 : 1.1);

                // 傷害對象 = 實際追蹤載機；追熱焰時改打近炸範圍內最近載機（可含友軍）
                let victimId = stepRes.hitTargetId || null;
                if (!victimId && stepRes.trackKind === 'aircraft' && stepRes.trackId) {
                    const victimSrc = heatSources.find((s) => s.kind === 'aircraft' && s.id === stepRes.trackId);
                    if (victimSrc && activeM.pos.distanceTo(victimSrc.pos) <= effectiveFuseRange) {
                        victimId = stepRes.trackId;
                    }
                }
                if (!victimId && !isMissileCrashedIntoBuilding && mType === 'fox2') {
                    let bestD = effectiveFuseRange;
                    heatSources.forEach((src) => {
                        if (!src || src.kind !== 'aircraft' || !src.pos) return;
                        const d = activeM.pos.distanceTo(src.pos);
                        if (d <= bestD) {
                            bestD = d;
                            victimId = src.id;
                        }
                    });
                }

                const hitAircraft = !isMissileCrashedIntoBuilding && victimId && ctx.hp[victimId] !== undefined;
                if (hitAircraft) {
                    const victimSrc = heatSources.find((s) => s.kind === 'aircraft' && s.id === victimId);
                    const victimTeam = (typeof teams !== 'undefined') ? teams[victimId] : null;
                    let hitPos = (victimSrc && victimSrc.pos)
                        ? victimSrc.pos.clone()
                        : null;
                    if (!hitPos && victimTeam && victimTeam.wrapper) {
                        hitPos = victimTeam.wrapper.position.clone();
                    }
                    if (!hitPos) hitPos = activeM.pos.clone();
                    const incoming = new THREE.Vector3(0, 0, 1).applyQuaternion(activeM.quat);
                    if (incoming.lengthSq() < 1e-8) incoming.subVectors(hitPos, activeM.pos);
                    if (incoming.lengthSq() > 1e-8) incoming.normalize();
                    else incoming.set(0, 0, 1);
                    const victimVel = new THREE.Vector3();
                    const spt = (CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
                    if (victimTeam && victimTeam.pathPoints && victimTeam.pathPoints.length >= 2
                        && typeof getPosAt === 'function') {
                        const prevR = Math.max(0, ratio - (1 / spt));
                        const p1 = getPosAt(ratio, victimTeam.pathPoints, victimTeam.pathQuats);
                        const p0 = getPosAt(prevR, victimTeam.pathPoints, victimTeam.pathQuats);
                        if (p1 && p0) victimVel.subVectors(p1, p0);
                    }
                    ctx.log.vfxTriggers.push({
                        type: 'missile_hit',
                        step,
                        pos: hitPos,
                        missilePos: activeM.pos.clone(),
                        incoming: incoming.clone(),
                        victimVel: victimVel.clone(),
                        victimId,
                        weapon: mType,
                        rot: Math.random() * Math.PI * 2
                    });
                } else {
                    let mFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(activeM.quat);
                    ctx.log.vfxTriggers.push(sparkBurstTrigger(step, activeM.pos, 80, 0.8, {
                        wind: mFwd.clone().multiplyScalar(-0.005)
                    }));
                    ctx.log.vfxTriggers.push({ type: 'explosion', step: step, pos: activeM.pos.clone(), rot: Math.random() * Math.PI * 2, scale: 1.2 });
                    ctx.log.vfxTriggers.push({ type: 'flash', step: step, pos: activeM.pos.clone(), rot: Math.random() * Math.PI * 2, scale: 1.5 });
                }

                if (hitAircraft) {
                    const baseDmg = Number(mCfg.damage);
                    const damage = (Number.isFinite(baseDmg) ? baseDmg : MISSILE_DAMAGE) * frontDamageMult;
                    ctx.hp[victimId] -= damage;
                    if (ctx.log[victimId]) {
                        ctx.log[victimId].damageTaken += damage;
                        if (!Array.isArray(ctx.log[victimId].damageSteps)) ctx.log[victimId].damageSteps = [];
                        ctx.log[victimId].damageSteps.push(step);
                    }
                    recordCombatHit(ctx, victimId, id, mType, step);
                    if (!ctx.log.weaponDamageDealt) ctx.log.weaponDamageDealt = {};
                    if (!ctx.log.weaponDamageDealt[id]) ctx.log.weaponDamageDealt[id] = {};
                    ctx.log.weaponDamageDealt[id][mType] = (ctx.log.weaponDamageDealt[id][mType] || 0) + damage;
                    finishLiveMissileShot(t, activeM, 'hit');
                } else if (isMissileCrashedIntoBuilding) {
                    finishLiveMissileShot(t, activeM, 'building');
                } else if (stepRes.lostTarget || stepRes.selfDestructed || activeM.lostTarget) {
                    finishLiveMissileShot(t, activeM, 'coast');
                } else {
                    finishLiveMissileShot(t, activeM, 'exhausted');
                }
            } else if (activeM.ap <= 0) {
                if (activeM.lostTarget || stepRes.lostTarget) finishLiveMissileShot(t, activeM, 'coast');
                else finishLiveMissileShot(t, activeM, 'exhausted');
            }
        });
    });
}

function resolveDamageAndDeathForStep(step, ratio, ctx) {
    const ids = combatActiveIds();

    // Mid-air: any opposing pair within fuse distance.
    const midairR = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getMidairCollisionRadius === 'function')
        ? CONFIG.getMidairCollisionRadius()
        : ((typeof CONFIG !== 'undefined' && CONFIG.rules && Number.isFinite(Number(CONFIG.rules.midairCollisionRadius)))
            ? Number(CONFIG.rules.midairCollisionRadius)
            : 1.2);
    for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
            const a = ids[i];
            const b = ids[j];
            if (combatFactionOf(a) === combatFactionOf(b)) continue;
            if (teams[a].isDestroyed || teams[b].isDestroyed) continue;
            if (ctx.death[a] !== -1 || ctx.death[b] !== -1) continue;
            const pA = getPosAt(ratio, teams[a].pathPoints, teams[a].pathQuats);
            const pB = getPosAt(ratio, teams[b].pathPoints, teams[b].pathQuats);
            if (pA.distanceTo(pB) < midairR) {
                [a, b].forEach((id) => {
                    ctx.hp[id] = 0;
                    ctx.death[id] = step;
                    ctx.log[id].damageTaken = 100;
                    if (!Array.isArray(ctx.log[id].damageSteps)) ctx.log[id].damageSteps = [];
                    ctx.log[id].damageSteps.push(step);
                    if (!ctx.log.softWreck) ctx.log.softWreck = {};
                    ctx.log.softWreck[id] = false;
                    if (!ctx.log.deathCause) ctx.log.deathCause = {};
                    ctx.log.deathCause[id] = 'midair';
                });
                ctx.log.vfxTriggers.push({
                    type: 'explosion',
                    step,
                    pos: pA.clone().add(pB).multiplyScalar(0.5),
                    scale: 2.8,
                    rot: Math.random() * Math.PI
                });
            }
        }
    }

    ids.forEach(id => {
        let t = teams[id];
        const isFallingWreck = t.isDestroyed && t.wreckPhase === 'falling';
        if (t.isDestroyed && !isFallingWreck) return;

        let steps = CONFIG.rules.stepsPerTurn;
        let prevRatio = Math.max(0, ratio - (1/steps));
        let pPrev = getPosAt(prevRatio, t.pathPoints, t.pathQuats);
        let currentPos = getPosAt(ratio, t.pathPoints, t.pathQuats);
        let currentQuat = getQuatAt(ratio, t.pathQuats);
        
        let hasCollided = false; let collisionType = "";
        let minH = CONFIG.rules.minFlightHeight || 0.5;

        let moveVec = new THREE.Vector3().subVectors(currentPos, pPrev);
        let dist = moveVec.length();

        if (!isFallingWreck && ctx.death[id] === -1 && typeof obstacles !== 'undefined' && obstacles.length > 0 && dist > 0.0001) {
            moveVec.divideScalar(dist);
            if (typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh.raycastFirst) {
                const hit = AirArenaObstacleBvh.raycastFirst(pPrev, moveVec, 0, dist, obstacles);
                if (hit && hit.distance <= dist) {
                    hasCollided = true; collisionType = "building";
                    currentPos.copy(hit.point);
                }
            } else {
                let raycaster = new THREE.Raycaster(pPrev, moveVec, 0, dist);
                let hits = raycaster.intersectObjects(obstacles, false);
                if (hits.length > 0 && hits[0].distance <= dist) {
                    hasCollided = true; collisionType = "building";
                    currentPos.copy(hits[0].point);
                }
            }
        }

        const takeoffGraceSteps = (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.LANDING_CONFIG)
            ? AirArenaBaseFlags.LANDING_CONFIG.takeoffGraceSteps : 36;
        const groundSkipForRunway = !!(t.landed && !t.takingOffThisTurn) || !!(t.takingOffThisTurn && step < takeoffGraceSteps);
        const alreadyLandedNow = !!(ctx.log.landed && ctx.log.landed[id]);
        const touchThresh = t.landingArmed ? (minH + 1.65) : (minH + 0.15);

        if (!isFallingWreck && ctx.death[id] === -1 && !hasCollided && !groundSkipForRunway && !alreadyLandedNow && currentPos.y <= touchThresh) {
            // Check safe runway checkpoint landing BEFORE declaring a ground crash!
            let safeLanding = null;
            if (typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.evaluateLandingTouchdown === 'function') {
                const curQuat = getQuatAt(ratio, t.pathQuats);
                const fwdVec = new THREE.Vector3(0, 0, 1).applyQuaternion(curQuat);
                const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(curQuat);
                const throttleNow = (t.chain && t.chain[0] && t.chain[0].throttle != null) ? Number(t.chain[0].throttle) : Number(t.throttle);
                const gtsNow = (typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function')
                    ? AirArenaGroundTargets.list() : [];
                const runwaysNow = AirArenaBaseFlags.getRunwaysForMap((typeof window !== 'undefined' && window._activeMapDoc) || null);
                const evalRes = AirArenaBaseFlags.evaluateLandingTouchdown(
                    currentPos,
                    { forwardY: fwdVec.y, upY: upVec.y },
                    t,
                    {
                        teamId: id,
                        minH,
                        throttle: throttleNow,
                        landingArmed: !!t.landingArmed,
                        groundTargets: gtsNow,
                        runways: runwaysNow
                    }
                );
                if (evalRes && evalRes.ok) safeLanding = evalRes;
            }
            if (safeLanding) {
                if (!ctx.log.landed) ctx.log.landed = {};
                ctx.log.landed[id] = {
                    checkpointId: safeLanding.checkpoint.id,
                    checkpointName: safeLanding.checkpoint.name,
                    faction: safeLanding.checkpoint.faction,
                    step
                };
                // Smoothly roll out and level on the runway for remaining points of this turn.
                const parkedY = AirArenaBaseFlags.LANDING_CONFIG.parkedY;
                const curQuat = getQuatAt(ratio, t.pathQuats);
                const eul = new THREE.Euler().setFromQuaternion(curQuat, 'YXZ');
                const flatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, eul.y, 0, 'YXZ'));
                const fwdFlat = new THREE.Vector3(0, 0, 1).applyQuaternion(flatQuat);
                let rollPos = currentPos.clone();
                rollPos.y = parkedY;
                const startIdx = Math.max(0, Math.floor(ratio * (t.pathPoints.length - 1)));
                for (let ri = startIdx; ri < t.pathPoints.length; ri++) {
                    const decel = Math.max(0, 1 - (ri - startIdx) / Math.max(1, t.pathPoints.length - startIdx));
                    rollPos = rollPos.clone().addScaledVector(fwdFlat, 0.16 * decel);
                    rollPos.y = parkedY;
                    t.pathPoints[ri] = rollPos.clone();
                    t.pathQuats[ri] = flatQuat.clone();
                    if (ctx.log[id] && ctx.log[id].pts) ctx.log[id].pts[ri] = rollPos.clone();
                    if (ctx.log[id] && ctx.log[id].quats) ctx.log[id].quats[ri] = flatQuat.clone();
                }
            } else if (currentPos.y <= minH + 0.15) {
                hasCollided = true; collisionType = "ground";
            }
        }

        // Left combat airspace (horizontal cylinder around battlefield center).
        // Default: HP penalty (once/turn) + forced inward elsewhere — not instant kill.
        if (
            !isFallingWreck &&
            ctx.death[id] === -1 &&
            !hasCollided &&
            typeof isOutsideCombatAirspace === 'function' &&
            isOutsideCombatAirspace(currentPos)
        ) {
            const air = (typeof getCombatAirspace === 'function') ? getCombatAirspace() : null;
            const outsideKill = !!(air && air.outsideKill === true);
            if (outsideKill) {
                hasCollided = true;
                collisionType = 'airspace';
            } else {
                if (!ctx.log.airspaceOutsideHit) ctx.log.airspaceOutsideHit = {};
                if (!ctx.log.airspaceOutsideHit[id]) {
                    ctx.log.airspaceOutsideHit[id] = true;
                    const pen = air && Number.isFinite(Number(air.outsideHpPenalty))
                        ? Number(air.outsideHpPenalty)
                        : 14;
                    const dmg = Math.max(1, pen);
                    if (typeof ctx.hp[id] === 'number') {
                        ctx.hp[id] = Math.max(0, ctx.hp[id] - dmg);
                    }
                    if (ctx.log[id]) {
                        ctx.log[id].damageTaken += dmg;
                        if (!Array.isArray(ctx.log[id].damageSteps)) ctx.log[id].damageSteps = [];
                        ctx.log[id].damageSteps.push(step);
                    }
                    if (!ctx.log.airspacePenalty) ctx.log.airspacePenalty = {};
                    ctx.log.airspacePenalty[id] = dmg;
                    // Bleed-out while camping outside still counts as airspace loss.
                    if (typeof ctx.hp[id] === 'number' && ctx.hp[id] <= 0) {
                        hasCollided = true;
                        collisionType = 'airspace';
                    }
                }
            }
        }

        if (isFallingWreck && currentPos.y <= minH + 0.15) {
            if (!ctx.log.wreckGroundBurst) ctx.log.wreckGroundBurst = {};
            const firstGround = !ctx.log.wreckGroundBurst[id];
            ctx.log.wreckGroundBurst[id] = true;
            if (firstGround) {
                const crashSeed = (typeof sparkSeedFrom === 'function')
                    ? sparkSeedFrom(step, currentPos)
                    : ((Math.random() * 0xffffffff) >>> 0);
                ctx.log.vfxTriggers.push({
                    type: 'ground_explosion',
                    step: step,
                    pos: currentPos.clone(),
                    radius: 9.0,
                    scale: 1.25,
                    seed: crashSeed,
                    surface: 'ground'
                });
                ctx.log.vfxTriggers.push(sparkBurstTrigger(step, currentPos, 48, 0.65, {
                    fountain: true,
                    wind: new THREE.Vector3(0, 0.35, 0)
                }));
            }
            if (ctx.log.hpTrack[id]) ctx.log.hpTrack[id][step] = 0;
            return;
        }

        if (hasCollided && ctx.death[id] === -1) {
            ctx.hp[id] = 0; ctx.death[id] = step; ctx.log[id].damageTaken = 100;
            if (!Array.isArray(ctx.log[id].damageSteps)) ctx.log[id].damageSteps = [];
            ctx.log[id].damageSteps.push(step);
            if (!ctx.log.softWreck) ctx.log.softWreck = {};
            ctx.log.softWreck[id] = false;
            if (!ctx.log.deathCause) ctx.log.deathCause = {};
            ctx.log.deathCause[id] = collisionType === 'ground'
                ? 'ground'
                : (collisionType === 'airspace' ? 'airspace' : 'building');
            if (!ctx.log.deathFlags) ctx.log.deathFlags = {};
            const stallAp = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stallSpeedAP) ? CONFIG.rules.stallSpeedAP : 35;
            const pathAp = (t.chain && t.chain[0] && typeof t.chain[0].resultingAP === 'number') ? t.chain[0].resultingAP : null;
            const stalledAtImpact = !!t.stalled || (Number.isFinite(pathAp) && pathAp < stallAp);
            ctx.log.deathFlags[id] = {
                stalled: stalledAtImpact,
                ap: Number.isFinite(pathAp) ? pathAp : (typeof t.ap === 'number' ? t.ap : null)
            };
            if (collisionType === 'airspace') {
                ctx.log.vfxTriggers.push({ type: 'flash', step: step, pos: currentPos.clone(), rot: Math.random()*Math.PI*2, scale: 1.2 });
                if (CONFIG.debug) console.log(`🚫 [空域] ${id.toUpperCase()} 離開作戰空域，判定擊落！`);
            } else {
                const crashSurf = collisionType === 'ground' ? 'ground' : 'building';
                const crashSeed = (typeof sparkSeedFrom === 'function')
                    ? sparkSeedFrom(step, currentPos)
                    : ((Math.random() * 0xffffffff) >>> 0);
                ctx.log.vfxTriggers.push({
                    type: 'ground_explosion',
                    step: step,
                    pos: currentPos.clone(),
                    radius: 9.0,
                    scale: 1.25,
                    seed: crashSeed,
                    surface: crashSurf
                });
                ctx.log.vfxTriggers.push(sparkBurstTrigger(step, currentPos, 60, 0.7, {
                    fountain: crashSurf === 'ground',
                    wind: new THREE.Vector3(0, crashSurf === 'ground' ? 0.35 : 0, 0)
                }));
                ctx.log.vfxTriggers.push({
                    type: 'debris',
                    step,
                    pos: currentPos.clone(),
                    color: t.colorMain || '#555555'
                });
                if (CONFIG.debug) console.log(`💥 [撞擊事故] ${id.toUpperCase()} 戰機規避失敗，直接撞毀於 ${collisionType === 'building' ? '城市建築' : '地面'}！`);
            }
        }

        // Combat kill (gun/missile): mark death this step and soft-wreck fall for remaining path.
        if (!isFallingWreck && ctx.death[id] === -1 && ctx.hp[id] <= 0) {
            ctx.death[id] = step;
            if (!ctx.log.softWreck) ctx.log.softWreck = {};
            if (ctx.log.softWreck[id] !== false) ctx.log.softWreck[id] = true;
            if (!ctx.log.deathCause) ctx.log.deathCause = {};
            if (!ctx.log.deathCause[id]) ctx.log.deathCause[id] = 'combat';
            if (ctx.log.deathCause[id] === 'combat' && ctx.log.damageFrom && ctx.log.damageFrom[id]) {
                if (!ctx.log.killedBy) ctx.log.killedBy = {};
                if (!ctx.log.killedBy[id]) ctx.log.killedBy[id] = ctx.log.damageFrom[id];
            }
        }

        if (ctx.death[id] === step || (ctx.death[id] !== -1 && step === ctx.death[id])) {
            let deathRatio = step / CONFIG.rules.stepsPerTurn;
            let simPos = getPosAt(deathRatio, t.pathPoints, t.pathQuats); let simQuat = getQuatAt(deathRatio, t.pathQuats);
            const soft = !!(ctx.log.softWreck && ctx.log.softWreck[id]);
            const tumbleZ = soft ? 0.05 : 0.16;
            const tumbleX = soft ? -0.03 : -0.07;
            const glide = soft ? 0.16 : 0.28;
            const sink = soft ? 0.18 : 0.42;

            for (let i = Math.max(0, Math.floor(deathRatio * (t.pathPoints.length - 1))) + 1; i < t.pathPoints.length; i++) {
                simQuat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), tumbleZ)); 
                simQuat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), tumbleX)); 
                let fwd = new THREE.Vector3(0,0,1).applyQuaternion(simQuat);
                simPos.add(fwd.multiplyScalar(glide)); simPos.y -= sink; 
                if (simPos.y < minH) {
                    simPos.y = minH;
                    if (soft) {
                        if (!ctx.log.wreckGroundBurst) ctx.log.wreckGroundBurst = {};
                        ctx.log.wreckGroundBurst[id] = true;
                    }
                }
                
                t.pathPoints[i] = simPos.clone(); t.pathQuats[i] = simQuat.clone();
                ctx.log[id].pts[i] = simPos.clone(); ctx.log[id].quats[i] = simQuat.clone();
            }
        }
        
        if (ctx.log.hpTrack[id]) ctx.log.hpTrack[id][step] = Math.max(0, ctx.hp[id]);

        if (isFallingWreck || (ctx.death[id] !== -1 && step >= ctx.death[id])) {
            let deadPos = getPosAt(ratio, t.pathPoints, t.pathQuats); let deadQuat = getQuatAt(ratio, t.pathQuats);
            let fwd = new THREE.Vector3(0,0,1).applyQuaternion(deadQuat);
            const soft = isFallingWreck || !!(ctx.log.softWreck && ctx.log.softWreck[id]);
            if (soft) {
                if (deadPos.y <= minH + 0.15) {
                    if (!ctx.log.wreckGroundBurst) ctx.log.wreckGroundBurst = {};
                    const firstGround = !ctx.log.wreckGroundBurst[id];
                    ctx.log.wreckGroundBurst[id] = true;
                    if (firstGround) {
                        const crashSeed = (typeof sparkSeedFrom === 'function')
                            ? sparkSeedFrom(step, deadPos)
                            : ((Math.random() * 0xffffffff) >>> 0);
                        ctx.log.vfxTriggers.push({
                            type: 'ground_explosion',
                            step: step,
                            pos: deadPos.clone(),
                            radius: 9.0,
                            scale: 1.25,
                            seed: crashSeed,
                            surface: 'ground'
                        });
                        ctx.log.vfxTriggers.push(sparkBurstTrigger(step, deadPos, 48, 0.65, {
                            fountain: true,
                            wind: new THREE.Vector3(0, 0.35, 0)
                        }));
                    }
                } else if (step % 2 === 0 && deadPos.y > minH + 0.1) {
                    ctx.log.vfxTriggers.push(sparkBurstTrigger(step, deadPos, 8, 0.4, {
                        wind: fwd.clone().multiplyScalar(-0.006)
                    }));
                    ctx.log.vfxTriggers.push({ type: 'puff', step: step, pos: deadPos.clone(), rot: Math.random() * Math.PI * 2, scale: 1.5, opacity: 0.45, drift: fwd.clone().multiplyScalar(-0.025) });
                    ctx.log.vfxTriggers.push({ type: 'flash', step: step, pos: deadPos.clone().add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5))), rot: Math.random() * Math.PI * 2, scale: 0.8 });
                }
            } else if (step % 2 === 0 && deadPos.y > minH + 0.1) {
                ctx.log.vfxTriggers.push(sparkBurstTrigger(step, deadPos, 8, 0.4, {
                    wind: fwd.clone().multiplyScalar(-0.006)
                }));
                ctx.log.vfxTriggers.push({ type: 'puff', step: step, pos: deadPos.clone(), rot: Math.random()*Math.PI*2, scale: 1.5, opacity: 0.45, drift: fwd.clone().multiplyScalar(-0.025) });
                ctx.log.vfxTriggers.push({ type: 'flash', step: step, pos: deadPos.clone().add(new THREE.Vector3((Math.random()-0.5), (Math.random()-0.5), (Math.random()-0.5))), rot: Math.random()*Math.PI*2, scale: 0.8 });
            }
        } else if (ctx.hp[id] > 0) {
            let acPos = getPosAt(ratio, t.pathPoints, t.pathQuats); let acQuat = getQuatAt(ratio, t.pathQuats);
            const dmgCfg = (typeof CONFIG !== 'undefined' && CONFIG.visuals && CONFIG.visuals.damage) ? CONFIG.visuals.damage : {};
            const mediumHp = Number.isFinite(Number(dmgCfg.mediumHp)) ? Number(dmgCfg.mediumHp) : 80;
            const smokeEvery = Number.isFinite(Number(dmgCfg.smokeEvery)) ? Number(dmgCfg.smokeEvery) : 6;
            const smokeScale = Number.isFinite(Number(dmgCfg.smokeScale)) ? Number(dmgCfg.smokeScale) : 0.42;
            const smokeOpacity = Number.isFinite(Number(dmgCfg.smokeOpacity)) ? Number(dmgCfg.smokeOpacity) : 0.26;
            const smokeLife = Number.isFinite(Number(dmgCfg.smokeLife)) ? Number(dmgCfg.smokeLife) : 112;
            const smokeDrift = Number.isFinite(Number(dmgCfg.smokeDrift)) ? Number(dmgCfg.smokeDrift) : 0.045;
            const smokeTailZ = Number.isFinite(Number(dmgCfg.smokeTailZ)) ? Number(dmgCfg.smokeTailZ) : -1.08;
            // Heavy (hp≤30) uses the same leak-smoke as medium so the airframe stays readable.
            if (ctx.hp[id] <= mediumHp) {
                if (step % smokeEvery === 0) {
                    const tailOff = new THREE.Vector3(0, 0.08, smokeTailZ).applyQuaternion(acQuat);
                    ctx.log.vfxTriggers.push({
                        type: 'puff', step: step, pos: acPos.clone().add(tailOff), rot: Math.random() * Math.PI * 2,
                        scale: smokeScale, opacity: smokeOpacity, life: smokeLife,
                        drift: new THREE.Vector3(0, 0.003, 1).applyQuaternion(acQuat).multiplyScalar(-smokeDrift)
                    });
                }
            }
        }
    });
}
