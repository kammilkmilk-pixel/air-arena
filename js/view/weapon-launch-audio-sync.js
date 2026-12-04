// ============================================================================
// weapon-launch-audio-sync.js — launch SFX tied to combat step (not radio batch)
// ============================================================================
window.AirArenaWeaponLaunchAudioSync = (function () {
    const played = Object.create(null);

    const CHAFF_DISPENSE_LEAD_SEC = 0.9;
    const ASSUMED_FPS = 60;

    function stepsPerTurn() {
        if (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getStepsPerTurn === 'function') {
            const n = Number(CONFIG.getStepsPerTurn());
            if (Number.isFinite(n) && n > 0) return n;
        }
        return (typeof CONFIG !== 'undefined' && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
    }

    function animProgressStep() {
        if (typeof window !== 'undefined' && window.AirArenaBatchRun
            && typeof window.AirArenaBatchRun.animStep === 'function') {
            const s = Number(window.AirArenaBatchRun.animStep());
            if (s > 0) return s;
        }
        return 0.012;
    }

    /** Combat steps ≈ CHAFF_DISPENSE_LEAD_SEC before chaff cloud step (same model as hit SFX lead). */
    function chaffSfxLeadSteps() {
        const perSec = stepsPerTurn() * animProgressStep() * ASSUMED_FPS;
        return Math.max(1, Math.round(CHAFF_DISPENSE_LEAD_SEC * perSec));
    }

    const LAUNCH_EVENTS = {
        fire_msl: 1,
        fire_fox1: 1,
        fire_rocket: 1,
        flare_away: 1,
        chaff_away: 1
    };

    function syncFrame(battleLogRef, turnIdx, trackIdx) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;
        const log = battleLogRef[turnIdx];
        if (!log) return;
        const ti = Number(trackIdx) || 0;
        const cues = Array.isArray(log.radioCues) ? log.radioCues : [];
        if (!cues.length) return;

        for (let i = 0; i < cues.length; i++) {
            const c = cues[i];
            if (!c || !LAUNCH_EVENTS[c.event]) continue;
            const st = Number(c.step) || 0;
            const sfxStep = (c.event === 'chaff_away')
                ? Math.max(0, st - chaffSfxLeadSteps())
                : st;
            if (ti < sfxStep || ti > sfxStep + 1) continue;
            const key = `${turnIdx}|${st}|${c.speakerSeatId}|${c.event}`;
            if (played[key]) continue;
            played[key] = 1;

            if (c.event === 'fire_rocket') {
                if (window.AirArenaRocketLaunchAudio && window.AirArenaRocketLaunchAudio.play) {
                    window.AirArenaRocketLaunchAudio.play();
                }
                continue;
            }
            if (c.event === 'flare_away') {
                if (window.AirArenaFlareDispenseAudio && window.AirArenaFlareDispenseAudio.play) {
                    window.AirArenaFlareDispenseAudio.play();
                }
                continue;
            }
            if (c.event === 'chaff_away') {
                if (window.AirArenaChaffDispenseAudio && window.AirArenaChaffDispenseAudio.play) {
                    window.AirArenaChaffDispenseAudio.play();
                }
                continue;
            }
            if (window.AirArenaMissileLaunchAudio && window.AirArenaMissileLaunchAudio.play) {
                window.AirArenaMissileLaunchAudio.play();
            } else if (window.AirArenaAudio && window.AirArenaAudio.beepSfx) {
                window.AirArenaAudio.beepSfx('missile');
            }
        }
    }

    function resetPlayed() {
        Object.keys(played).forEach((k) => { delete played[k]; });
    }

    return { syncFrame, resetPlayed };
})();