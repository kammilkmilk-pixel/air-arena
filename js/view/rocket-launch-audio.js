// ============================================================================
// rocket-launch-audio.js — Single rocket shot one-shot (Freesound 182794)
// See assets/audio/CREDITS.txt
// ============================================================================
window.AirArenaRocketLaunchAudio = (function () {
    const LAUNCH_URL = 'assets/audio/rocket-launch.flac?v=rkt182794';
    /** Source file window (seconds). */
    const SRC_OFFSET_SEC = 0.5;
    const SRC_END_SEC = 6;
    const PLAY_DURATION_SEC = SRC_END_SEC - SRC_OFFSET_SEC;
    /** Gain fade on playback timeline (seconds from fire). */
    const FADE_START_SEC = 4;
    const FADE_END_SEC = 6;
    const ATTACK_SEC = 0.02;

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
                if (!r.ok) throw new Error('rocket launch flac ' + r.status);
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

    function applyRocketGain(g, peak, t0) {
        const attack = Math.min(ATTACK_SEC, PLAY_DURATION_SEC * 0.4);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + attack);
        const fadeStart = Math.min(FADE_START_SEC, FADE_END_SEC);
        if (fadeStart > attack) {
            g.gain.setValueAtTime(peak, t0 + fadeStart);
        }
        g.gain.linearRampToValueAtTime(0.0001, t0 + FADE_END_SEC);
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
            const t0 = ctx.currentTime;
            const offset = Math.min(SRC_OFFSET_SEC, Math.max(0, buf.duration - 0.05));
            const duration = Math.min(
                PLAY_DURATION_SEC,
                Math.max(0.05, buf.duration - offset)
            );
            applyRocketGain(g, peak, t0);
            src.connect(g);
            g.connect(bus);
            src.start(0, offset, duration);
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