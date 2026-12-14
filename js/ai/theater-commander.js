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

    const PLAYBOOKS = Object.freeze(['AIR_FIRST', 'BASE_RAID']);
    const factionMemory = {};
    const matchPlaybookByFaction = {};

    function resetMemory() {
        Object.keys(factionMemory).forEach((k) => { delete factionMemory[k]; });
        Object.keys(matchPlaybookByFaction).forEach((k) => { delete matchPlaybookByFaction[k]; });
    }

    function normalizePlaybook(raw) {
        const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
        if (s === 'base-raid' || s === 'baseraid' || s === 'raid' || s === 'bomb-raid') return 'BASE_RAID';
        if (s === 'air-first' || s === 'airfirst' || s === 'air') return 'AIR_FIRST';
        return 'AUTO';
    }

    function resolvePlaybook(fac, assetLossDoctrine, isBaseFlags, hasAnyBomb, friendliesCount, turnNo, opts = {}) {
        if (!assetLossDoctrine) return 'AIR_FIRST';
        const explicit = normalizePlaybook(opts.playbook);
        if (explicit === 'AIR_FIRST' || explicit === 'BASE_RAID') {
            matchPlaybookByFaction[fac] = explicit;
            return explicit;
        }
        // Reset per-match auto playbook on turn 1 so each new match gets fresh tactical variety against humans!
        if (turnNo <= 1 || !matchPlaybookByFaction[fac]) {
            if (isBaseFlags && hasAnyBomb && friendliesCount >= 2) {
                const seed = opts.playbookSeed != null ? Number(opts.playbookSeed) : null;
                const pickRaid = Number.isFinite(seed) ? ((Math.abs(Math.floor(seed)) % 2) === 1) : (Math.random() < 0.5);
                matchPlaybookByFaction[fac] = pickRaid ? 'BASE_RAID' : 'AIR_FIRST';
            } else {
                matchPlaybookByFaction[fac] = 'AIR_FIRST';
            }
        }
        return matchPlaybookByFaction[fac];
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

    const ASSET_VALUES = Object.freeze({
        aircraft: 100,
        flag: 60,
        radar: 50,
        depot: 50,
        aaa: 40,
        bunker: 40,
        default: 40
    });

    function assetValueOfKind(kind) {
        const k = String(kind || 'default').toLowerCase();
        return ASSET_VALUES[k] != null ? ASSET_VALUES[k] : ASSET_VALUES.default;
    }

    /**
     * Evaluate live asset-loss scoreboard delta for `faction` (Asuke_03 doctrine).
     * Positive scoreLead means WE are winning on asset loss (enemy lost more than us).
     */
    function computeAssetScoreDelta(faction, battleState, allGts, opts = {}) {
        const fac = String(faction || '').toLowerCase();
        const enemyFac = fac === 'red' ? 'blue' : 'red';
        const turnNo = Number(opts.turnNo != null ? opts.turnNo : (battleState && battleState.turn)) || 1;
        const isBaseFlags = !!opts.isBaseFlags;
        const maxTurns = Number(opts.maxTurns) || (isBaseFlags ? 300 : 150);
        const turnsRemaining = Math.max(0, maxTurns - turnNo);
        const endgame = turnsRemaining <= 25 || turnNo >= Math.floor(maxTurns * 0.72);

        let ownLoss = 0, enemyLoss = 0, ownHpLost = 0, enemyHpLost = 0;
        const teamsMap = (opts.liveTeamsById && Object.keys(opts.liveTeamsById).length)
            ? opts.liveTeamsById
            : (battleState && battleState.teams) || {};

        if (typeof AirArenaBaseFlags !== 'undefined' && typeof AirArenaBaseFlags.computeAssetLossSummary === 'function') {
            const sum = AirArenaBaseFlags.computeAssetLossSummary({
                teams: teamsMap,
                groundTargets: allGts
            });
            ownLoss = sum[fac].totalLoss;
            enemyLoss = sum[enemyFac].totalLoss;
            ownHpLost = sum[fac].totalHpLost;
            enemyHpLost = sum[enemyFac].totalHpLost;
        } else {
            Object.keys(teamsMap).forEach((id) => {
                const t = teamsMap[id];
                if (!t || t.matchActive === false) return;
                const f = factionOf(id, teamsMap);
                if (f !== fac && f !== enemyFac) return;
                const dead = !isAliveSnap(t);
                const maxHp = Number(t.maxHp) || 100;
                const hpLoss = dead ? maxHp : Math.max(0, maxHp - (Number(t.hp) || maxHp));
                if (f === fac) {
                    if (dead) ownLoss += ASSET_VALUES.aircraft;
                    ownHpLost += hpLoss;
                } else {
                    if (dead) enemyLoss += ASSET_VALUES.aircraft;
                    enemyHpLost += hpLoss;
                }
            });
            (allGts || []).forEach((gt) => {
                if (!gt) return;
                const f = String(gt.faction || '').toLowerCase();
                if (f !== fac && f !== enemyFac) return;
                const dead = !isLivingGt(gt);
                const hpMax = Number(gt.hpMax) || 50;
                const hpLoss = dead ? hpMax : Math.max(0, hpMax - (Number(gt.hp) || hpMax));
                const val = assetValueOfKind(gt.kind);
                if (f === fac) {
                    if (dead) ownLoss += val;
                    ownHpLost += hpLoss;
                } else {
                    if (dead) enemyLoss += val;
                    enemyHpLost += hpLoss;
                }
            });
        }

        const scoreLead = enemyLoss - ownLoss;
        const hpLead = Math.round(enemyHpLost - ownHpLost);
        let posture = 'BALANCED';
        if (scoreLead >= 40 || (endgame && (scoreLead > 0 || (scoreLead === 0 && hpLead >= 15)))) {
            posture = 'PROTECT_LEAD';
        } else if (scoreLead < 0 || (scoreLead === 0 && hpLead < 0)) {
            posture = 'PRESS_ASSETS';
        }
        return {
            ownLoss,
            enemyLoss,
            scoreLead,
            hpLead,
            turnsRemaining,
            endgame,
            posture
        };
    }

    /**
     * Asuke_03 asset-value-weighted ground target selector.
     * Prefers high pts/HP targets (Flag 60pt, Radar/Depot 50pt > AAA 40pt), finishing damaged targets,
     * and avoiding unshielded dives into live enemy AAA when damaged or protecting a lead.
     */
    function selectGroundObjectiveAssetAware(elementIds, teamsMap, liveById, enemyGrounds, assetState, opts = {}) {
        const livingAll = enemyGrounds.filter((g) => isLivingGt(g));
        if (!livingAll.length) return null;
        const livingFlags = livingAll.filter((g) => g.kind === 'flag');
        const livingAaas = livingAll.filter((g) => g.kind === 'aaa');

        let cx = 0, cz = 0, n = 0, hpSum = 0;
        let hasBomb = false;
        let hasRocket = false;
        elementIds.forEach((id) => {
            const u = teamsMap[id];
            if (!u || !u.position) return;
            cx += Number(u.position.x) || 0;
            cz += Number(u.position.z) || 0;
            hpSum += Number(u.hp != null ? u.hp : 100);
            n++;
            const st = inspectStores(u, liveById && liveById[id]);
            if (st.bomb > 0) hasBomb = true;
            if (st.rocket > 0) hasRocket = true;
        });
        const refPos = n > 0 ? { x: cx / n, y: 50, z: cz / n } : { x: 0, y: 50, z: 0 };
        const avgHp = n > 0 ? hpSum / n : 100;
        const hasA2g = hasBomb || hasRocket;
        const posture = (assetState && assetState.posture) || 'BALANCED';
        const airAdvantage = !!(opts && opts.airAdvantage);

        // 1) Last-flag instant complete victory always wins!
        if (livingFlags.length === 1) {
            return {
                mission: 'STRIKE_FLAGS',
                target: livingFlags[0],
                targetKind: 'flag',
                guardedByAaa: livingAaas.some((a) => distXZ(gtPos(a), gtPos(livingFlags[0])) <= 125),
                why: 'finish_last_flag'
            };
        }

        let best = null;
        let bestScore = -Infinity;
        for (let i = 0; i < livingAll.length; i++) {
            const g = livingAll[i];
            const val = assetValueOfKind(g.kind); // flag=60, radar/depot=50, aaa=40
            const hpMax = Number(g.hpMax) || 50;
            const curHp = g.hp != null ? Math.max(1, Number(g.hp)) : hpMax;
            const dmgFrac = Math.max(0, Math.min(1, (hpMax - curHp) / hpMax));
            const d = distXZ(refPos, gtPos(g));
            const guarded = livingAaas.some((a) => a.id !== g.id && distXZ(gtPos(a), gtPos(g)) <= 125);
            const isAaa = g.kind === 'aaa';

            // Avoid diving wounded jets or gun-only fighters into active 125m AAA unless holding clear air superiority (healthy >= 68 HP) or carrying bombs/rockets
            const canGunSead = airAdvantage && avgHp >= 68 && (!assetState || !assetState.endgame);
            if ((guarded || isAaa) && !hasA2g && !canGunSead) {
                continue;
            }
            if ((guarded || isAaa) && !hasBomb && (avgHp < 62 || (posture === 'PROTECT_LEAD' && assetState && assetState.endgame))) {
                continue;
            }

            let score = val * 1.45;                    // 60pt flag=87, 50pt radar/depot=72.5, 40pt aaa=58
            score += dmgFrac * 42;                     // strongly prioritize finishing wounded ground targets!
            score -= d * 0.11;                         // prefer closer high-value assets
            if (!guarded && !isAaa) {
                score += 24;                           // strong bonus for unguarded high-EV facilities
            } else if (guarded) {
                score -= hasBomb ? 10 : (hasRocket ? 18 : 44);
            }
            if (isAaa && hasRocket && !hasBomb && livingFlags.length >= 2) {
                score += 22;                           // SEAD 50-HP AAA with rockets opens the entire runway for flags!
            }
            if (posture === 'PRESS_ASSETS' && g.kind === 'flag') {
                score += 12;                           // flags give 60pt + threaten complete victory
            }

            if (score > bestScore) {
                bestScore = score;
                best = {
                    mission: g.kind === 'flag' ? 'STRIKE_FLAGS' : 'SEAD',
                    target: g,
                    targetKind: g.kind || 'radar',
                    guardedByAaa: guarded || isAaa,
                    why: dmgFrac > 0.15
                        ? `finish_damaged_${g.kind || 'gt'}`
                        : (g.kind === 'flag' ? 'asset_ev_flag_60' : `asset_ev_${g.kind || 'gt'}_${val}`)
                };
            }
        }
        return best;
    }

    /**
     * Asuke_03 2-Ship Bait & Flank SEAD role allocator (counters 15 deg/turn manual AAA + 1-on/1-off cooldown):
     * - Flank Striker (heavier A2G / bomb carrier): flanks 90 deg off AAA bore to destroy 50-HP AAA/Flags with 0 damage.
     * - Wild Weasel Bait (partner): enters closer from the front sector at AB beam speed to pull AAA aggro & trigger cooldown.
     */
    function assignSeadPairRoles(elementIds, teamsMap, liveById, targetGt, enemyGrounds) {
        if (!Array.isArray(elementIds) || elementIds.length < 2 || !targetGt || !isLivingGt(targetGt)) {
            return null;
        }
        const livingAaas = (enemyGrounds || []).filter((g) => isLivingGt(g) && g.kind === 'aaa');
        if (!livingAaas.length) return null;

        let guardAaa = targetGt.kind === 'aaa' ? targetGt : null;
        if (!guardAaa) {
            let bestD = Infinity;
            for (let i = 0; i < livingAaas.length; i++) {
                const d = distXZ(gtPos(livingAaas[i]), gtPos(targetGt));
                if (d <= 135 && d < bestD) {
                    bestD = d;
                    guardAaa = livingAaas[i];
                }
            }
        }
        if (!guardAaa) return null;

        const idA = elementIds[0];
        const idB = elementIds[1];
        const stA = inspectStores(teamsMap[idA], liveById && liveById[idA]);
        const stB = inspectStores(teamsMap[idB], liveById && liveById[idB]);
        const scoreStriker = (st) => (st.bomb * 10) + (st.rocket * 3) + st.a2g;
        const flankStrikerId = scoreStriker(stB) > scoreStriker(stA) ? idB : idA;
        const baitId = flankStrikerId === idA ? idB : idA;
        return {
            flankStrikerId,
            baitId,
            guardAaaId: guardAaa.id
        };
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
        const assetLossDoctrine = !!opts.assetLossDoctrine;
        const allGts = getGroundTargetsSnapshot(opts, battleState);
        const isBaseFlags = opts.gameRule === 'base-flags' ||
            (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.isBaseFlagsMode && AirArenaBaseFlags.isBaseFlagsMode()) ||
            allGts.some((g) => g && g.kind === 'flag');
        const assetState = assetLossDoctrine
            ? computeAssetScoreDelta(fac, battleState, allGts, {
                turnNo,
                isBaseFlags,
                maxTurns: opts.maxTurns,
                liveTeamsById: liveById
            })
            : null;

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

        // Detect base intruder (enemy jet within 195m — or 235m when Asuke_03 is protecting a lead — prioritizing A2G-armed enemies!)
        const intruderMaxDist = (assetState && assetState.posture === 'PROTECT_LEAD') ? 235 : 195;
        const crisisDist = (assetState && assetState.posture === 'PROTECT_LEAD') ? 205 : 165;
        let baseIntruder = null;
        let intruderScore = Infinity;
        if (baseCenter) {
            hostiles.forEach((hid) => {
                const hu = teamsMap[hid];
                const d = distXZ(hu.position, baseCenter);
                const hStores = inspectStores(hu, liveById && liveById[hid]);
                const effDist = hStores.a2g > 0 ? d * 0.72 : d;
                if (d < intruderMaxDist && effDist < intruderScore) {
                    intruderScore = effDist;
                    baseIntruder = { id: hid, dist: d, hasA2g: hStores.a2g > 0 };
                }
            });
        }

        const baseCrisis = !!(baseCenter && (
            (isBaseFlags && ownFlagsAlive.length === 1) ||
            (baseIntruder && baseIntruder.dist < crisisDist)
        ));

        // Reuse held strategic plan if still valid and no new base crisis / posture shift occurred
        const memKey = `${fac}:${assetLossDoctrine ? 'v3' : 'v2'}`;
        const prev = factionMemory[memKey];
        if (prev && turnNo <= prev.untilTurn && !baseCrisis && (!assetState || prev.posture === assetState.posture)) {
            const gtStillValid = (elPlan) => !elPlan || !elPlan.groundTargetId || enemyGrounds.some((g) => g.id === elPlan.groundTargetId && isLivingGt(g));
            if (gtStillValid(prev.elements[1]) && gtStillValid(prev.elements[2])) {
                return Object.assign({}, prev, { held: true });
            }
        }

        // Pick priority air targets (Asuke_03 adds strong kill-conversion priority on wounded 100pt bandits!)
        const rankHostilesForCap = (elemIds) => {
            let cx = 0, cz = 0;
            elemIds.forEach((id) => { cx += Number(teamsMap[id].position.x) || 0; cz += Number(teamsMap[id].position.z) || 0; });
            const ref = elemIds.length ? { x: cx / elemIds.length, y: 50, z: cz / elemIds.length } : { x: 0, y: 50, z: 0 };
            return hostiles.map((hid) => {
                const hu = teamsMap[hid];
                const d = dist3(ref, hu.position);
                const hs = inspectStores(hu, liveById && liveById[hid]);
                const baseD = baseCenter ? distXZ(hu.position, baseCenter) : 300;
                const hHp = Number(hu.hp != null ? hu.hp : 100);
                let priority = d - (hs.a2g > 0 ? 45 : 0) - (baseD < 180 ? 35 : 0);
                if (assetLossDoctrine) {
                    if (hHp <= 45) priority -= 70;         // convert imminent +100pt fighter kill!
                    else if (hHp <= 70) priority -= 32;    // focus-fire wounded fighter instead of spreading damage
                    if (hs.a2g > 0 && baseD < 235) priority -= 40; // deny 50-60pt base facility kills
                }
                return { id: hid, priority };
            }).sort((a, b) => a.priority - b.priority);
        };

        const elemA2gCount = (ids) => ids.reduce((acc, id) => acc + inspectStores(teamsMap[id], liveById && liveById[id]).a2g, 0);
        const elemBombCount = (ids) => ids.reduce((acc, id) => acc + inspectStores(teamsMap[id], liveById && liveById[id]).bomb, 0);
        const totalBombs = elemBombCount(el1) + elemBombCount(el2);
        const playbook = resolvePlaybook(fac, assetLossDoctrine, isBaseFlags, totalBombs > 0, friendlies.length, turnNo, opts);
        const isBaseRaid = !!(assetLossDoctrine && playbook === 'BASE_RAID');
        const elemAvgDistToBase = (ids) => {
            if (!baseCenter || !ids.length) return Infinity;
            return ids.reduce((acc, id) => acc + distXZ(teamsMap[id].position, baseCenter), 0) / ids.length;
        };

        const elements = { 1: null, 2: null };
        const hasTwoElements = el1.length > 0 && el2.length > 0;

        if (hasTwoElements) {
            const a2g1 = elemA2gCount(el1);
            const a2g2 = elemA2gCount(el2);
            const bomb1 = elemBombCount(el1);
            const bomb2 = elemBombCount(el2);
            const airAdvantageNow = friendlies.length > hostiles.length;
            const groundObj1 = assetLossDoctrine
                ? selectGroundObjectiveAssetAware(el1, teamsMap, liveById, enemyGrounds, assetState, { airAdvantage: airAdvantageNow })
                : selectGroundObjective(el1, teamsMap, liveById, enemyGrounds);
            const groundObj2 = assetLossDoctrine
                ? selectGroundObjectiveAssetAware(el2, teamsMap, liveById, enemyGrounds, assetState, { airAdvantage: airAdvantageNow })
                : selectGroundObjective(el2, teamsMap, liveById, enemyGrounds);
            // Asuke_03 Dual Playbook Discipline:
            // - AIR_FIRST: win numerical air superiority first (4v3 vs Asuke_02), then exploit air advantage on ground assets.
            // - BASE_RAID: bomb-armed Element 2 immediately runs high-altitude stand-off bomb raid on 60pt Flags while Element 1 pins enemy CAP!
            let v3GroundLaneClear = true;
            if (assetLossDoctrine) {
                const lastFlagKill = isBaseFlags && enemyFlagsAlive.length === 1;
                const strikeIdsTmp = (bomb1 > bomb2 || (bomb1 === bomb2 && a2g1 > a2g2)) ? el1 : el2;
                let minHostileToStrike = Infinity;
                strikeIdsTmp.forEach((sid) => {
                    hostiles.forEach((hid) => {
                        const d = dist3(teamsMap[sid].position, teamsMap[hid].position);
                        if (d < minHostileToStrike) minHostileToStrike = d;
                    });
                });
                const raidBombReady = isBaseRaid && (bomb1 > 0 || bomb2 > 0);
                v3GroundLaneClear = lastFlagKill ||
                    raidBombReady ||
                    (airAdvantageNow && minHostileToStrike > 95) ||
                    (minHostileToStrike > 235 && assetState && assetState.posture === 'PRESS_ASSETS' && friendlies.length < 4);
            }
            const canHarvestAssetsV3 = !!(assetLossDoctrine && v3GroundLaneClear && (groundObj1 || groundObj2));
            const canRunGroundOp = assetLossDoctrine
                ? (v3GroundLaneClear && !!(groundObj1 || groundObj2) && (a2g1 > 0 || a2g2 > 0 || canHarvestAssetsV3))
                : (!!(isBaseFlags || a2g1 > 0 || a2g2 > 0) && !!(groundObj1 || groundObj2));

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
                    const seadPair = assetLossDoctrine
                        ? assignSeadPairRoles(offIds, teamsMap, liveById, offGround.target, enemyGrounds)
                        : null;
                    elements[offEl] = {
                        mission: offGround.mission,
                        preferredAirTargetId: rankHostilesForCap(offIds)[0].id,
                        groundTargetId: offGround.target.id,
                        groundTargetKind: offGround.targetKind,
                        guardedByAaa: !!offGround.guardedByAaa,
                        seadPair,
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
            } else if (canRunGroundOp && (a2g1 > 0 || a2g2 > 0 || isBaseFlags || canHarvestAssetsV3)) {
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
                    const seadPair = assetLossDoctrine
                        ? assignSeadPairRoles(strikeIds, teamsMap, liveById, groundObj.target, enemyGrounds)
                        : null;
                    elements[strikeEl] = {
                        mission: groundObj.mission,
                        preferredAirTargetId: rankHostilesForCap(strikeIds)[0].id,
                        groundTargetId: groundObj.target.id,
                        groundTargetKind: groundObj.targetKind,
                        guardedByAaa: !!groundObj.guardedByAaa,
                        seadPair,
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
            const groundObj = assetLossDoctrine
                ? selectGroundObjectiveAssetAware(ids, teamsMap, liveById, enemyGrounds, assetState)
                : selectGroundObjective(ids, teamsMap, liveById, enemyGrounds);
            const pressAssetsSingle = !!(assetLossDoctrine && assetState && assetState.posture === 'PRESS_ASSETS' && groundObj);

            if (baseCrisis && baseIntruder) {
                elements[activeEl] = {
                    mission: 'DEFEND_BASE',
                    preferredAirTargetId: baseIntruder.id,
                    groundTargetId: null,
                    groundTargetKind: null,
                    why: ownFlagsAlive.length === 1 ? 'last_flag_defense' : 'intercept_base_intruder'
                };
            } else if ((hasA2g || pressAssetsSingle || (isBaseFlags && enemyFlagsAlive.length === 1)) && groundObj) {
                const seadPair = assetLossDoctrine
                    ? assignSeadPairRoles(ids, teamsMap, liveById, groundObj.target, enemyGrounds)
                    : null;
                elements[activeEl] = {
                    mission: groundObj.mission,
                    preferredAirTargetId: rankHostilesForCap(ids)[0].id,
                    groundTargetId: groundObj.target.id,
                    groundTargetKind: groundObj.targetKind,
                    guardedByAaa: !!groundObj.guardedByAaa,
                    seadPair,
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
            assetLossDoctrine,
            playbook,
            posture: assetState ? assetState.posture : null,
            assetState,
            ownFlagsAlive: ownFlagsAlive.length,
            enemyFlagsAlive: enemyFlagsAlive.length,
            baseCrisis,
            elements,
            held: false
        };
        factionMemory[memKey] = plan;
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
        const assetLossDoctrine = !!opts.assetLossDoctrine;
        const posture = (plan.assetState && plan.assetState.posture) || null;
        const endgame = !!(plan.assetState && plan.assetState.endgame);
        const preserveAirframe = !!(assetLossDoctrine && (
            (posture === 'PROTECT_LEAD' && endgame && hp <= 60) ||
            (hp <= 34 && stores.a2a === 0)
        ));

        // Resolve 2-ship Bait & Flank SEAD role and distance to assigned ground target upfront
        let distToAssignedGt = Infinity;
        if (elOrder.groundTargetId) {
            const gtObj = getGroundTargetsSnapshot(opts, battleState).find((g) => g && g.id === elOrder.groundTargetId);
            if (gtObj) distToAssignedGt = distXZ(self.position, gtPos(gtObj));
        }
        let seadRole = null;
        let guardAaaId = null;
        let seadPartnerId = null;
        if (
            assetLossDoctrine &&
            elOrder.seadPair &&
            (elOrder.mission === 'SEAD' || elOrder.mission === 'STRIKE_FLAGS') &&
            elOrder.groundTargetId
        ) {
            if (teamId === elOrder.seadPair.flankStrikerId) {
                seadRole = 'flank_striker';
                seadPartnerId = elOrder.seadPair.baitId;
                guardAaaId = elOrder.seadPair.guardAaaId;
            } else if (teamId === elOrder.seadPair.baitId) {
                seadRole = 'bait';
                seadPartnerId = elOrder.seadPair.flankStrikerId;
                guardAaaId = elOrder.seadPair.guardAaaId;
            }
        }
        const strikerFinalCommit = !!(
            seadRole === 'flank_striker' &&
            stores.a2g > 0 &&
            hp >= 24 &&
            Number.isFinite(distToAssignedGt) &&
            distToAssignedGt <= 165
        );

        // 1) Check RTB_REARM eligibility in base-flags mode:
        //    Asuke_03 sends dry or heavily wounded jets home when airspace is clear to heal to 100 HP & rearm,
        //    except a flank_striker already within 165m of its ground objective finishes its drop first!
        if (plan.isBaseFlags && plan.ownFlagsAlive > 0 && !underMissileThreat && !strikerFinalCommit) {
            const hpThresh = assetLossDoctrine ? (posture === 'PROTECT_LEAD' ? 54 : 46) : 45;
            const rtbAirClear = assetLossDoctrine ? (posture === 'PROTECT_LEAD' ? 100 : 110) : 125;
            const needsRearm = (stores.total === 0) || (hp < hpThresh);
            const safeToRtb = nearAirDist > rtbAirClear;
            if (needsRearm && safeToRtb) {
                const rearmMission = (assetLossDoctrine && posture === 'PRESS_ASSETS' && elId === 2)
                    ? 'STRIKE_FLAGS'
                    : elOrder.mission;
                const rearmPylons = chooseRearmPylons(rearmMission);
                return {
                    faction: fac,
                    elementId: elId,
                    mission: 'RTB_REARM',
                    baseMission: elOrder.mission,
                    posture,
                    preserveAirframe,
                    priorityMode: 'rtb',
                    preferredAirTargetId: nearAirId,
                    preferredGroundTargetId: null,
                    groundTargetKind: null,
                    rearmPylons,
                    why: stores.total === 0 ? 'ordnance_dry_rtb' : (posture === 'PROTECT_LEAD' ? 'preserve_lead_rtb' : 'low_hp_rtb'),
                    note: `theaterCmd: el=${elId} mission=RTB_REARM mode=rtb hp=${Math.round(hp)} stores=${stores.total} posture=${posture || '-'} why=${stores.total === 0 ? 'dry' : 'lowHp'}`
                };
            }
        }

        // 2) Simultaneous Air vs Ground Threat Arbitration:
        //    - AIR_FIRST: 135m during transit / 78m on final run.
        //    - BASE_RAID bomber / SEAD flank_striker: tight 56m transit / 36m final-run commit so high-alt bomb/rocket
        //      strikers punch through while Wild Weasel bait (95m air-override) pulls AAA aggro & peels interceptors!
        const isRaidBomber = !!(
            assetLossDoctrine &&
            plan.playbook === 'BASE_RAID' &&
            stores.bomb > 0 &&
            (elOrder.mission === 'STRIKE_FLAGS' || elOrder.mission === 'SEAD') &&
            elOrder.groundTargetId
        );
        const isRaidEscort = !!(
            assetLossDoctrine &&
            plan.playbook === 'BASE_RAID' &&
            stores.bomb === 0 &&
            (elOrder.mission === 'STRIKE_FLAGS' || elOrder.mission === 'SEAD')
        );
        const isSeadBait = seadRole === 'bait';
        const isSeadFlanker = seadRole === 'flank_striker';
        const inFinalAttackWindow = Number.isFinite(distToAssignedGt) && distToAssignedGt < ((isRaidBomber || isSeadFlanker) ? 140 : 105);
        const airOverrideDist = assetLossDoctrine
            ? ((isRaidBomber || (isSeadFlanker && plan.playbook === 'BASE_RAID'))
                ? (inFinalAttackWindow ? 36 : 56)
                : (isSeadBait ? 95 : (isRaidEscort ? 110 : (inFinalAttackWindow ? 78 : 135))))
            : 85;
        if (underMissileThreat || nearAirDist < airOverrideDist) {
            return {
                faction: fac,
                elementId: elId,
                mission: elOrder.mission,
                assetLossDoctrine,
                playbook: plan.playbook,
                posture,
                preserveAirframe,
                priorityMode: 'air',
                preferredAirTargetId: nearAirId || elOrder.preferredAirTargetId,
                preferredGroundTargetId: null,
                groundTargetKind: null,
                rearmPylons: chooseRearmPylons(elOrder.mission),
                why: underMissileThreat ? 'air_override_missile' : 'air_override_close_bandit',
                note: `theaterCmd: el=${elId} pb=${plan.playbook} mission=${elOrder.mission} mode=air air=${nearAirId || '-'} posture=${posture || '-'} why=close_air_threat`
            };
        }

        // 3) Ground mission (SEAD / STRIKE_FLAGS):
        //    Asuke_03 also permits safe gun-strafing on 50-HP high-value ground targets when clear of air & AAA threat,
        //    while refusing to send wounded jets (< 58 HP) into live AAA coverage!
        if ((elOrder.mission === 'SEAD' || elOrder.mission === 'STRIKE_FLAGS') && elOrder.groundTargetId) {
            const safeGunStrafeV3 = !!(
                assetLossDoctrine &&
                !preserveAirframe &&
                hp >= 58 &&
                nearAirDist > 125 &&
                !elOrder.guardedByAaa &&
                posture !== 'PROTECT_LEAD'
            );
            const woundedIntoAaa = !!(assetLossDoctrine && hp < 58 && elOrder.guardedByAaa && stores.bomb === 0 && !isSeadBait);
            const canAttackGround = !woundedIntoAaa && (
                stores.a2g > 0 ||
                isSeadBait ||
                safeGunStrafeV3 ||
                (elOrder.mission === 'STRIKE_FLAGS' && plan.enemyFlagsAlive === 1 && nearAirDist > 110)
            );
            if (canAttackGround) {
                return {
                    faction: fac,
                    elementId: elId,
                    mission: elOrder.mission,
                    assetLossDoctrine,
                    playbook: plan.playbook,
                    bomberCommit: isRaidBomber,
                    seadRole,
                    guardAaaId,
                    seadPartnerId,
                    posture,
                    preserveAirframe: false,
                    allowGunStrafe: safeGunStrafeV3 || stores.a2g === 0,
                    priorityMode: 'ground',
                    preferredAirTargetId: elOrder.preferredAirTargetId || nearAirId,
                    preferredGroundTargetId: elOrder.groundTargetId,
                    groundTargetKind: elOrder.groundTargetKind,
                    rearmPylons: chooseRearmPylons(elOrder.mission),
                    why: seadRole ? `sead_${seadRole}_${elOrder.why}` : (safeGunStrafeV3 && stores.a2g === 0 ? `gun_strafe_${elOrder.why}` : elOrder.why),
                    note: `theaterCmd: el=${elId} pb=${plan.playbook} mission=${elOrder.mission} mode=ground gt=${elOrder.groundTargetId}${seadRole ? ` sead=${seadRole}` : ''} posture=${posture || '-'} why=${elOrder.why}`
                };
            }
        }

        // 4) Air missions (CAP_SWEEP / FLANK_SWEEP / DEFEND_BASE / A2A-only escort)
        const airTarget = elOrder.preferredAirTargetId || nearAirId;
        const airTargetHp = airTarget && teamsMap[airTarget] && typeof teamsMap[airTarget].hp === 'number'
            ? Number(teamsMap[airTarget].hp)
            : 100;
        return {
            faction: fac,
            elementId: elId,
            mission: elOrder.mission,
            assetLossDoctrine,
            playbook: plan.playbook,
            posture,
            preserveAirframe,
            targetWounded: assetLossDoctrine && airTargetHp <= 55,
            priorityMode: 'air',
            preferredAirTargetId: airTarget,
            preferredGroundTargetId: null,
            groundTargetKind: null,
            rearmPylons: chooseRearmPylons(elOrder.mission),
            why: preserveAirframe ? `preserve_${elOrder.why}` : elOrder.why,
            note: `theaterCmd: el=${elId} pb=${plan.playbook} mission=${elOrder.mission} mode=air air=${airTarget || '-'} posture=${posture || '-'}${preserveAirframe ? ' preserve=1' : ''} why=${elOrder.why}`
        };
    }

    return {
        PLAN_HOLD_TURNS,
        MISSIONS,
        PLAYBOOKS,
        ASSET_VALUES,
        resetMemory,
        normalizePlaybook,
        resolveElements,
        computeAssetScoreDelta,
        selectGroundObjective,
        selectGroundObjectiveAssetAware,
        chooseRearmPylons,
        planFactionStrategy,
        getUnitOrder
    };
});
