// ============================================================================
// weapon-launch-audio-sync.js — launch SFX tied to combat step (not radio batch)
// ============================================================================
window.AirArenaWeaponLaunchAudioSync = (function () {
    const played = Object.create(null);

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
            if (ti < st || ti > st + 1) continue;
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