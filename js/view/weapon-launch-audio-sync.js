// ============================================================================
// weapon-launch-audio-sync.js — launch SFX tied to combat step (not radio batch)
// ============================================================================
window.AirArenaWeaponLaunchAudioSync = (function () {
    const played = Object.create(null);

    function stepsPerTurn() {
        if (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getStepsPerTurn === 'function') {
            return CONFIG.getStepsPerTurn();
        }
        return (CONFIG && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
    }

    function firstTrackStep(track) {
        if (!Array.isArray(track)) return null;
        for (let i = 0; i < track.length; i++) {
            if (track[i] != null) return i;
        }
        return null;
    }

    function seatIdsFromLog(log) {
        const ids = [];
        if (!log || typeof log !== 'object') return ids;
        Object.keys(log).forEach((k) => {
            const m = /^(.+)MslTracks$/.exec(k);
            if (m && m[1]) ids.push(m[1]);
        });
        return ids;
    }

    function tryPlay(key, turnIdx, trackIdx, launchStep, playFn) {
        const step = Number(launchStep);
        if (!Number.isFinite(step) || step < 0) return;
        if (trackIdx < step || trackIdx > step + 1) return;
        const fullKey = `${turnIdx}|${key}|${step}`;
        if (played[fullKey]) return;
        played[fullKey] = 1;
        if (typeof playFn === 'function') playFn();
    }

    function syncFrame(battleLogRef, turnIdx, trackIdx) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;
        const log = battleLogRef[turnIdx];
        if (!log) return;

        seatIdsFromLog(log).forEach((id) => {
            const mslMap = log[`${id}MslTracks`];
            if (mslMap && typeof mslMap === 'object') {
                Object.keys(mslMap).forEach((pylonId) => {
                    const launchStep = firstTrackStep(mslMap[pylonId]);
                    if (launchStep == null) return;
                    tryPlay(`msl:${id}:${pylonId}`, turnIdx, trackIdx, launchStep, () => {
                        if (window.AirArenaMissileLaunchAudio && window.AirArenaMissileLaunchAudio.play) {
                            window.AirArenaMissileLaunchAudio.play();
                        } else if (window.AirArenaAudio && window.AirArenaAudio.beepSfx) {
                            window.AirArenaAudio.beepSfx('missile');
                        }
                    });
                });
            }
            const rktMap = log[`${id}RktTracks`];
            if (rktMap && typeof rktMap === 'object') {
                Object.keys(rktMap).forEach((trackId) => {
                    const launchStep = firstTrackStep(rktMap[trackId]);
                    if (launchStep == null) return;
                    tryPlay(`rkt:${id}:${trackId}`, turnIdx, trackIdx, launchStep, () => {
                        if (window.AirArenaRocketLaunchAudio && window.AirArenaRocketLaunchAudio.play) {
                            window.AirArenaRocketLaunchAudio.play();
                        }
                    });
                });
            }
        });
    }

    function resetPlayed() {
        Object.keys(played).forEach((k) => { delete played[k]; });
    }

    return { syncFrame, resetPlayed, firstTrackStep };
})();