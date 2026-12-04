// ============================================================================
// weapon-hit-explosion-audio.js — Hit SFX (Freesound 738129 + 881127)
// 738129 (命中自己): active camera seat taking a hit, ~0.3s before impact.
// 881127 (命中敵人): hostile aircraft hit at impact frame only.
// Not ground bomb, air burst, self-destruct, launch, gun loop, or engine.
// See assets/audio/CREDITS.txt
// ============================================================================
window.AirArenaWeaponHitExplosionAudio = (function () {
    const SELF_HIT_URL = 'assets/audio/weapon-hit-explosion.wav?v=hit1';
    const ENEMY_HIT_URL = 'assets/audio/enemy-aircraft-hit.wav?v=hit1';
    const SELF_HIT_GAIN = 0.58;
    const ENEMY_HIT_GAIN = 1.05;
    const SELF_HIT_LEAD_SEC = 0.3;
    const ASSUMED_FPS = 60;

    const buffers = { self: null, enemy: null };
    const loadPromises = { self: null, enemy: null };
    const playedSelfEarly = Object.create(null);
    const playedEnemyImpact = Object.create(null);

    function stepsPerTurn() {
        if (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getStepsPerTurn === 'function') {
            return CONFIG.getStepsPerTurn();
        }
        return (CONFIG && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
    }

    function animProgressStep() {
        if (typeof window !== 'undefined' && window.AirArenaBatchRun
            && typeof window.AirArenaBatchRun.animStep === 'function') {
            const s = Number(window.AirArenaBatchRun.animStep());
            if (s > 0) return s;
        }
        return 0.012;
    }

    function selfHitLeadSteps() {
        const spt = stepsPerTurn();
        const perSec = spt * animProgressStep() * ASSUMED_FPS;
        return Math.max(1, Math.round(SELF_HIT_LEAD_SEC * perSec));
    }

    function cameraSeatId() {
        if (typeof GameContext !== 'undefined' && GameContext.getActiveTeamId) {
            const id = GameContext.getActiveTeamId();
            if (id) return String(id);
        }
        if (typeof window !== 'undefined' && window.activeTeamId) return String(window.activeTeamId);
        return 'red';
    }

    function factionOf(seatId) {
        if (typeof combatFactionOf === 'function') return combatFactionOf(seatId);
        if (typeof GameContext !== 'undefined' && GameContext.getFaction) return GameContext.getFaction(seatId);
        return String(seatId).startsWith('blue') ? 'blue' : 'red';
    }

    function masterSfxScale() {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.volumes) return 0.7;
        return Math.max(0, Math.min(1, (audio.volumes.master || 0.85) * (audio.volumes.sfx || 0.7)));
    }

    function loadBuffer(ctx, which, url) {
        if (buffers[which]) return Promise.resolve(buffers[which]);
        if (loadPromises[which]) return loadPromises[which];
        loadPromises[which] = fetch(url)
            .then((r) => {
                if (!r.ok) throw new Error(url + ' ' + r.status);
                return r.arrayBuffer();
            })
            .then((ab) => new Promise((resolve, reject) => {
                ctx.decodeAudioData(ab, resolve, reject);
            }))
            .then((b) => {
                buffers[which] = b;
                return b;
            })
            .catch((err) => {
                loadPromises[which] = null;
                throw err;
            });
        return loadPromises[which];
    }

    function playBuffer(ctx, bus, which, url, gainMul) {
        const run = () => loadBuffer(ctx, which, url).then((buf) => {
            const src = ctx.createBufferSource();
            const g = ctx.createGain();
            src.buffer = buf;
            g.gain.value = gainMul * masterSfxScale();
            src.connect(g);
            g.connect(bus);
            src.start(0);
        }).catch(() => {});

        if (ctx.state === 'suspended' && ctx.resume) {
            ctx.resume().then(run).catch(() => {});
            return;
        }
        run();
    }

    function isAircraftHitTrigger(t) {
        if (!t || !t.type) return false;
        if (t.type === 'missile_hit') return true;
        if (t.type === 'gun_hit') return (t.surface || '') === 'aircraft';
        return false;
    }

    /** Camera seat is the victim (命中自己). */
    function isSelfAircraftHit(t, camId) {
        if (!camId || !isAircraftHitTrigger(t) || t.victimId == null) return false;
        return String(t.victimId) === String(camId);
    }

    /** Hostile aircraft struck — not your own jet (命中敵人). */
    function isEnemyAircraftHit(t, camId) {
        if (!camId || !isAircraftHitTrigger(t) || t.victimId == null) return false;
        const vid = String(t.victimId);
        if (vid === String(camId)) return false;
        return factionOf(vid) !== factionOf(camId);
    }

    function triggerKey(logTurn, t) {
        const step = Number(t.step) || 0;
        const vid = t.victimId != null ? String(t.victimId) : '';
        const seed = t.seed != null ? String(t.seed) : '';
        return logTurn + ':' + step + ':' + t.type + ':' + vid + ':' + seed;
    }

    function ageForTrigger(logTurn, turnIdx, trackIdx, t, spt) {
        const step = Number(t.step) || 0;
        if (logTurn === turnIdx) return trackIdx - step;
        if (logTurn === turnIdx - 1) return (spt - step) + trackIdx;
        return null;
    }

    function tryPlay(ctx, bus, logTurn, turnIdx, trackIdx, t, spt, camId) {
        if (!isAircraftHitTrigger(t)) return;
        const age = ageForTrigger(logTurn, turnIdx, trackIdx, t, spt);
        if (age == null) return;
        const key = triggerKey(logTurn, t);
        const lead = selfHitLeadSteps();

        if (isSelfAircraftHit(t, camId)
            && age <= -lead && age > -lead - 2 && !playedSelfEarly[key]) {
            playedSelfEarly[key] = 1;
            playBuffer(ctx, bus, 'self', SELF_HIT_URL, SELF_HIT_GAIN);
        }

        if (isEnemyAircraftHit(t, camId)
            && age >= 0 && age <= 1 && !playedEnemyImpact[key]) {
            playedEnemyImpact[key] = 1;
            playBuffer(ctx, bus, 'enemy', ENEMY_HIT_URL, ENEMY_HIT_GAIN);
        }
    }

    /** Sync during turn playback / ACMI replay (same step index as renderCombatFrame). */
    function syncFrame(battleLogRef, turnIdx, trackIdx) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') return;
        const ctx = audio.unlock();
        if (!ctx) return;
        const bus = typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!bus) return;
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;

        const spt = stepsPerTurn();
        const camId = cameraSeatId();

        const cur = battleLogRef[turnIdx];
        if (cur && Array.isArray(cur.vfxTriggers)) {
            for (let i = 0; i < cur.vfxTriggers.length; i++) {
                tryPlay(ctx, bus, turnIdx, turnIdx, trackIdx, cur.vfxTriggers[i], spt, camId);
            }
        }
        if (turnIdx > 0) {
            const prev = battleLogRef[turnIdx - 1];
            if (prev && Array.isArray(prev.vfxTriggers)) {
                for (let j = 0; j < prev.vfxTriggers.length; j++) {
                    tryPlay(ctx, bus, turnIdx - 1, turnIdx, trackIdx, prev.vfxTriggers[j], spt, camId);
                }
            }
        }
    }

    function resetPlayed() {
        Object.keys(playedSelfEarly).forEach((k) => { delete playedSelfEarly[k]; });
        Object.keys(playedEnemyImpact).forEach((k) => { delete playedEnemyImpact[k]; });
    }

    return { syncFrame, resetPlayed, selfHitLeadSteps };
})();