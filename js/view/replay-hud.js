// ============================================================================
// replay-hud.js — replay-time seat vitals from battle log (not post-match state)
// ============================================================================
(function (global) {
    'use strict';

    const ReplayHud = {};

    function stepsPerTurn() {
        if (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) {
            return Number(CONFIG.rules.stepsPerTurn);
        }
        return 100;
    }

    function resolveCursor(val, logCount) {
        const count = Math.max(0, Number(logCount) || 0);
        if (!count) return null;
        const n = Number(val);
        const time = Number.isFinite(n) ? n : 1;
        const maxTime = count + 0.99;
        let turnIdx = Math.max(0, Math.min(count - 1, Math.floor(time) - 1));
        let progress = time - Math.floor(time);
        if (progress >= 0.99 || time >= maxTime) {
            progress = 1.0;
            turnIdx = Math.max(0, Math.min(count - 1, Math.floor(time - 0.01) - 1));
        }
        const step = Math.min(stepsPerTurn(), Math.max(0, Math.floor(progress * stepsPerTurn())));
        return { turnIdx, progress, step };
    }

    function firstPosStep(arr) {
        if (!Array.isArray(arr)) return null;
        for (let i = 0; i < arr.length; i++) {
            if (arr[i] && arr[i].pos) return i;
        }
        return null;
    }

    function pylonLaunchStep(teamId, pylonId, log) {
        if (!log || pylonId == null) return null;
        const keys = [pylonId, String(pylonId), Number(pylonId)];
        const msl = log[`${teamId}MslTracks`];
        if (msl) {
            for (let k = 0; k < keys.length; k++) {
                const at = firstPosStep(msl[keys[k]]);
                if (at != null) return at;
            }
        }
        const bombs = log[`${teamId}BombTracks`];
        if (bombs) {
            for (let k = 0; k < keys.length; k++) {
                const at = firstPosStep(bombs[keys[k]]);
                if (at != null) return at;
            }
        }
        const rkt = log[`${teamId}RktTracks`];
        if (rkt) {
            const needle = `_p${pylonId}_`;
            let min = Infinity;
            const names = Object.keys(rkt);
            for (let i = 0; i < names.length; i++) {
                if (names[i].indexOf(needle) < 0) continue;
                const at = firstPosStep(rkt[names[i]]);
                if (at != null && at < min) min = at;
            }
            if (min !== Infinity) return min;
        }
        const exploded = log[`${teamId}ExplodedAt`];
        if (exploded) {
            for (let k = 0; k < keys.length; k++) {
                const n = Number(exploded[keys[k]]);
                if (Number.isFinite(n)) return n;
            }
        }
        return null;
    }

    function clonePylon(p) {
        if (!p) return { id: 0, state: 'empty', weaponType: 'fox2' };
        return {
            id: p.id,
            weaponType: p.weaponType || p.weapon || 'fox2',
            state: p.state || 'empty',
            ammo: p.ammo,
            ammoMax: p.ammoMax
        };
    }

    function startPylons(teamId, log, prevLog) {
        const prev = prevLog && prevLog.seatEndState && prevLog.seatEndState[teamId];
        if (prev && Array.isArray(prev.pylons) && prev.pylons.length) {
            return prev.pylons.map(clonePylon);
        }
        const end = log && log.seatEndState && log.seatEndState[teamId];
        if (end && Array.isArray(end.pylons)) return end.pylons.map(clonePylon);
        return [];
    }

    function chainAp(log, teamId) {
        const block = log && log[teamId];
        const chain = block && Array.isArray(block.chain) ? block.chain[0] : null;
        const n = chain && Number(chain.resultingAP);
        return Number.isFinite(n) ? n : null;
    }

    function seatVitalsFromLog(teamId, log, prevLog, step, progress) {
        const s = Math.max(0, Math.floor(Number(step) || 0));
        const u = Math.max(0, Math.min(1, Number(progress) || 0));
        const hpArr = log && log.hpTrack && log.hpTrack[teamId];
        let hp = null;
        if (Array.isArray(hpArr) && hpArr.length) {
            const n = Number(hpArr[Math.min(s, hpArr.length - 1)]);
            if (Number.isFinite(n)) hp = n;
        }
        const endAp = chainAp(log, teamId);
        const startAp = chainAp(prevLog, teamId);
        let ap = null;
        if (startAp != null && endAp != null) ap = startAp + (endAp - startAp) * u;
        else if (endAp != null) ap = endAp;
        else if (startAp != null) ap = startAp;

        const pylons = startPylons(teamId, log, prevLog).map((p) => {
            const launchAt = pylonLaunchStep(teamId, p.id, log);
            if (launchAt != null && s >= launchAt) {
                p.state = 'empty';
                if (p.ammo != null) p.ammo = 0;
            } else if (launchAt != null && s < launchAt && p.state === 'empty') {
                p.state = 'armed';
                if (p.ammoMax != null && !(Number(p.ammo) > 0)) p.ammo = p.ammoMax;
            }
            return p;
        });

        return { hp, ap, pylons };
    }

    ReplayHud.resolveCursor = resolveCursor;
    ReplayHud.pylonLaunchStep = pylonLaunchStep;
    ReplayHud.seatVitalsFromLog = seatVitalsFromLog;

    if (typeof module !== 'undefined' && module.exports) module.exports = ReplayHud;
    global.AirArenaReplayHud = ReplayHud;
})(typeof window !== 'undefined' ? window : global);
