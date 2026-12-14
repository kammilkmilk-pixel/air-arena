// ============================================================================
// pair-doctrine.js — Stage C AI-AI Pair Contracts + Asuke_01 Path Pressure
// Standalone zero-Three-dependency module.
// Contracts: split | pinch | drag_trap | cover_engaged | strike_cover | pair_reset | solo_pressure
// Strictly soft-scores safe TAP candidates; NEVER weakens or overrides survival.
// ============================================================================
(function initPairDoctrine(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaPairDoctrine = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const CONTRACT_HOLD_TURNS = 2;
    const contractMemory = {};

    function resetMemory() {
        Object.keys(contractMemory).forEach((k) => { delete contractMemory[k]; });
    }

    function factionOf(id, teamsMap) {
        const t = teamsMap && teamsMap[id];
        if (t && t.faction) return String(t.faction).toLowerCase();
        const s = String(id || '').toLowerCase();
        if (s.startsWith('blue')) return 'blue';
        if (s.startsWith('red')) return 'red';
        return null;
    }

    function isAliveSnap(t) {
        if (!t || t.isDestroyed || t.matchActive === false) return false;
        if (typeof t.hp === 'number' && t.hp <= 0) return false;
        return !!(t.position && Number.isFinite(Number(t.position.x)));
    }

    function dist3(a, b) {
        if (!a || !b) return Infinity;
        return Math.hypot(
            (Number(a.x) || 0) - (Number(b.x) || 0),
            (Number(a.y) || 0) - (Number(b.y) || 0),
            (Number(a.z) || 0) - (Number(b.z) || 0)
        );
    }

    function horizCross(fromPos, fwd, targetPos) {
        if (!fromPos || !fwd || !targetPos) return 0;
        const fx = Number(fwd.x) || 0;
        const fz = Number(fwd.z) || 0;
        const tx = (Number(targetPos.x) || 0) - (Number(fromPos.x) || 0);
        const tz = (Number(targetPos.z) || 0) - (Number(fromPos.z) || 0);
        const fl = Math.hypot(fx, fz);
        const tl = Math.hypot(tx, tz);
        if (fl < 1e-4 || tl < 1e-4) return 0;
        // Positive = target to port/left (+joyX), negative = starboard/right (-joyX)
        return (fz * tx - fx * tz) / (fl * tl);
    }

    /**
     * Resolve the element partner for teamId (4v4 uses two 2-ship elements: 1↔2 and 3↔4).
     */
    function resolvePartnerId(teamId, battleState, matchMode) {
        const teamsMap = battleState && battleState.teams;
        if (!teamsMap || !teamId) return null;
        const fac = factionOf(teamId, teamsMap);
        if (!fac) return null;

        const elemPairs = {
            red: 'red2', red2: 'red',
            red3: 'red4', red4: 'red3',
            blue: 'blue2', blue2: 'blue',
            blue3: 'blue4', blue4: 'blue3'
        };
        const direct = elemPairs[teamId];
        if (direct && isAliveSnap(teamsMap[direct]) && factionOf(direct, teamsMap) === fac) {
            return direct;
        }
        // Fallback: nearest living ally on same faction (e.g. 3v3 or surviving wingman after element loss).
        const self = teamsMap[teamId];
        if (!self || !self.position) return null;
        let best = null;
        let bestD = Infinity;
        Object.keys(teamsMap).forEach((id) => {
            if (id === teamId) return;
            if (factionOf(id, teamsMap) !== fac) return;
            if (!isAliveSnap(teamsMap[id])) return;
            const d = dist3(self.position, teamsMap[id].position);
            if (d < bestD) {
                bestD = d;
                best = id;
            }
        });
        return best;
    }

    function elementKey(a, b) {
        if (!b) return String(a);
        return a < b ? `${a}|${b}` : `${b}|${a}`;
    }

    function hasLiveA2gStores(unit, liveTeam) {
        const src = (liveTeam && Array.isArray(liveTeam.pylons)) ? liveTeam : unit;
        if (!src || !Array.isArray(src.pylons)) return false;
        for (let i = 0; i < src.pylons.length; i++) {
            const p = src.pylons[i];
            if (!p || p.state === 'empty') continue;
            const wt = String(p.weaponType || '').toLowerCase();
            if (wt === 'bomb') return true;
            if (wt === 'rocket') {
                const ammo = p.ammo != null ? Number(p.ammo) : 1;
                if (ammo > 0) return true;
            }
        }
        return false;
    }

    function getLivingHostileGroundTargets(fac, battleState, optTargets) {
        let list = Array.isArray(optTargets) ? optTargets : null;
        if (!list && battleState && Array.isArray(battleState.groundTargets)) {
            list = battleState.groundTargets;
        }
        if (!list && typeof AirArenaGroundTargets !== 'undefined') {
            if (typeof AirArenaGroundTargets.list === 'function') list = AirArenaGroundTargets.list();
            else if (typeof AirArenaGroundTargets.getTargets === 'function') list = AirArenaGroundTargets.getTargets();
        }
        if (!Array.isArray(list) || !list.length) return [];
        const myFac = String(fac || '').toLowerCase();
        return list.filter((gt) => {
            if (!gt || gt.alive === false || gt.destroyed) return false;
            if (typeof gt.hp === 'number' && gt.hp <= 0) return false;
            const gx = Number(gt.x != null ? gt.x : (gt.position && gt.position.x));
            const gz = Number(gt.z != null ? gt.z : (gt.position && gt.position.z));
            if (!Number.isFinite(gx) || !Number.isFinite(gz)) return false;
            const gtFac = gt.faction ? String(gt.faction).toLowerCase() : null;
            if (myFac && gtFac && gtFac === myFac) return false;
            return true;
        });
    }

    function gtPos(gt) {
        if (gt && gt.position && Number.isFinite(Number(gt.position.x))) return gt.position;
        return { x: Number(gt && gt.x) || 0, y: Number(gt && gt.y) || 0, z: Number(gt && gt.z) || 0 };
    }

    /**
     * Select WE-GO pair contract (split / pinch / cover_engaged / pair_reset / solo_pressure).
     */
    function selectPairContract(teamId, battleState, opts = {}) {
        const teamsMap = battleState && battleState.teams;
        const self = teamsMap && teamsMap[teamId];
        if (!isAliveSnap(self)) return null;

        const fac = factionOf(teamId, teamsMap);
        const turnNo = Number(opts.turnNo != null ? opts.turnNo : (battleState && battleState.turn)) || 1;
        const matchMode = opts.matchMode || null;
        const currentTargetId = opts.currentTargetId || null;
        const isWeaponCommitted = !!opts.isWeaponCommitted;

        const hostiles = Object.keys(teamsMap).filter((id) => {
            if (id === teamId) return false;
            const f = factionOf(id, teamsMap);
            return f && f !== fac && isAliveSnap(teamsMap[id]);
        });
        if (!hostiles.length) return null;

        const hasValidCurrent = !!(currentTargetId && hostiles.includes(currentTargetId));
        const currentDist = hasValidCurrent ? dist3(self.position, teamsMap[currentTargetId].position) : Infinity;

        const nearestHostileOf = (unitId) => {
            const u = teamsMap[unitId];
            let best = hostiles[0];
            let bestD = Infinity;
            for (let i = 0; i < hostiles.length; i++) {
                const d = dist3(u.position, teamsMap[hostiles[i]].position);
                if (d < bestD) {
                    bestD = d;
                    best = hostiles[i];
                }
            }
            return { id: best, dist: bestD };
        };

        // Helper: never hijack a jet off a weapon-committed or close-range target to chase a far hostile.
        const preserveCommittedTarget = (result) => {
            if (!result || !hasValidCurrent || result.targetId === currentTargetId) return result;
            const candDist = result.targetId && teamsMap[result.targetId]
                ? dist3(self.position, teamsMap[result.targetId].position)
                : Infinity;
            const jumpTooFar = currentDist < 115 && candDist > currentDist + 45;
            if (isWeaponCommitted || jumpTooFar) {
                const crossCur = horizCross(self.position, self.forward, teamsMap[currentTargetId].position);
                return Object.assign({}, result, {
                    targetId: currentTargetId,
                    role: result.contract === 'pair_reset' ? 'extend' : 'press',
                    flankSide: crossCur >= 0 ? 1 : -1,
                    preservedCommit: true
                });
            }
            return result;
        };

        const partnerId = resolvePartnerId(teamId, battleState, matchMode);
        if (!partnerId) {
            const nh = nearestHostileOf(teamId);
            return preserveCommittedTarget({
                contract: 'solo_pressure',
                partnerId: null,
                targetId: nh.id,
                role: 'press',
                flankSide: 0,
                held: false
            });
        }

        const partner = teamsMap[partnerId];
        const myNear = nearestHostileOf(teamId);
        const partnerNear = nearestHostileOf(partnerId);
        const eKey = elementKey(teamId, partnerId);

        // 1) Urgent cover_engaged: partner is wounded (< 65 HP) or knife-range pressed (< 48m) with a hostile on them.
        const partnerPressed = (
            (partnerNear.dist < 68 && (Number(partner.hp) || 100) < 65) ||
            (partnerNear.dist < 48 && partnerNear.dist + 18 < myNear.dist)
        );
        if (partnerPressed && dist3(self.position, teamsMap[partnerNear.id].position) < 200) {
            const partnerSide = Math.sign(horizCross(partner.position, partner.forward, teamsMap[partnerNear.id].position)) || 1;
            return preserveCommittedTarget({
                contract: 'cover_engaged',
                partnerId,
                targetId: partnerNear.id,
                role: 'press',
                flankSide: -partnerSide,
                held: false
            });
        }

        // 2) Urgent pair_reset: both jets critically starved & damaged near enemies.
        const selfLow = (Number(self.ap) || 120) < 88 && (Number(self.hp) || 100) < 42;
        const partnerLow = (Number(partner.ap) || 120) < 88 && (Number(partner.hp) || 100) < 42;
        if (selfLow && partnerLow && Math.min(myNear.dist, partnerNear.dist) < 95) {
            return {
                contract: 'pair_reset',
                partnerId,
                targetId: hasValidCurrent ? currentTargetId : myNear.id,
                role: 'extend',
                flankSide: teamId < partnerId ? 1 : -1,
                held: false
            };
        }

        // 2.5) drag_trap: one wingman is closely pressed (< 88m) with lower energy/HP while partner is healthy & positioned to ambush (65..195m).
        const apSelf = Number(self.ap) || 120;
        const apPartner = Number(partner.ap) || 120;
        const hpSelf = Number(self.hp) || 100;
        const hpPartner = Number(partner.hp) || 100;
        const selfCanDrag = myNear.dist < 88 && (apSelf + 16 < apPartner || hpSelf + 12 < hpPartner) && apPartner >= 106 && hpPartner >= 55;
        const partnerCanDrag = partnerNear.dist < 88 && (apPartner + 16 < apSelf || hpPartner + 12 < hpSelf) && apSelf >= 106 && hpSelf >= 55;
        if (selfCanDrag || partnerCanDrag) {
            const dragId = selfCanDrag ? teamId : partnerId;
            const trapId = selfCanDrag ? partnerId : teamId;
            const attackerId = selfCanDrag ? myNear.id : partnerNear.id;
            const trapUnit = teamsMap[trapId];
            const dragUnit = teamsMap[dragId];
            const attacker = teamsMap[attackerId];
            const trapDist = dist3(trapUnit.position, attacker.position);
            if (trapDist >= 60 && trapDist <= 195) {
                // Drag laterally toward a vector that pulls the attacker across the trapper's nose.
                const dragCrossToTrap = horizCross(dragUnit.position, dragUnit.forward, trapUnit.position);
                const dragSide = dragCrossToTrap >= 0 ? 1 : -1;
                const trapCross = horizCross(trapUnit.position, trapUnit.forward, attacker.position);
                const trapSide = trapCross >= 0 ? 1 : -1;
                const byTeam = {
                    [dragId]: { targetId: attackerId, role: 'extend', flankSide: dragSide },
                    [trapId]: { targetId: attackerId, role: 'recommit', flankSide: trapSide }
                };
                contractMemory[eKey] = {
                    contract: 'drag_trap',
                    faction: fac,
                    untilTurn: turnNo + CONTRACT_HOLD_TURNS,
                    byTeam
                };
                const mine = byTeam[teamId];
                return preserveCommittedTarget({
                    contract: 'drag_trap',
                    partnerId,
                    targetId: mine.targetId,
                    role: mine.role,
                    flankSide: mine.flankSide,
                    held: false
                });
            }
        }

        // 2.6) strike_cover: ONLY when living hostile ground targets exist AND at least one jet in the pair has A2G stores.
        // Roadmap Stage C rule: never select without ground targets; striker owns A2G corridor, escort intercepts bandit nearest striker.
        // Layer 1 Theater Commander integration: if Commander explicitly assigned this element to air-only CAP/DEFEND_BASE/FLANK_SWEEP,
        // respect the strategic division of labor and keep this element on air superiority!
        const theaterOrder = opts.theaterOrder || null;
        const commanderAirOnly = !!(theaterOrder && (
            theaterOrder.mission === 'CAP_SWEEP' ||
            theaterOrder.mission === 'DEFEND_BASE' ||
            theaterOrder.mission === 'FLANK_SWEEP'
        ));
        const hostileGrounds = commanderAirOnly ? [] : getLivingHostileGroundTargets(fac, battleState, opts.groundTargets);
        if (hostileGrounds.length > 0) {
            const liveById = opts.liveTeamsById || null;
            const selfA2g = opts.selfHasA2g != null
                ? !!opts.selfHasA2g
                : hasLiveA2gStores(self, liveById && liveById[teamId]);
            const partnerA2g = opts.partnerHasA2g != null
                ? !!opts.partnerHasA2g
                : hasLiveA2gStores(partner, liveById && liveById[partnerId]);

            if (selfA2g || partnerA2g) {
                const nearestGtOf = (u) => {
                    let best = hostileGrounds[0];
                    let bestD = Infinity;
                    for (let i = 0; i < hostileGrounds.length; i++) {
                        const d = dist3(u.position, gtPos(hostileGrounds[i]));
                        if (d < bestD) {
                            bestD = d;
                            best = hostileGrounds[i];
                        }
                    }
                    return { gt: best, dist: bestD };
                };

                let strikerId;
                let escortId;
                if (selfA2g && !partnerA2g) {
                    strikerId = teamId;
                    escortId = partnerId;
                } else if (!selfA2g && partnerA2g) {
                    strikerId = partnerId;
                    escortId = teamId;
                } else {
                    // Both have A2G stores: deterministically assign element lead (lower id: red/red3/blue/blue3)
                    // as dedicated striker and wingman as dedicated air-cover escort so they never swap roles
                    // or overlap in the same strike corridor until the lead expends its A2G ordnance.
                    strikerId = teamId < partnerId ? teamId : partnerId;
                    escortId = strikerId === teamId ? partnerId : teamId;
                }

                const strikerUnit = teamsMap[strikerId];
                const escortUnit = teamsMap[escortId];
                const strikerNearHostile = nearestHostileOf(strikerId);
                const cmdGt = (theaterOrder && theaterOrder.preferredGroundTargetId)
                    ? hostileGrounds.find((g) => g && g.id === theaterOrder.preferredGroundTargetId)
                    : null;
                const chosenGt = cmdGt || nearestGtOf(strikerUnit).gt;

                // If striker is not knife-pressed (< 70m), run coordinated strike_cover!
                if (strikerNearHostile.dist >= 70) {
                    const escortCross = horizCross(escortUnit.position, escortUnit.forward, teamsMap[strikerNearHostile.id].position);
                    const escortSide = escortCross >= 0 ? 1 : -1;
                    const byTeam = {
                        [strikerId]: {
                            targetId: strikerNearHostile.id,
                            role: 'strike_run',
                            flankSide: 0,
                            strikeTargetId: (chosenGt && chosenGt.id) || 'gt'
                        },
                        [escortId]: {
                            targetId: strikerNearHostile.id,
                            role: 'escort_cover',
                            flankSide: escortSide,
                            strikeTargetId: (chosenGt && chosenGt.id) || 'gt'
                        }
                    };
                    contractMemory[eKey] = {
                        contract: 'strike_cover',
                        faction: fac,
                        untilTurn: turnNo + CONTRACT_HOLD_TURNS + 2,
                        byTeam
                    };
                    const mine = byTeam[teamId];
                    const res = {
                        contract: 'strike_cover',
                        partnerId,
                        targetId: mine.targetId,
                        role: mine.role,
                        flankSide: mine.flankSide,
                        strikeTargetId: mine.strikeTargetId,
                        held: false
                    };
                    return mine.role === 'strike_run' ? res : preserveCommittedTarget(res);
                }
            }
        }

        // Check WE-GO hold memory (2 turns) if assigned target is still alive.
        const prev = contractMemory[eKey];
        if (prev && turnNo <= prev.untilTurn && prev.byTeam && prev.byTeam[teamId]) {
            const heldEntry = prev.byTeam[teamId];
            if (heldEntry.targetId && hostiles.includes(heldEntry.targetId)) {
                const heldRes = {
                    contract: prev.contract,
                    partnerId,
                    targetId: heldEntry.targetId,
                    role: heldEntry.role,
                    flankSide: heldEntry.flankSide,
                    ...(heldEntry.strikeTargetId ? { strikeTargetId: heldEntry.strikeTargetId } : {}),
                    held: true
                };
                return heldRes.role === 'strike_run' ? heldRes : preserveCommittedTarget(heldRes);
            }
        }

        // 3) Multi-hostile decision: split if both hostiles are reasonably in play;
        //    if one hostile is isolated/close (< 130m) and the second is far (> 185m from both), PINCH the close one!
        //    In 3v3/4v4, deconflict against hostiles already claimed by sibling friendly elements this turn.
        const pairA = teamId < partnerId ? teamId : partnerId;
        const pairB = teamId < partnerId ? partnerId : teamId;
        const unitA = teamsMap[pairA];
        const unitB = teamsMap[pairB];

        let pinchTargetId = null;
        if (hostiles.length >= 2) {
            const siblingClaimed = new Set();
            if (hostiles.length >= 3) {
                Object.keys(contractMemory).forEach((k) => {
                    if (k === eKey) return;
                    const mem = contractMemory[k];
                    if (!mem || mem.faction !== fac || turnNo > mem.untilTurn || !mem.byTeam) return;
                    Object.values(mem.byTeam).forEach((entry) => {
                        if (entry && entry.targetId) siblingClaimed.add(entry.targetId);
                    });
                });
            }
            const unclaimed = hostiles.filter((hid) => !siblingClaimed.has(hid));
            const pool = unclaimed.length >= 2 ? unclaimed : hostiles;

            // Pick best 2 hostiles closest to this pair (preferring sibling-unclaimed targets in 4v4).
            const scoredHostiles = pool.map((hid) => {
                const dA = dist3(unitA.position, teamsMap[hid].position);
                const dB = dist3(unitB.position, teamsMap[hid].position);
                return { id: hid, dA, dB, dMin: Math.min(dA, dB), dSum: dA + dB };
            }).sort((a, b) => a.dSum - b.dSum);
            const h1 = scoredHostiles[0];
            const h2 = scoredHostiles[1];

            if (h1.dMin < 130 && h2.dMin > 185) {
                pinchTargetId = h1.id;
            } else {
                const e1 = h1.id;
                const e2 = h2.id;
                const cost12 = h1.dA + h2.dB;
                const cost21 = h2.dA + h1.dB;
                const tgtA = cost12 <= cost21 ? e1 : e2;
                const tgtB = cost12 <= cost21 ? e2 : e1;

                const crossA = horizCross(unitA.position, unitA.forward, teamsMap[tgtA].position);
                const sideA = crossA >= 0 ? 1 : -1;
                const byTeam = {
                    [pairA]: { targetId: tgtA, role: 'press', flankSide: sideA },
                    [pairB]: { targetId: tgtB, role: 'press', flankSide: -sideA }
                };
                contractMemory[eKey] = {
                    contract: 'split',
                    faction: fac,
                    untilTurn: turnNo + CONTRACT_HOLD_TURNS,
                    byTeam
                };
                const mine = byTeam[teamId];
                return preserveCommittedTarget({
                    contract: 'split',
                    partnerId,
                    targetId: mine.targetId,
                    role: mine.role,
                    flankSide: mine.flankSide,
                    held: false
                });
            }
        }

        // 4) Single exposed hostile (2v1 / 1 hostile remaining / isolated close hostile): pinch — 2-axis squeeze!
        const loneId = pinchTargetId || hostiles[0];
        const lone = teamsMap[loneId];
        const distA = dist3(unitA.position, lone.position);
        const distB = dist3(unitB.position, lone.position);
        const pressId = distA <= distB ? pairA : pairB;
        const flankId = pressId === pairA ? pairB : pairA;

        const pressUnit = teamsMap[pressId];
        const flankUnit = teamsMap[flankId];
        const pressCross = horizCross(pressUnit.position, pressUnit.forward, lone.position);
        const pressSide = pressCross >= 0 ? 1 : -1;
        // Flanker takes the opposite lateral side to build a 2-axis pincer!
        const flankCross = horizCross(flankUnit.position, flankUnit.forward, lone.position);
        const flankSide = Math.abs(flankCross) > 0.2 ? (flankCross >= 0 ? 1 : -1) : -pressSide;
        const resolvedFlankSide = flankSide === pressSide ? -pressSide : flankSide;

        const byTeam = {
            [pressId]: { targetId: loneId, role: 'press', flankSide: pressSide },
            [flankId]: { targetId: loneId, role: 'seek_angle', flankSide: resolvedFlankSide }
        };
        contractMemory[eKey] = {
            contract: 'pinch',
            faction: fac,
            untilTurn: turnNo + CONTRACT_HOLD_TURNS,
            byTeam
        };
        const mine = byTeam[teamId];
        return preserveCommittedTarget({
            contract: 'pinch',
            partnerId,
            targetId: mine.targetId,
            role: mine.role,
            flankSide: mine.flankSide,
            held: false
        });
    }

    /**
     * Asuke_01 Path Pressure Scoring (strictly soft-scores safe TAP candidates).
     * Never overrides building/terrain/midair/energy survival.
     */
    function scorePressureCandidate(score, evalResult, candidate, ctx = {}) {
        const base = Number(score) || 0;
        if (!evalResult || !candidate) return base;

        // Hard survival & energy yield: never steer a jet into buildings, dirt, or stall.
        if (evalResult.buildingHit || evalResult.twoTurnBuildingHit || evalResult.twoTurnTrap || evalResult.midairHit) {
            return base;
        }
        const minAlt = Number(evalResult.minAltitude);
        if (Number.isFinite(minAlt) && minAlt < 14) return base;
        if (ctx.hardContact || ctx.hardBuilding || ctx.groundRisk || ctx.energyCritical) return base;
        const coverInfo = ctx.coverInfo || {};
        const risk = coverInfo.collisionRisk || ctx.collisionRisk || 'low';
        if (risk === 'high') return base;
        const finalAP = Number(evalResult.finalAP);
        if (Number.isFinite(finalAP) && finalAP < 78) return base;

        const st = String(candidate.state || '');
        const joyX = Number(candidate.joyX) || 0;
        const distance = Number(ctx.distance);
        const startAngle = Number(ctx.angleDeg);
        const finalAngle = Number(evalResult.finalAngleDeg);
        const contract = ctx._pairContract || null;

        let delta = 0;

        // 1) Lead-intercept angle conversion (closes wide tangent orbits into real firing cones).
        if (Number.isFinite(distance) && distance >= 24 && distance <= 220) {
            const isOffensiveTap = (
                st === 'tacticalLeadIntercept' ||
                st === 'tacticalCorridorCut' ||
                st === 'tacticalLagPursuit' ||
                st === 'tacticalBeamReposition'
            );
            if (isOffensiveTap && Number.isFinite(finalAngle)) {
                if (finalAngle <= 12) delta += 20;
                else if (finalAngle <= 22) delta += 14;
                else if (finalAngle <= 34) delta += 7;

                if (Number.isFinite(startAngle) && finalAngle < startAngle - 8) {
                    delta += 8;
                }
            }
            // Discourage passive outer cruise/perch when we have plenty of energy and clear airspace.
            if (
                (st === 'tacticalEnergyCruise' || st === 'tacticalHighPerch') &&
                distance > 90 &&
                (!Number.isFinite(finalAP) || finalAP >= 102) &&
                risk === 'low'
            ) {
                delta -= 12;
            }
        }

        // 2) Pair contract coordination (split / pinch / drag_trap / cover_engaged).
        if (contract) {
            if (contract.contract === 'pinch') {
                if (contract.role === 'press') {
                    if (st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') delta += 10;
                } else if (contract.role === 'seek_angle' && contract.flankSide) {
                    const turnSide = Math.sign(joyX);
                    if (turnSide === contract.flankSide && Math.abs(joyX) >= 0.25) delta += 12;
                    else if (turnSide === -contract.flankSide && Math.abs(joyX) >= 0.35) delta -= 8;
                }
            } else if (contract.contract === 'drag_trap') {
                if (contract.role === 'recommit') {
                    if ((st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(finalAngle) && finalAngle <= 28) {
                        delta += 14;
                    }
                } else if (contract.role === 'extend') {
                    if (st === 'tacticalEnergyCruise' || st === 'tacticalBeamReposition') {
                        const turnSide = Math.sign(joyX);
                        if (!contract.flankSide || turnSide === contract.flankSide) delta += 10;
                    }
                }
            } else if (contract.contract === 'strike_cover') {
                if (contract.role === 'escort_cover') {
                    if ((st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(finalAngle) && finalAngle <= 26) {
                        delta += 14;
                    } else if ((st === 'tacticalLagPursuit' || st === 'tacticalBeamReposition') && Number.isFinite(startAngle) && Number.isFinite(finalAngle) && finalAngle < startAngle - 6) {
                        delta += 8;
                    }
                }
            } else if (contract.contract === 'cover_engaged') {
                if ((st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(finalAngle) && finalAngle <= 26) {
                    delta += 12;
                }
            } else if (contract.contract === 'split') {
                if ((st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut' || st === 'tacticalLagPursuit') && Number.isFinite(finalAngle) && finalAngle <= 24) {
                    delta += 6;
                }
            } else if (contract.contract === 'pair_reset') {
                if (st === 'tacticalEnergyCruise') delta += 12;
            }
        }

        // 2.5) Theater Commander DEFEND_BASE urgency & Asuke_03 asset-loss tactical biases (within [-16, +34] cap).
        const tOrder = ctx._theaterOrder || null;
        if (tOrder && tOrder.mission === 'DEFEND_BASE' && (st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(finalAngle) && finalAngle <= 26) {
            delta += 6;
        }
        if (tOrder && tOrder.assetLossDoctrine) {
            // Skyline energy discipline: only climb over 61m skyscrapers during pure long-range transit (>180m)
            // so we NEVER interfere with 120-180m FOX-1 / FOX-2 nose alignment and launch envelopes!
            const curAlt = Number(ctx.altitude);
            const joyY = Number(candidate.joyY) || 0;
            if (Number.isFinite(ctx.distance) && ctx.distance > 180) {
                if (Number.isFinite(curAlt) && curAlt < 66) {
                    if (joyY >= 0.08 && joyY <= 0.48 && (!Number.isFinite(minAlt) || minAlt >= curAlt - 2)) {
                        delta += 10;
                    } else if (joyY < -0.08) {
                        delta -= 6;
                    }
                }
                if (Number.isFinite(minAlt) && minAlt >= 64 && minAlt <= 86) {
                    delta += 6;
                }
            }
            // Kill-conversion focus: convert wounded 100pt enemy fighters aggressively in clear airspace!
            if (tOrder.targetWounded && (st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(finalAngle) && finalAngle <= 26) {
                delta += 10;
            }
        }
        if (tOrder && tOrder.preserveAirframe) {
            // Endgame / dry wounded airframe preservation: gentle stand-off bias at knife range (<55m) only,
            // never starving mid-range (60-180m) offensive shots!
            if (st === 'tacticalEnergyCruise' || st === 'tacticalLagPursuit') {
                delta += 8;
            } else if ((st === 'tacticalLeadIntercept' || st === 'tacticalCorridorCut') && Number.isFinite(ctx.distance) && ctx.distance < 55) {
                delta -= 6;
            }
        }

        // Cap pressure bias so survival (-80/-60) & arena envelope always stay authoritative.
        delta = Math.max(-16, Math.min(34, delta));
        if (delta !== 0 || contract) {
            const cName = contract ? contract.contract : 'solo';
            const rName = contract ? contract.role : 'press';
            const fTag = contract && contract.flankSide ? (contract.flankSide > 0 ? 'L' : 'R') : '-';
            ctx._pairDoctrineNote = `pairDoctrine: contract=${cName} role=${rName} flank=${fTag} dScore=${delta >= 0 ? '+' : ''}${delta}`;
        }
        return base + delta;
    }

    /**
     * Decide whether flat alignFirst should cleanly yield to 3D predictive TAP (only in clear, safe airspace).
     * Prevents 4-turn pure-pursuit stalls on wide maps (e.g. nyc_theater) while preserving close-in shot alignment.
     */
    function shouldYieldAlignToTap(contract, ctx = {}) {
        if (!ctx) return false;
        const risk = (ctx.coverInfo && ctx.coverInfo.collisionRisk) || ctx.collisionRisk || 'high';
        if (risk !== 'low') return false;
        if (ctx.hardBuildingContact || ctx.lineOfSightBlocked || ctx.hasArmedMissileLock) return false;

        const alt = Number(ctx.altitude);
        const ap = Number(ctx.ap);
        const dist = Number(ctx.distance);
        const ang = Number(ctx.angleDeg);
        if (!Number.isFinite(alt) || alt < 28) return false;
        if (!Number.isFinite(ap) || ap < 100) return false;
        if (!Number.isFinite(dist) || dist < 80 || dist > 220) return false;
        if (!Number.isFinite(ang) || ang < 40 || ang > 95) return false;

        if (contract) {
            if (contract.contract === 'pinch' && contract.role === 'seek_angle') return true;
            if (contract.contract === 'drag_trap' && (contract.role === 'recommit' || contract.role === 'extend')) return true;
            if (contract.contract === 'strike_cover' && contract.role === 'escort_cover') return true;
        }
        // Wide-field tangent/offset approaches: let TAP cut a lead-intercept corridor instead of flat alignFirst.
        return dist >= 105 && ang >= 50;
    }

    /**
     * Rear-quarter offset cut when FOX-2 launch is held strictly for front-aspect (6° head-on squeeze).
     * Never overrides urban/low-altitude/safetyFilter sticks; replaces dead-straight overshoot (|joyX|<0.35)
     * with a clean lateral arc toward the enemy's rear quarter while keeping pylons powered.
     */
    function computeFox2FrontOffsetStick(action, ctx = {}) {
        if (!action || !ctx) return null;
        if (ctx.safetyOverride || ctx.lineOfSightBlocked) return null;
        const risk = (ctx.coverInfo && ctx.coverInfo.collisionRisk) || ctx.collisionRisk || 'high';
        if (risk !== 'low') return null;

        const coverDist = Number(ctx.coverDistance);
        if (Number.isFinite(coverDist) && coverDist < 38) return null;
        const alt = Number(ctx.altitude);
        if (!Number.isFinite(alt) || alt < 28) return null;
        const ap = Number(ctx.ap);
        if (Number.isFinite(ap) && ap < 95) return null;
        const dist = Number(ctx.distance);
        if (!Number.isFinite(dist) || dist < 32 || dist > 130) return null;

        // Only replace flat dead-straight overshoot sticks; preserve intentional hard defensive/evasive turns.
        const curJoyX = Number(action.joyX) || 0;
        if (Math.abs(curJoyX) >= 0.35) return null;

        const contract = ctx.contract || null;
        let side = (contract && contract.flankSide) ? Math.sign(contract.flankSide) : 0;
        if (!side && Math.abs(curJoyX) > 0.04) side = Math.sign(curJoyX);
        if (!side) side = (String(ctx.teamId || '').endsWith('2') || String(ctx.teamId || '').endsWith('4')) ? -1 : 1;

        const curJoyY = Number(action.joyY) || 0;
        const joyX = Number((side * 0.52).toFixed(2));
        const joyY = Number(Math.max(-0.16, Math.min(0.24, curJoyY)).toFixed(2));
        const roll = Number((side * (Math.PI / 6)).toFixed(3));
        return {
            side,
            joyX,
            joyY,
            roll,
            throttle: Math.min(Number(action.throttle) || 4, 4),
            powerPylons: true,
            note: `pairDoctrine: fox2FrontOffset side=${side > 0 ? 'L' : 'R'} joyX=${joyX} dist=${Math.round(dist)}`
        };
    }

    return {
        CONTRACT_HOLD_TURNS,
        resetMemory,
        resolvePartnerId,
        selectPairContract,
        scorePressureCandidate,
        shouldYieldAlignToTap,
        computeFox2FrontOffsetStick
    };
});
