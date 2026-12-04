// ============================================================================
// minigun-autocannon-audio.js — GSh-23 loop while gun fires (Freesound 98331)
// See assets/audio/CREDITS.txt
// ============================================================================
window.AirArenaMinigunAudio = (function () {
    const GUN_URL = 'assets/audio/minigun-autocannon.wav?v=gun1';

    let buffer = null;
    let loadPromise = null;
    let source = null;
    let gainNode = null;
    let looping = false;

    function masterSfxScale() {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.volumes) return 0.7;
        return Math.max(0, Math.min(1, (audio.volumes.master || 0.85) * (audio.volumes.sfx || 0.7)));
    }

    function loadBuffer(ctx) {
        if (buffer) return Promise.resolve(buffer);
        if (loadPromise) return loadPromise;
        loadPromise = fetch(GUN_URL)
            .then((r) => {
                if (!r.ok) throw new Error('minigun wav ' + r.status);
                return r.arrayBuffer();
            })
            .then((ab) => new Promise((resolve, reject) => {
                ctx.decodeAudioData(ab, resolve, reject);
            }))
            .then((b) => {
                buffer = b;
                return b;
            })
            .catch((err) => {
                loadPromise = null;
                throw err;
            });
        return loadPromise;
    }

    function stop() {
        looping = false;
        if (source) {
            try { source.onended = null; source.stop(); } catch (e) { /* ignore */ }
            try { source.disconnect(); } catch (e2) { /* ignore */ }
            source = null;
        }
        if (gainNode) gainNode.gain.value = 0.0001;
    }

    function ensureGain(ctx) {
        const audio = window.AirArenaAudio;
        const bus = audio && typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!ctx || !bus) return null;
        if (!gainNode) {
            gainNode = ctx.createGain();
            gainNode.gain.value = 0.0001;
            gainNode.connect(bus);
        }
        return gainNode;
    }

    function startLoop(ctx) {
        if (source || !buffer) return;
        const g = ensureGain(ctx);
        if (!g) return;
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(g);
        source.onended = () => { source = null; };
        source.start(0);
        const target = 0.38 * masterSfxScale();
        g.gain.setTargetAtTime(target, ctx.currentTime, 0.04);
    }

    function gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0 || animProgress >= 0.985) return false;
        const stepsPerTurn = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stepsPerTurn)
            ? Number(CONFIG.rules.stepsPerTurn) : 100;
        const trackIdx = Math.min(stepsPerTurn, Math.floor(animProgress * stepsPerTurn));
        const ids = Array.isArray(activeIds) ? activeIds : ['red', 'red2', 'blue', 'blue2'];
        const curLog = battleLogRef[turnIdx];
        if (!curLog) return false;

        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const team = (typeof teams !== 'undefined') ? teams[id] : null;
            if (!team || team.matchActive === false) continue;
            const entry = curLog[id];
            const hpArr = curLog.hpTrack && Array.isArray(curLog.hpTrack[id]) ? curLog.hpTrack[id] : null;
            const alive = !hpArr || hpArr.length === 0
                || Number(hpArr[Math.min(hpArr.length - 1, trackIdx)]) > 0;
            if (!alive || !entry || !Array.isArray(entry.chain) || !entry.chain.length) continue;
            if (entry.chain[0].fire !== 'gun') continue;
            if (!entry.pts || entry.pts.length < 2) continue;
            if (!team.wrapper || !team.wrapper.visible) continue;
            if (animProgress < 0.985) return true;
        }
        return false;
    }

    /** Sync loop with autocannon burst window during turn playback / replay. */
    function updateCombat(battleLogRef, turnIdx, animProgress, activeIds) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') {
            stop();
            return;
        }
        const ctx = audio.unlock();
        if (!ctx) return;

        const want = gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds);
        if (!want) {
            if (looping) stop();
            return;
        }
        looping = true;

        const run = () => {
            if (!looping) return;
            if (!gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds)) {
                stop();
                return;
            }
            if (!source) startLoop(ctx);
            else if (gainNode) {
                const target = 0.38 * masterSfxScale();
                gainNode.gain.setTargetAtTime(target, ctx.currentTime, 0.05);
            }
        };

        if (ctx.state === 'suspended' && ctx.resume) {
            ctx.resume().then(() => loadBuffer(ctx).then(run).catch(() => stop())).catch(() => {});
            return;
        }
        loadBuffer(ctx).then(run).catch(() => stop());
    }

    return { updateCombat, stop };
})();