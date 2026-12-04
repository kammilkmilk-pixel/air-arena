// ============================================================================
// distant-explosion-audio.js — Air burst / missile & rocket self-destruct (879283)
// See assets/audio/CREDITS.txt. Not used for ground bomb blasts or weapon launches.
// ============================================================================
window.AirArenaDistantExplosionAudio = (function () {
    const BURST_URL = 'assets/audio/distant-explosion.wav?v=xb1';

    const CUES = Object.freeze({
        air_burst: true,
        missile_self_destruct: true,
        rocket_self_destruct: true
    });

    let buffer = null;
    let loadPromise = null;

    function masterSfxScale() {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.volumes) return 0.7;
        return Math.max(0, Math.min(1, (audio.volumes.master || 0.85) * (audio.volumes.sfx || 0.7)));
    }

    function loadBuffer(ctx) {
        if (buffer) return Promise.resolve(buffer);
        if (loadPromise) return loadPromise;
        loadPromise = fetch(BURST_URL)
            .then((r) => {
                if (!r.ok) throw new Error('distant explosion wav ' + r.status);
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

    function playCue(cueId, opts) {
        if (!CUES[cueId]) return false;
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') return false;
        const ctx = audio.unlock();
        if (!ctx) return false;
        const bus = typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!bus) return false;

        const gainMul = opts && Number.isFinite(Number(opts.gain))
            ? Number(opts.gain)
            : 0.55;

        const run = () => loadBuffer(ctx).then((buf) => {
            const src = ctx.createBufferSource();
            const g = ctx.createGain();
            src.buffer = buf;
            g.gain.value = gainMul * masterSfxScale();
            src.connect(g);
            g.connect(bus);
            src.start(0);
        }).catch(() => false);

        if (ctx.state === 'suspended' && ctx.resume) {
            ctx.resume().then(run).catch(() => {});
            return true;
        }
        run();
        return true;
    }

    /** Call when a tagged vfx trigger first becomes visible (ageFrames === 0). */
    function onVfxTrigger(trigger, ageFrames) {
        if (!trigger || ageFrames !== 0) return false;
        const cue = trigger.airArenaSfx;
        if (!cue || !CUES[cue]) return false;
        return playCue(cue);
    }

    return { playCue, onVfxTrigger, CUES };
})();