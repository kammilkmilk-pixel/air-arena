// ============================================================================
// rocket-launch-audio.js — Single rocket shot one-shot (Freesound 521377)
// See assets/audio/CREDITS.txt
// ============================================================================
window.AirArenaRocketLaunchAudio = (function () {
    const LAUNCH_URL = 'assets/audio/rocket-launch.mp3?v=rkt1';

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
        loadPromise = fetch(LAUNCH_URL)
            .then((r) => {
                if (!r.ok) throw new Error('rocket launch mp3 ' + r.status);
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

    /** One rocket leaving the pod (per fire_rocket radio cue). */
    function play(opts) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') return false;
        const ctx = audio.unlock();
        if (!ctx) return false;
        const bus = typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!bus) return false;

        const gainMul = opts && Number.isFinite(Number(opts.gain))
            ? Number(opts.gain)
            : 0.48;

        const run = () => loadBuffer(ctx).then((buf) => {
            const src = ctx.createBufferSource();
            const g = ctx.createGain();
            src.buffer = buf;
            const peak = gainMul * masterSfxScale();
            const dur = Math.max(0.05, Number(buf.duration) || 0.5);
            const t0 = ctx.currentTime;
            if (window.AirArenaLaunchSfxGainEnvelope
                && typeof window.AirArenaLaunchSfxGainEnvelope.apply === 'function') {
                window.AirArenaLaunchSfxGainEnvelope.apply(g, peak, dur, t0);
            } else {
                g.gain.setValueAtTime(0.0001, t0);
                g.gain.linearRampToValueAtTime(peak, t0 + 0.02);
                const silentAt = Math.min(5.5, dur);
                g.gain.setValueAtTime(peak, t0 + Math.min(3, dur));
                g.gain.linearRampToValueAtTime(0.0001, t0 + silentAt);
            }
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

    return { play };
})();