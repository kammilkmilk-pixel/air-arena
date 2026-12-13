// ============================================================================
// pair-doctrine.js — Stage C AI-AI Pair Contracts + Asuke_01 Path Pressure
// Standalone zero-Three-dependency module.
// Contracts: split | pinch | cover_engaged | pair_reset | solo_pressure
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

        // 1) Urgent cover_engaged: partner is closely pressed (< 68m) or wounded (< 65 HP) with a hostile on them.
        const partnerPressed = partnerNear.dist < 68 && (
            (Number(partner.hp) || 100) < 65 ||
            partnerNear.dist + 18 < myNear.dist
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

        // Check WE-GO hold memory (2 turns) if assigned target is still alive.
        const prev = contractMemory[eKey];
        if (prev && turnNo <= prev.untilTurn && prev.byTeam && prev.byTeam[teamId]) {
            const heldEntry = prev.byTeam[teamId];
            if (heldEntry.targetId && hostiles.includes(heldEntry.targetId)) {
                return preserveCommittedTarget({
                    contract: prev.contract,
                    partnerId,
                    targetId: heldEntry.targetId,
                    role: heldEntry.role,
                    flankSide: heldEntry.flankSide,
                    held: true
                });
            }
        }

        // 3) Multi-hostile decision: split if both hostiles are reasonably in play;
        //    if one hostile is isolated/close (< 130m) and the second is far (> 185m from both), PINCH the close one!
        const pairA = teamId < partnerId ? teamId : partnerId;
        const pairB = teamId < partnerId ? partnerId : teamId;
        const unitA = teamsMap[pairA];
        const unitB = teamsMap[pairB];

        let pinchTargetId = null;
        if (hostiles.length >= 2) {
            // Pick best 2 hostiles closest to this pair.
            const scoredHostiles = hostiles.map((hid) => {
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
        if (Number.isFinite(distance) && distance >= 24 && distance <= 210) {
            const isOffensiveTap = (
                st === 'tacticalLeadIntercept' ||
                st === 'tacticalCutInside' ||
                st === 'tacticalLagPursuit' ||
                st === 'tacticalBeamReposition'
            );
            if (isOffensiveTap && Number.isFinite(finalAngle)) {
                if (finalAngle <= 12) delta += 20;
                else if (finalAngle <= 20) delta += 13;
                else if (finalAngle <= 32) delta += 6;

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

        // 2) Pair contract coordination (split / pinch / cover_engaged).
        if (contract) {
            if (contract.contract === 'pinch') {
                if (contract.role === 'press') {
                    if (st === 'tacticalLeadIntercept' || st === 'tacticalCutInside') delta += 10;
                } else if (contract.role === 'seek_angle' && contract.flankSide) {
                    const turnSide = Math.sign(joyX);
                    if (turnSide === contract.flankSide && Math.abs(joyX) >= 0.25) delta += 12;
                    else if (turnSide === -contract.flankSide && Math.abs(joyX) >= 0.35) delta -= 8;
                }
            } else if (contract.contract === 'cover_engaged') {
                if ((st === 'tacticalLeadIntercept' || st === 'tacticalCutInside') && Number.isFinite(finalAngle) && finalAngle <= 26) {
                    delta += 12;
                }
            } else if (contract.contract === 'split') {
                if ((st === 'tacticalLeadIntercept' || st === 'tacticalCutInside' || st === 'tacticalLagPursuit') && Number.isFinite(finalAngle) && finalAngle <= 24) {
                    delta += 6;
                }
            } else if (contract.contract === 'pair_reset') {
                if (st === 'tacticalEnergyCruise') delta += 12;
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

    return {
        CONTRACT_HOLD_TURNS,
        resetMemory,
        resolvePartnerId,
        selectPairContract,
        scorePressureCandidate
    };
});
