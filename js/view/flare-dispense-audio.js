// ============================================================================
// flare-dispense-audio.js — Flare countermeasure burst (Freesound 387166)
// See assets/audio/CREDITS.txt. Not minigun / fire_gun audio.
// ============================================================================
window.AirArenaFlareDispenseAudio = (function () {
    const DISPENSE_URL = 'assets/audio/flare-dispense.wav?v=flare387166';

    let buffer = null;
    let loadPromise = null;
    const preload = () => (window.AirArenaLaunchAudioPreload
        ? window.AirArenaLaunchAudioPreload.prefetch(DISPENSE_URL)
        : Promise.resolve(null));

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
                    if (!r.ok) throw new Error('flare dispense wav ' + r.status);
                    return r.arrayBuffer();
                })
                .then((ab) => new Promise((resolve, reject) => {
                    ctx.decodeAudioData(ab.slice(0), resolve, reject);
                }));
        loadPromise = decode.then((b) => {
            buffer = b;
            return b;
        }).catch((err) => {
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

    /** One-shot when flare_away radio cue fires (first flare dispense step). */
    function play(opts) {
        const audio = window.AirArenaAudio;
        if (!audio || typeof audio.unlock !== 'function') return false;
        const ctx = audio.unlock();
        if (!ctx) return false;
        const bus = typeof audio.getSfxGain === 'function' ? audio.getSfxGain() : null;
        if (!bus) return false;

        const gainMul = opts && Number.isFinite(Number(opts.gain))
            ? Number(opts.gain)
            : 0.62;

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
                g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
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

    if (typeof window !== 'undefined') preload();

    return { play, warmup };
})();