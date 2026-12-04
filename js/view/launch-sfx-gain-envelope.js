// ============================================================================
// launch-sfx-gain-envelope.js — shared gain curve for missile / rocket launch SFX
// ============================================================================
window.AirArenaLaunchSfxGainEnvelope = (function () {
    const FADE_START_SEC = 3;
    const ATTACK_SEC = 0.02;

    /**
     * @param {GainNode} g
     * @param {number} peak
     * @param {number} dur — buffer duration (seconds)
     * @param {number} t0 — AudioContext.currentTime
     */
    function apply(g, peak, dur, t0) {
        const d = Math.max(0.05, Number(dur) || 0.5);
        const attack = Math.min(ATTACK_SEC, d * 0.4);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + attack);
        if (d <= FADE_START_SEC) {
            g.gain.linearRampToValueAtTime(0.0001, t0 + d);
            return;
        }
        g.gain.setValueAtTime(peak, t0 + FADE_START_SEC);
        g.gain.linearRampToValueAtTime(0.0001, t0 + d);
    }

    return { apply, FADE_START_SEC, ATTACK_SEC };
})();