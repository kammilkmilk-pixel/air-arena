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
    const preload = () => (window.AirArenaLaunchAudioPreload
        ? window.AirArenaLaunchAudioPreload.prefetch(LAUNCH_URL)
        : Promise.resolve(null));

    function slicePlayWindow(ctx, full) {
        const rate = full.sampleRate;
        const start = Math.min(
            Math.max(0, Math.floor(SRC_OFFSET_SEC * rate)),
            Math.max(0, full.length - 1)
        );
        const end = Math.min(full.length, Math.floor(SRC_END_SEC * rate));
        const len = Math.max(1, end - start);
        const out = ctx.createBuffer(full.numberOfChannels, len, rate);
        for (let ch = 0; ch < full.numberOfChannels; ch++) {
            out.getChannelData(ch).set(full.getChannelData(ch).subarray(start, end));
        }
        return out;
    }

    function masterSfxScale() {
        const audio = window.AirArenaAudio;
        if (!audio || !audio.volumes) return 0.7;
        return Math.max(0, Math.min(1, (audio.volumes.master || 0.85) * (audio.volumes.sfx || 0.7)));
    }

    function loadBuffer(ctx) {
        if (buffer) return Promise.resolve(buffer);
        if (loadPromise) return loadPromise;
        const decode = window.AirArenaLaunchAudioPreload
            ? window.AirArenaLaunchAudioPreload.decode(ctx, LAUNCH_URL)
            : fetch(LAUNCH_URL)
                .then((r) => {
                    if (!r.ok) throw new Error('rocket launch flac ' + r.status);
                    return r.arrayBuffer();
                })
                .then((ab) => new Promise((resolve, reject) => {
                    ctx.decodeAudioData(ab.slice(0), resolve, reject);
                }));
        loadPromise = decode
            .then((full) => slicePlayWindow(ctx, full))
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

    function warmup(ctx) {
        const audio = window.AirArenaAudio;
        const ac = ctx || (audio && typeof audio.unlock === 'function' ? audio.unlock() : null);
        if (!ac) return Promise.resolve(false);
        return loadBuffer(ac).then(() => true).catch(() => false);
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
            const duration = Math.min(PLAY_DURATION_SEC, Math.max(0.05, buf.duration));
            applyRocketGain(g, peak, t0);
            src.connect(g);
            g.connect(bus);
            src.start(0, 0, duration);
        }).catch(() => false);

        if (ctx.state === 'suspended' && ctx.resume) {
            ctx.resume().then(run).catch(() => {});
            return true;
        }
        run();
        return true;
    }

    if (typeof window !== 'undefined') preload();

    return { play, warmup };
})();