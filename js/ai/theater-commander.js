// ============================================================================
// theater-commander.js — Layer 1 Faction Strategic AI (Asuke_02)
// Standalone zero-Three-dependency Theater Command module.
// Sits ABOVE pair-doctrine.js (Layer 2) & pilot-ai.js (Layer 3):
//   - Two-element division of labor (CAP_SWEEP / DEFEND_BASE / SEAD / STRIKE_FLAGS / FLANK_SWEEP)
//   - Ground priority arbitration: AAA (SEAD) vs Runway Flags (STRIKE_FLAGS)
//   - Simultaneous Air vs Ground threat arbitration
//   - RTB_REARM landing & adaptive rearm loadout selection in base-flags mode
// Strictly issues strategic mission orders; NEVER weakens survival/collision gates.
// ============================================================================
(function initTheaterCommander(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaTheaterCommander = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const PLAN_HOLD_TURNS = 3;
    const MISSIONS = Object.freeze([
        'CAP_SWEEP',
        'FLANK_SWEEP',
        'DEFEND_BASE',
        'SEAD',
        'STRIKE_FLAGS',
        'RTB_REARM'
    ]);

    const factionMemory = {};

    function resetMemory() {
        Object.keys(factionMemory).forEach((k) => { delete factionMemory[k]; });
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

    function distXZ(a, b) {
        if (!a || !b) return Infinity;
        return Math.hypot(
            (Number(a.x) || 0) - (Number(b.x) || 0),
            (Number(a.z) || 0) - (Number(b.z) || 0)
        );
    }

    function gtPos(gt) {
        if (gt && gt.position && Number.isFinite(Number(gt.position.x))) return gt.position;
        return { x: Number(gt && gt.x) || 0, y: Number(gt && gt.y) || 0, z: Number(gt && gt.z) || 0 };
    }

    function inspectStores(unit, liveTeam) {
        const src = (liveTeam && Array.isArray(liveTeam.pylons)) ? liveTeam : unit;
        const out = { fox1: 0, fox2: 0, rocket: 0, bomb: 0, a2a: 0, a2g: 0, total: 0 };
        if (!src || !Array.isArray(src.pylons)) return out;
        for (let i = 0; i < src.pylons.length; i++) {
            const p = src.pylons[i];
            if (!p || p.state === 'empty') continue;
            const wt = String(p.weaponType || '').toLowerCase();
            if (wt === 'fox1') { out.fox1++; out.a2a++; out.total++; }
            else if (wt === 'fox2') { out.fox2++; out.a2a++; out.total++; }
            else if (wt === 'bomb') { out.bomb++; out.a2g++; out.total++; }
            else if (wt === 'rocket') {
                const ammo = p.ammo != null ? Number(p.ammo) : 1;
                if (ammo > 0) { out.rocket++; out.a2g++; out.total++; }
            }
        }
        return out;
    }

    function elementIdOf(teamId) {
        const s = String(teamId || '').toLowerCase();
        if (s.endsWith('3') || s.endsWith('4')) return 2;
        return 1;
    }

    function resolveElements(faction, teamsMap) {
        const fac = String(faction || '').toLowerCase();
        const el1 = [];
        const el2 = [];
        Object.keys(teamsMap || {}).forEach((id) => {
            if (factionOf(id, teamsMap) !== fac) return;
            if (!isAliveSnap(teamsMap[id])) return;
            if (elementIdOf(id) === 2) el2.push(id);
            else el1.push(id);
        });
        el1.sort();
        el2.sort();
        return { el1, el2 };
    }

    function getGroundTargetsSnapshot(opts, battleState) {
        if (Array.isArray(opts.groundTargets)) return opts.groundTargets;
        if (battleState && Array.isArray(battleState.groundTargets)) return battleState.groundTargets;
        if (typeof AirArenaGroundTargets !== 'undefined') {
            if (typeof AirArenaGroundTargets.list === 'function') return AirArenaGroundTargets.list({ includeDestroyed: true });
            if (typeof AirArenaGroundTargets.getTargets === 'function') return AirArenaGroundTargets.getTargets();
        }
        return [];
    }

    function isLivingGt(gt) {
        return !!(gt && gt.alive !== false && !gt.destroyed && (gt.hp == null || gt.hp > 0));
    }

    /**
     * Decide ground target priority: SEAD (destroy enemy AAA first) vs STRIKE_FLAGS (destroy enemy flags directly).
     */
    function selectGroundObjective(elementIds, teamsMap, liveById, enemyGrounds) {
        const livingFlags = enemyGrounds.filter((g) => isLivingGt(g) && g.kind === 'flag');
        const livingAaas = enemyGrounds.filter((g) => isLivingGt(g) && g.kind === 'aaa');
        const livingOther = enemyGrounds.filter((g) => isLivingGt(g) && g.kind !== 'flag' && g.kind !== 'aaa');

        if (!livingFlags.length && !livingAaas.length && !livingOther.length) {
            return null;
        }

        // Compute element centroid + ordnance capabilities
        let cx = 0, cz = 0, n = 0;
        let hasBomb = false;
        let hasAnyA2g = false;
        elementIds.forEach((id) => {
            const u = teamsMap[id];
            if (!u || !u.position) return;
            cx += Number(u.position.x) || 0;
            cz += Number(u.position.z) || 0;
            n++;
            const st = inspectStores(u, liveById && liveById[id]);
            if (st.bomb > 0) hasBomb = true;
            if (st.a2g > 0) hasAnyA2g = true;
        });
        const refPos = n > 0 ? { x: cx / n, y: 50, z: cz / n } : { x: 0, y: 50, z: 0 };
        const nearestOf = (arr) => {
            let best = arr[0];
            let bestD = Infinity;
            for (let i = 0; i < arr.length; i++) {
                const d = distXZ(refPos, gtPos(arr[i]));
                if (d < bestD) { bestD = d; best = arr[i]; }
            }
            return best;
        };

        // 1) Finishing blow: enemy has only 1 flag left -> FLAG RUSH immediately!
        if (livingFlags.length === 1) {
            return {
                mission: 'STRIKE_FLAGS',
                target: livingFlags[0],
                targetKind: 'flag',
                why: 'finish_last_flag'
            };
        }

        // 2) Enemy has >= 2 flags AND living AAA defenses:
        //    - If approaching with rockets/gun (no stand-off bombs), SEAD nearest AAA first to open a safe corridor!
        //    - If carrying bombs, strike nearest flag directly (bombs drop safely from altitude/stand-off).
        if (livingFlags.length >= 2) {
            if (livingAaas.length > 0 && !hasBomb) {
                return {
                    mission: 'SEAD',
                    target: nearestOf(livingAaas),
                    targetKind: 'aaa',
                    why: 'suppress_aaa_before_flags'
                };
            }
            return {
                mission: 'STRIKE_FLAGS',
                target: nearestOf(livingFlags),
                targetKind: 'flag',
                why: hasBomb ? 'bomb_run_on_flag' : 'aaa_clear_strike_flag'
            };
        }

        // 3) Standard map (no flags, only base AAA / radar / depot): suppress AAA first if alive, else nearest base facility.
        if (livingAaas.length > 0 && hasAnyA2g) {
            return {
                mission: 'SEAD',
                target: nearestOf(livingAaas),
                targetKind: 'aaa',
                why: 'suppress_base_aaa'
            };
        }
        if (livingOther.length > 0 && hasAnyA2g) {
            return {
                mission: 'SEAD',
                target: nearestOf(livingOther),
                targetKind: livingOther[0].kind || 'radar',
                why: 'strike_base_facility'
            };
        }
        return null;
    }

    /**
     * Choose adaptive 4-pylon loadout when an AI aircraft lands & rearms on a friendly checkpoint.
     */
    function chooseRearmPylons(mission) {
        if (mission === 'STRIKE_FLAGS' || mission === 'SEAD') {
            return ['bomb', 'fox2', 'fox2', 'rocket'];
        }
        return ['fox1', 'fox2', 'fox2', 'fox1'];
    }

    /**
     * Build faction-wide strategic plan across Element 1 & Element 2 (WE-GO held for PLAN_HOLD_TURNS).
     */
    function planFactionStrategy(faction, battleState, opts = {}) {
        const fac = String(faction || '').toLowerCase();
        const teamsMap = battleState && battleState.teams;
        if (!fac || !teamsMap) return null;

        const turnNo = Number(opts.turnNo != null ? opts.turnNo : (battleState && battleState.turn)) || 1;
        const liveById = opts.liveTeamsById || null;
        const allGts = getGroundTargetsSnapshot(opts, battleState);
        const isBaseFlags = opts.gameRule === 'base-flags' ||
            (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.isBaseFlagsMode && AirArenaBaseFlags.isBaseFlagsMode()) ||
            allGts.some((g) => g && g.kind === 'flag');

        const { el1, el2 } = resolveElements(fac, teamsMap);
        const friendlies = [...el1, ...el2];
        const hostiles = Object.keys(teamsMap).filter((id) => {
            const f = factionOf(id, teamsMap);
            return f && f !== fac && isAliveSnap(teamsMap[id]);
        });
        if (!friendlies.length || !hostiles.length) return null;

        const ownGrounds = allGts.filter((g) => g && String(g.faction || '').toLowerCase() === fac);
        const enemyGrounds = allGts.filter((g) => g && String(g.faction || '').toLowerCase() && String(g.faction || '').toLowerCase() !== fac);
        const ownFlagsAlive = ownGrounds.filter((g) => isLivingGt(g) && g.kind === 'flag');
        const enemyFlagsAlive = enemyGrounds.filter((g) => isLivingGt(g) && g.kind === 'flag');

        // Home base center (mean of living friendly flags, or friendly grounds, or null)
        const baseRefs = ownFlagsAlive.length ? ownFlagsAlive : ownGrounds.filter(isLivingGt);
        let baseCenter = null;
        if (baseRefs.length) {
            let bx = 0, bz = 0;
            baseRefs.forEach((g) => { bx += Number(g.x) || 0; bz += Number(g.z) || 0; });
            baseCenter = { x: bx / baseRefs.length, y: 30, z: bz / baseRefs.length };
        }

        // Detect base intruder (enemy jet within 190m of our living base/flags, prioritizing A2G-armed enemies!)
        let baseIntruder = null;
        let intruderScore = Infinity;
        if (baseCenter) {
            hostiles.forEach((hid) => {
                const hu = teamsMap[hid];
                const d = distXZ(hu.position, baseCenter);
                const hStores = inspectStores(hu, liveById && liveById[hid]);
                const effDist = hStores.a2g > 0 ? d * 0.72 : d;
                if (d < 195 && effDist < intruderScore) {
                    intruderScore = effDist;
                    baseIntruder = { id: hid, dist: d, hasA2g: hStores.a2g > 0 };
                }
            });
        }

        const baseCrisis = !!(baseCenter && (
            (isBaseFlags && ownFlagsAlive.length === 1) ||
            (baseIntruder && baseIntruder.dist < 165)
        ));

        // Reuse held strategic plan if still valid and no new base crisis occurred
        const prev = factionMemory[fac];
        if (prev && turnNo <= prev.untilTurn && !baseCrisis) {
            const gtStillValid = (elPlan) => !elPlan || !elPlan.groundTargetId || enemyGrounds.some((g) => g.id === elPlan.groundTargetId && isLivingGt(g));
            if (gtStillValid(prev.elements[1]) && gtStillValid(prev.elements[2])) {
                return Object.assign({}, prev, { held: true });
            }
        }

        // Pick priority air targets (prefer A2G strikers & closest enemies to base/midfield)
        const rankHostilesForCap = (elemIds) => {
            let cx = 0, cz = 0;
            elemIds.forEach((id) => { cx += Number(teamsMap[id].position.x) || 0; cz += Number(teamsMap[id].position.z) || 0; });
            const ref = elemIds.length ? { x: cx / elemIds.length, y: 50, z: cz / elemIds.length } : { x: 0, y: 50, z: 0 };
            return hostiles.map((hid) => {
                const hu = teamsMap[hid];
                const d = dist3(ref, hu.position);
                const hs = inspectStores(hu, liveById && liveById[hid]);
                const baseD = baseCenter ? distXZ(hu.position, baseCenter) : 300;
                const priority = d - (hs.a2g > 0 ? 45 : 0) - (baseD < 180 ? 35 : 0);
                return { id: hid, priority };
            }).sort((a, b) => a.priority - b.priority);
        };

        const elemA2gCount = (ids) => ids.reduce((acc, id) => acc + inspectStores(teamsMap[id], liveById && liveById[id]).a2g, 0);
        const elemAvgDistToBase = (ids) => {
            if (!baseCenter || !ids.length) return Infinity;
            return ids.reduce((acc, id) => acc + distXZ(teamsMap[id].position, baseCenter), 0) / ids.length;
        };

        const elements = { 1: null, 2: null };
        const hasTwoElements = el1.length > 0 && el2.length > 0;

        if (hasTwoElements) {
            const a2g1 = elemA2gCount(el1);
            const a2g2 = elemA2gCount(el2);
            const groundObj1 = selectGroundObjective(el1, teamsMap, liveById, enemyGrounds);
            const groundObj2 = selectGroundObjective(el2, teamsMap, liveById, enemyGrounds);
            const canRunGroundOp = !!(isBaseFlags || a2g1 > 0 || a2g2 > 0) && !!(groundObj1 || groundObj2);

            if (baseCrisis && baseIntruder) {
                // Assign closer element to DEFEND_BASE; other element counter-strikes or sweeps!
                const defEl = elemAvgDistToBase(el1) <= elemAvgDistToBase(el2) ? 1 : 2;
                const offEl = defEl === 1 ? 2 : 1;
                const offIds = offEl === 1 ? el1 : el2;
                const offGround = offEl === 1 ? groundObj1 : groundObj2;
                const offHasStrike = (offEl === 1 ? a2g1 : a2g2) > 0 || (isBaseFlags && enemyFlagsAlive.length === 1);

                elements[defEl] = {
                    mission: 'DEFEND_BASE',
                    preferredAirTargetId: baseIntruder.id,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: ownFlagsAlive.length === 1 ? 'last_flag_defense' : 'intercept_base_intruder'
                };
                if (offHasStrike && offGround) {
                    elements[offEl] = {
                        mission: offGround.mission,
                        preferredAirTargetId: rankHostilesForCap(offIds)[0].id,
                        groundTargetId: offGround.target.id,
                        groundTargetKind: offGround.targetKind,
                        why: `counter_${offGround.why}`
                    };
                } else {
                    const ranked = rankHostilesForCap(offIds);
                    const altTgt = ranked.find((r) => r.id !== baseIntruder.id) || ranked[0];
                    elements[offEl] = {
                        mission: 'CAP_SWEEP',
                        preferredAirTargetId: altTgt.id,
                        groundTargetId: null,
                        groundTargetKind: null,
                        why: 'counter_cap_sweep'
                    };
                }
            } else if (canRunGroundOp && (a2g1 > 0 || a2g2 > 0 || isBaseFlags)) {
                // Classic 4v4 Combined Arms: one element owns CAP_SWEEP, the A2G-heavier (or Element 2) owns SEAD/STRIKE_FLAGS!
                const strikeEl = (a2g1 > a2g2) ? 1 : 2;
                const capEl = strikeEl === 1 ? 2 : 1;
                const capIds = capEl === 1 ? el1 : el2;
                const strikeIds = strikeEl === 1 ? el1 : el2;
                const groundObj = strikeEl === 1 ? groundObj1 : groundObj2;

                const capRanked = rankHostilesForCap(capIds);
                elements[capEl] = {
                    mission: 'CAP_SWEEP',
                    preferredAirTargetId: capRanked[0].id,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: 'element_cap_air_superiority'
                };
                if (groundObj) {
                    elements[strikeEl] = {
                        mission: groundObj.mission,
                        preferredAirTargetId: rankHostilesForCap(strikeIds)[0].id,
                        groundTargetId: groundObj.target.id,
                        groundTargetKind: groundObj.targetKind,
                        why: groundObj.why
                    };
                } else {
                    const flankTgt = capRanked[1] || capRanked[0];
                    elements[strikeEl] = {
                        mission: 'FLANK_SWEEP',
                        preferredAirTargetId: flankTgt.id,
                        groundTargetId: null,
                        groundTargetKind: null,
                        why: 'element_flank_pressure'
                    };
                }
            } else {
                // Pure 4v4 Air-to-Air (no ground objectives): Element 1 primary CAP_SWEEP, Element 2 FLANK_SWEEP on distinct threat!
                const r1 = rankHostilesForCap(el1);
                const r2 = rankHostilesForCap(el2);
                const t1 = r1[0].id;
                const t2 = (r2.find((r) => r.id !== t1) || r2[0]).id;
                elements[1] = {
                    mission: 'CAP_SWEEP',
                    preferredAirTargetId: t1,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: 'main_cap_frontline'
                };
                elements[2] = {
                    mission: 'FLANK_SWEEP',
                    preferredAirTargetId: t2,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: 'second_element_flank_sweep'
                };
            }
        } else {
            // Single element (1v1 / 2v2 / 3v3 or surviving element in 4v4)
            const activeEl = el1.length ? 1 : 2;
            const ids = activeEl === 1 ? el1 : el2;
            const hasA2g = elemA2gCount(ids) > 0;
            const groundObj = selectGroundObjective(ids, teamsMap, liveById, enemyGrounds);

            if (baseCrisis && baseIntruder) {
                elements[activeEl] = {
                    mission: 'DEFEND_BASE',
                    preferredAirTargetId: baseIntruder.id,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: ownFlagsAlive.length === 1 ? 'last_flag_defense' : 'intercept_base_intruder'
                };
            } else if ((hasA2g || (isBaseFlags && enemyFlagsAlive.length === 1)) && groundObj) {
                elements[activeEl] = {
                    mission: groundObj.mission,
                    preferredAirTargetId: rankHostilesForCap(ids)[0].id,
                    groundTargetId: groundObj.target.id,
                    groundTargetKind: groundObj.targetKind,
                    why: groundObj.why
                };
            } else {
                elements[activeEl] = {
                    mission: 'CAP_SWEEP',
                    preferredAirTargetId: rankHostilesForCap(ids)[0].id,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: 'cap_sweep'
                };
            }
        }

        const plan = {
            faction: fac,
            turnNo,
            untilTurn: turnNo + PLAN_HOLD_TURNS,
            isBaseFlags,
            ownFlagsAlive: ownFlagsAlive.length,
            enemyFlagsAlive: enemyFlagsAlive.length,
            baseCrisis,
            elements,
            held: false
        };
        factionMemory[fac] = plan;
        return plan;
    }

    /**
     * Resolve simultaneous Air vs Ground threat priority and RTB_REARM eligibility for a single aircraft.
     */
    function getUnitOrder(teamId, battleState, opts = {}) {
        const teamsMap = battleState && battleState.teams;
        const self = teamsMap && teamsMap[teamId];
        if (!isAliveSnap(self)) return null;

        const fac = factionOf(teamId, teamsMap);
        if (!fac) return null;

        const plan = planFactionStrategy(fac, battleState, opts);
        if (!plan) return null;

        const elId = elementIdOf(teamId);
        const elOrder = plan.elements[elId] || plan.elements[1] || plan.elements[2];
        if (!elOrder) return null;

        const liveById = opts.liveTeamsById || null;
        const liveSelf = (liveById && liveById[teamId]) || self;
        const stores = inspectStores(self, liveSelf);
        const hp = Number(self.hp != null ? self.hp : (liveSelf.hp != null ? liveSelf.hp : 100));

        // Find nearest living hostile aircraft to self
        let nearAirId = null;
        let nearAirDist = Infinity;
        Object.keys(teamsMap).forEach((hid) => {
            const f = factionOf(hid, teamsMap);
            if (!f || f === fac || !isAliveSnap(teamsMap[hid])) return;
            const d = dist3(self.position, teamsMap[hid].position);
            if (d < nearAirDist) {
                nearAirDist = d;
                nearAirId = hid;
            }
        });

        const underMissileThreat = !!opts.underMissileThreat;

        // 1) Check RTB_REARM eligibility in base-flags mode:
        //    Only when dry of all pylon ordnance OR badly wounded (HP < 45), friendly flag exists, and no close bandit (< 125m).
        if (plan.isBaseFlags && plan.ownFlagsAlive > 0 && !underMissileThreat) {
            const needsRearm = (stores.total === 0) || (hp < 45);
            const safeToRtb = nearAirDist > 125;
            if (needsRearm && safeToRtb) {
                const rearmPylons = chooseRearmPylons(elOrder.mission);
                return {
                    faction: fac,
                    elementId: elId,
                    mission: 'RTB_REARM',
                    baseMission: elOrder.mission,
                    priorityMode: 'rtb',
                    preferredAirTargetId: nearAirId,
                    preferredGroundTargetId: null,
                    groundTargetKind: null,
                    rearmPylons,
                    why: stores.total === 0 ? 'ordnance_dry_rtb' : 'low_hp_rtb',
                    note: `theaterCmd: el=${elId} mission=RTB_REARM mode=rtb hp=${Math.round(hp)} stores=${stores.total} why=${stores.total === 0 ? 'dry' : 'lowHp'}`
                };
            }
        }

        // 2) Simultaneous Air vs Ground Threat Arbitration:
        //    - Hard close air threat (< 85m) or incoming missile -> ALWAYS prioritize AIR defense/combat!
        if (underMissileThreat || nearAirDist < 85) {
            return {
                faction: fac,
                elementId: elId,
                mission: elOrder.mission,
                priorityMode: 'air',
                preferredAirTargetId: nearAirId || elOrder.preferredAirTargetId,
                preferredGroundTargetId: null,
                groundTargetKind: null,
                rearmPylons: chooseRearmPylons(elOrder.mission),
                why: underMissileThreat ? 'air_override_missile' : 'air_override_close_bandit',
                note: `theaterCmd: el=${elId} mission=${elOrder.mission} mode=air air=${nearAirId || '-'} why=close_air_threat`
            };
        }

        // 3) Ground mission (SEAD / STRIKE_FLAGS): stay on ground objective if this unit has A2G (or last-flag rush)
        //    and air threat is not critically pressing; otherwise escort/CAP air!
        if ((elOrder.mission === 'SEAD' || elOrder.mission === 'STRIKE_FLAGS') && elOrder.groundTargetId) {
            const canAttackGround = stores.a2g > 0 || (elOrder.mission === 'STRIKE_FLAGS' && plan.enemyFlagsAlive === 1 && nearAirDist > 110);
            if (canAttackGround) {
                return {
                    faction: fac,
                    elementId: elId,
                    mission: elOrder.mission,
                    priorityMode: 'ground',
                    preferredAirTargetId: elOrder.preferredAirTargetId || nearAirId,
                    preferredGroundTargetId: elOrder.groundTargetId,
                    groundTargetKind: elOrder.groundTargetKind,
                    rearmPylons: chooseRearmPylons(elOrder.mission),
                    why: elOrder.why,
                    note: `theaterCmd: el=${elId} mission=${elOrder.mission} mode=ground gt=${elOrder.groundTargetId} why=${elOrder.why}`
                };
            }
        }

        // 4) Air missions (CAP_SWEEP / FLANK_SWEEP / DEFEND_BASE / A2A-only escort)
        const airTarget = elOrder.preferredAirTargetId || nearAirId;
        return {
            faction: fac,
            elementId: elId,
            mission: elOrder.mission,
            priorityMode: 'air',
            preferredAirTargetId: airTarget,
            preferredGroundTargetId: null,
            groundTargetKind: null,
            rearmPylons: chooseRearmPylons(elOrder.mission),
            why: elOrder.why,
            note: `theaterCmd: el=${elId} mission=${elOrder.mission} mode=air air=${airTarget || '-'} why=${elOrder.why}`
        };
    }

    return {
        PLAN_HOLD_TURNS,
        MISSIONS,
        resetMemory,
        resolveElements,
        selectGroundObjective,
        chooseRearmPylons,
        planFactionStrategy,
        getUnitOrder
    };
});
