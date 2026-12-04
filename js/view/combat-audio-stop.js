// ============================================================================
// combat-audio-stop.js — halt all combat SFX when engagement ends
// ============================================================================
window.AirArenaCombatAudio = (function () {
    function engagementOver() {
        return typeof GameContext !== 'undefined'
            && GameContext.state
            && GameContext.state.phase === 'game_over';
    }

    function stopAll() {
        if (window.AirArenaEngineAudio && typeof window.AirArenaEngineAudio.stop === 'function') {
            window.AirArenaEngineAudio.stop();
        }
        if (window.AirArenaMinigunAudio && typeof window.AirArenaMinigunAudio.stop === 'function') {
            window.AirArenaMinigunAudio.stop();
        }
        if (window.AirArenaWeaponLaunchAudioSync
            && typeof window.AirArenaWeaponLaunchAudioSync.resetPlayed === 'function') {
            window.AirArenaWeaponLaunchAudioSync.resetPlayed();
        }
        if (window.AirArenaWeaponHitExplosionAudio
            && typeof window.AirArenaWeaponHitExplosionAudio.resetPlayed === 'function') {
            window.AirArenaWeaponHitExplosionAudio.resetPlayed();
        }
        if (window.AirArenaAudio && typeof window.AirArenaAudio.stopVoice === 'function') {
            window.AirArenaAudio.stopVoice();
        }
    }

    return { stopAll, engagementOver };
})();