// ============================================================================
// chaff-dispense-audio.js — Chaff / smoke puff (Freesound 852669, 0.944–2.0s window)
// See assets/audio/CREDITS.txt. Not rocket-launch.flac.
// ============================================================================
window.AirArenaChaffDispenseAudio = (function () {
    const DISPENSE_URL = 'assets/audio/chaff-dispense.wav?v=chaff852669';
    const SRC_OFFSET_SEC = 0.944;
    const SRC_END_SEC = 2.0;
    const PLAY_DURATION_SEC = SRC_END_SEC - SRC_OFFSET_SEC;

    let buffer = null;
    let loadPromise = null;
    const preload = () => (window.AirArenaLaunchAudioPreload
        ? window.AirArenaLaunchAudioPreload.prefetch(DISPENSE_URL)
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
            ? window.AirArenaLaunchAudioPreload.decode(ctx, DISPENSE_URL)
            : fetch(DISPENSE_URL)
                .then((r) => {
                    if (!r.ok) throw new Error('chaff dispense wav ' + r.status);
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

    /** One-shot when chaff_away radio cue fires (chaff cloud start step). */
    function play(opts) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') return false;
        const ctx = audio.unlock();
        if (!ctx) return false;
        const bus = typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!bus) return false;

        const gainMul = opts && Number.isFinite(Number(opts.gain))
            ? Number(opts.gain)
            : 0.78;

        const run = () => loadBuffer(ctx).then((buf) => {
            const src = ctx.createBufferSource();
            const g = ctx.createGain();
            src.buffer = buf;
            const peak = gainMul * masterSfxScale();
            const scheduleAt = opts && Number.isFinite(Number(opts.when))
                ? Number(opts.when)
                : ctx.currentTime;
            const bufOff = opts && Number.isFinite(Number(opts.bufferOffset))
                ? Math.max(0, Math.min(PLAY_DURATION_SEC - 0.05, Number(opts.bufferOffset)))
                : 0;
            const duration = Math.min(
                PLAY_DURATION_SEC - bufOff,
                Math.max(0.05, Number(buf.duration) - bufOff)
            );
            const t0 = scheduleAt;
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(peak, t0 + 0.03);
            g.gain.linearRampToValueAtTime(0.0001, t0 + duration);
            src.connect(g);
            g.connect(bus);
            src.start(t0, bufOff, duration);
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