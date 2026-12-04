// ============================================================================
// engine-audio.js — Player jet engine loop (Freesound 661160, see assets/audio/CREDITS.txt)
// ============================================================================
window.AirArenaEngineAudio = (function () {
    const ENGINE_URL = 'assets/audio/jet-engine-close.wav?v=eng1';

    let buffer = null;
    let loadPromise = null;
    let source = null;
    let gainNode = null;
    let lastActive = false;

    function sfxBus() {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.getSfxGain !== 'function') return null;
        return audio.getSfxGain();
    }

    function ensureGain(ctx) {
        if (gainNode) return gainNode;
        const bus = sfxBus();
        if (!ctx || !bus) return null;
        gainNode = ctx.createGain();
        gainNode.gain.value = 0.0001;
        gainNode.connect(bus);
        return gainNode;
    }

    function loadBuffer(ctx) {
        if (buffer) return Promise.resolve(buffer);
        if (loadPromise) return loadPromise;
        loadPromise = fetch(ENGINE_URL)
            .then((r) => {
                if (!r.ok) throw new Error('engine wav ' + r.status);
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
        lastActive = false;
        if (source) {
            try { source.onended = null; source.stop(); } catch (e) { /* ignore */ }
            try { source.disconnect(); } catch (e2) { /* ignore */ }
            source = null;
        }
        if (gainNode) gainNode.gain.value = 0.0001;
    }

    function startLoop(ctx) {
        if (!buffer || source) return;
        const g = ensureGain(ctx);
        if (!g) return;
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(g);
        source.onended = () => {
            if (source) {
                source = null;
            }
        };
        source.start(0);
    }

    /** Map throttle band 1–5 to pitch/volume (matches exhaust intensity feel). */
    function throttleMix(throttle) {
        const t = Math.max(1, Math.min(5, Number(throttle) || 2));
        const norm = (t - 1) / 4;
        return {
            rate: 0.82 + norm * 0.62,
            gain: 0.07 + norm * 0.26
        };
    }

    function masterSfxScale() {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.volumes) return 0.7;
        return Math.max(0, Math.min(1, (audio.volumes.master || 0.85) * (audio.volumes.sfx || 0.7)));
    }

    function matchUiHidden() {
        const el = document.getElementById('startup-screen');
        if (!el) return false;
        try {
            const disp = window.getComputedStyle(el).display;
            if (disp === 'none') return true;
        } catch (e) { /* ignore */ }
        return el.style.display === 'none';
    }

    function resolveThrottle(teamId, team, isReplay, replayLog, replayStep) {
        if (isReplay && replayLog && teamId) {
            const rep = replayLog[teamId];
            const chain = rep && rep.chain;
            const idx = chain ? Math.min(chain.length - 1, replayStep) : 0;
            const step = chain && chain[idx];
            if (step && step.throttle != null) return Number(step.throttle);
        }
        return team && team.throttle != null ? Number(team.throttle) : 2;
    }

    function tick(frame) {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.unlock) return;
        const ac = audio.unlock();
        if (!ac) return;

        const inMatch = matchUiHidden();
        const GC = typeof GameContext !== 'undefined' ? GameContext : null;
        if (!inMatch || !GC || typeof teams === 'undefined' || !teams) {
            if (lastActive) stop();
            return;
        }
        if (GC.state && GC.state.phase === 'game_over') {
            if (lastActive) stop();
            return;
        }

        const activeId = (GC.getActiveTeamId && GC.getActiveTeamId()) || 'red';
        const team = teams[activeId];
        if (!team || team.isDestroyed || team.matchActive === false || !team.wrapper) {
            if (lastActive) stop();
            return;
        }

        const isReplay = GC.isReplayMode && GC.isReplayMode();
        const replayLog = frame && frame.replayLog;
        const replayStep = frame && frame.replayStep;
        const mix = throttleMix(resolveThrottle(activeId, team, isReplay, replayLog, replayStep));
        lastActive = true;

        const run = () => {
            if (!lastActive) return;
            const g = ensureGain(ac);
            if (!g) return;
            if (!source) startLoop(ac);
            if (!source) return;
            try {
                source.playbackRate.value = mix.rate;
                const target = mix.gain * masterSfxScale();
                g.gain.setTargetAtTime(target, ac.currentTime, 0.06);
            } catch (e) { /* ignore */ }
        };

        if (ac.state === 'suspended' && ac.resume) {
            ac.resume().then(() => loadBuffer(ac).then(run).catch(() => stop())).catch(() => {});
            return;
        }
        loadBuffer(ac).then(run).catch(() => stop());
    }

    return { tick, stop, throttleMix };
})();