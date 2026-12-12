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
    let armed = false;
    let lastGainTarget = -1;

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

    function stopSourceNow() {
        if (source) {
            try { source.onended = null; source.stop(0); } catch (e) { /* ignore */ }
            try { source.disconnect(); } catch (e2) { /* ignore */ }
            source = null;
        }
        armed = false;
        lastGainTarget = -1;
        if (gainNode) gainNode.gain.value = 0.0001;
    }

    function stop(ctx) {
        if (gainNode && ctx && gainNode.gain.cancelScheduledValues) {
            const now = ctx.currentTime;
            gainNode.gain.cancelScheduledValues(now);
            gainNode.gain.setValueAtTime(gainNode.gain.value, now);
            gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.04);
            if (source) {
                const src = source;
                source = null;
                armed = false;
                lastGainTarget = -1;
                window.setTimeout(() => {
                    try { src.onended = null; src.stop(); } catch (e) { /* ignore */ }
                    try { src.disconnect(); } catch (e2) { /* ignore */ }
                }, 50);
            }
            return;
        }
        stopSourceNow();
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
        const srcRef = source;
        source.onended = () => {
            if (source === srcRef) source = null;
            armed = false;
        };
        const target = 0.38 * masterSfxScale();
        const now = ctx.currentTime;
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(target, now + 0.03);
        source.start(0);
        armed = true;
        lastGainTarget = target;
    }

    function gunBurstEnd() {
        const B = (typeof AirArenaGunBallistics !== 'undefined') ? AirArenaGunBallistics : null;
        const n = B ? B.vfxConfig().roundsPerTurn : 33;
        return B ? B.burstAnimEnd(n) : 0.99;
    }

    function gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return false;
        const ap = Number(animProgress) || 0;
        const burstEnd = gunBurstEnd();
        if (ap < 0 || ap > burstEnd) return false;
        const stepsPerTurn = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stepsPerTurn)
            ? Number(CONFIG.rules.stepsPerTurn) : 100;
        const trackIdx = Math.min(stepsPerTurn, Math.floor(ap * stepsPerTurn));
        const ids = Array.isArray(activeIds) ? activeIds : ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4'];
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
            return true;
        }
        return false;
    }

    /** Sync loop with autocannon burst window during turn playback / replay. */
    function updateCombat(battleLogRef, turnIdx, animProgress, activeIds) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') {
            stopSourceNow();
            return;
        }
        const ctx = audio.unlock();
        if (!ctx) return;

        const want = gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds);
        if (!want) {
            if (armed || source) stop(ctx);
            return;
        }

        if (armed && source) {
            const target = 0.38 * masterSfxScale();
            if (Math.abs(target - lastGainTarget) > 0.02 && gainNode) {
                const now = ctx.currentTime;
                gainNode.gain.cancelScheduledValues(now);
                gainNode.gain.setValueAtTime(gainNode.gain.value, now);
                gainNode.gain.linearRampToValueAtTime(target, now + 0.08);
                lastGainTarget = target;
            }
            return;
        }

        if (buffer) {
            startLoop(ctx);
            return;
        }
        if (loadPromise) return;
        loadBuffer(ctx).then(() => {
            if (gunFiringThisFrame(battleLogRef, turnIdx, animProgress, activeIds)) startLoop(ctx);
        }).catch(() => stopSourceNow());
    }

    return { updateCombat, stop };
})();