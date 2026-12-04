// ============================================================================
// weapon-launch-audio-sync.js — launch SFX tied to combat step (not radio batch)
// ============================================================================
window.AirArenaWeaponLaunchAudioSync = (function () {
    const played = Object.create(null);
    let chaffTimers = [];

    /** Wall-clock seconds before chaff cloud step (accdcb3 was 0.9; +0.5s earlier). */
    const CHAFF_DISPENSE_LEAD_SEC = 1.4;
    const ASSUMED_FPS = 60;
    /** Typical gap from turn commit → first anim frame (prebake / rAF). */
    const CHAFF_ARM_UNTIL_ANIM_MS = 220;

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

    function animProgressPerSec() {
        return animProgressStep() * ASSUMED_FPS;
    }

    /** Seconds from combat anim progress 0 until cloud step is reached. */
    function cloudWallSecFromTurnStart(cloudStep, spt) {
        const perSec = animProgressPerSec();
        if (perSec <= 0) return 0;
        return (Math.max(0, Number(cloudStep) || 0) / spt) / perSec;
    }

    function clearChaffTimers() {
        for (let i = 0; i < chaffTimers.length; i++) clearTimeout(chaffTimers[i]);
        chaffTimers = [];
    }

    function fireChaffDispense(lateSec) {
        const audio = window.AirArenaChaffDispenseAudio;
        if (!audio || typeof audio.play !== 'function') return;
        const off = Math.max(0, Number(lateSec) || 0);
        audio.play(off > 0.001 ? { bufferOffset: off } : undefined);
    }

    function scheduleChaffCue(battleLogRef, turnIdx, cloudStep, speakerSeatId, untilAnimMs) {
        const key = `${turnIdx}|${cloudStep}|${speakerSeatId}|chaff_away`;
        if (played[key]) return;
        played[key] = 1;

        const spt = stepsPerTurn();
        const cloudSec = cloudWallSecFromTurnStart(cloudStep, spt);
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const playAtMs = now + Math.max(0, Number(untilAnimMs) || 0) + cloudSec * 1000 - CHAFF_DISPENSE_LEAD_SEC * 1000;

        const run = () => {
            const late = Math.max(0, ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - playAtMs) / 1000;
            fireChaffDispense(late);
        };

        const delay = playAtMs - now;
        if (delay <= 2) {
            run();
            return;
        }
        const tid = setTimeout(run, delay);
        chaffTimers.push(tid);
    }

    function armChaffDispenseForTurn(battleLogRef, turnIdx, opts) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;
        const log = battleLogRef[turnIdx];
        if (!log || !Array.isArray(log.radioCues)) return;
        const untilAnimMs = opts && Number.isFinite(Number(opts.untilAnimMs))
            ? Number(opts.untilAnimMs)
            : CHAFF_ARM_UNTIL_ANIM_MS;
        for (let i = 0; i < log.radioCues.length; i++) {
            const c = log.radioCues[i];
            if (!c || c.event !== 'chaff_away') continue;
            scheduleChaffCue(battleLogRef, turnIdx, Number(c.step) || 0, c.speakerSeatId, untilAnimMs);
        }
    }

    function syncChaffDispenseByAnim(battleLogRef, turnIdx, animProgress) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;
        if (!Number.isFinite(Number(animProgress))) return;
        const log = battleLogRef[turnIdx];
        if (!log || !Array.isArray(log.radioCues)) return;
        const spt = stepsPerTurn();
        const perSec = animProgressPerSec();
        if (perSec <= 0) return;
        const ap = Math.max(0, Number(animProgress));

        for (let i = 0; i < log.radioCues.length; i++) {
            const c = log.radioCues[i];
            if (!c || c.event !== 'chaff_away') continue;
            const st = Number(c.step) || 0;
            const key = `${turnIdx}|${st}|${c.speakerSeatId}|chaff_away`;
            if (played[key]) continue;
            const cloudAp = st / spt;
            const secUntilCloud = (cloudAp - ap) / perSec;
            if (secUntilCloud > CHAFF_DISPENSE_LEAD_SEC) continue;
            played[key] = 1;
            const late = Math.max(0, CHAFF_DISPENSE_LEAD_SEC - secUntilCloud);
            fireChaffDispense(late);
        }
    }

    const LAUNCH_EVENTS = {
        fire_msl: 1,
        fire_fox1: 1,
        fire_rocket: 1,
        flare_away: 1,
        chaff_away: 1
    };

    function syncFrame(battleLogRef, turnIdx, trackIdx, animProgress) {
        if (!Array.isArray(battleLogRef) || turnIdx < 0) return;
        const log = battleLogRef[turnIdx];
        if (!log) return;
        const ti = Number(trackIdx) || 0;
        const cues = Array.isArray(log.radioCues) ? log.radioCues : [];

        syncChaffDispenseByAnim(battleLogRef, turnIdx, animProgress);

        if (!cues.length) return;

        for (let i = 0; i < cues.length; i++) {
            const c = cues[i];
            if (!c || !LAUNCH_EVENTS[c.event]) continue;
            if (c.event === 'chaff_away') continue;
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
            if (window.AirArenaMissileLaunchAudio && window.AirArenaMissileLaunchAudio.play) {
                window.AirArenaMissileLaunchAudio.play();
            } else if (window.AirArenaAudio && window.AirArenaAudio.beepSfx) {
                window.AirArenaAudio.beepSfx('missile');
            }
        }
    }

    function onTurnAnimStart(battleLogRef, turnIdx) {
        armChaffDispenseForTurn(battleLogRef, turnIdx, { untilAnimMs: 0 });
    }

    function resetPlayed() {
        clearChaffTimers();
        Object.keys(played).forEach((k) => { delete played[k]; });
    }

    return {
        syncFrame,
        resetPlayed,
        armChaffDispenseForTurn,
        onTurnAnimStart,
        CHAFF_DISPENSE_LEAD_SEC
    };
})();