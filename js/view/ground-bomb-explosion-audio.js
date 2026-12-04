// ============================================================================
// ground-bomb-explosion-audio.js — Bomb ground impact (Freesound 398799)
// See assets/audio/CREDITS.txt. Bomb ground_explosion cues only.
// ============================================================================
window.AirArenaGroundBombExplosionAudio = (function () {
    const BLAST_URL = 'assets/audio/ground-bomb-explosion.wav?v=bomb1';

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
        loadPromise = fetch(BLAST_URL)
            .then((r) => {
                if (!r.ok) throw new Error('ground bomb explosion wav ' + r.status);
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

    function onVfxTrigger(trigger, ageFrames) {
        if (!trigger || ageFrames !== 0) return false;
        if (trigger.airArenaSfx !== 'bomb_ground') return false;
        return play();
    }

    return { play, onVfxTrigger };
})();