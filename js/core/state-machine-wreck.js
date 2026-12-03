// ============================================================================
// state-machine-wreck.js - soft-kill wreck fall until ground impact API mixin
// ============================================================================
window.StateMachineWreckApi = {
    markDestroyedFlightState(teamId) {
        const t = this.getTeamOrNull(teamId);
        if (!t) return false;
        t.ap = 0;
        t.throttle = 1;
        t.ready = true;
        if (typeof this.markAIDestroyedStatus === 'function') {
            this.markAIDestroyedStatus(teamId);
        }
        return true;
    },

    beginWreckFall(teamId, burstAfterTurns = 0) {
        const t = this.getTeamOrNull(teamId);
        if (!t) return false;
        t.isDestroyed = true;
        t.wreckPhase = 'falling';
        t.wreckBurstTurn = burstAfterTurns > 0
            ? Number(GameContext.state.currentTurn || 1) + Math.max(1, burstAfterTurns)
            : 0;
        this.markDestroyedFlightState(teamId);
        if (t.wrapper) {
            t.wrapper.visible = true;
            if (t.wrapper.userData.exhaust) t.wrapper.userData.exhaust.group.visible = false;
        }
        if (window.AirArenaMultiView) {
            if (typeof window.AirArenaMultiView.close === 'function') window.AirArenaMultiView.close(teamId);
            if (typeof window.AirArenaMultiView.pruneDestroyed === 'function') window.AirArenaMultiView.pruneDestroyed();
            if (typeof window.uiRefreshTeamModeButtons === 'function') window.uiRefreshTeamModeButtons();
        }
        return true;
    },

    _pushWreckGroundExplosion(log, pos, step) {
        if (!log || !pos) return;
        if (!log.vfxTriggers) log.vfxTriggers = [];
        const crashSeed = ((Math.random() * 0xffffffff) >>> 0);
        log.vfxTriggers.push({
            type: 'ground_explosion',
            step: Math.max(0, Number(step) || 0),
            pos: pos.clone ? pos.clone() : pos,
            radius: 9.0,
            scale: 1.25,
            seed: crashSeed,
            surface: 'ground'
        });
        if (typeof sparkBurstTrigger === 'function') {
            log.vfxTriggers.push(sparkBurstTrigger(
                Math.max(0, Number(step) || 0),
                pos.clone ? pos.clone() : pos,
                48,
                0.65,
                { fountain: true, wind: new THREE.Vector3(0, 0.35, 0) }
            ));
        }
    },

    finalizeWreckBurst(teamId) {
        const t = this.getTeamOrNull(teamId);
        if (!t) return false;
        const pos = t.wrapper ? t.wrapper.position.clone() : null;
        t.wreckPhase = 'gone';
        t.isDestroyed = true;
        this.markDestroyedFlightState(teamId);
        if (pos && typeof battleLog !== 'undefined' && battleLog.length) {
            const log = battleLog[battleLog.length - 1];
            if (log) {
                const steps = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stepsPerTurn)
                    ? CONFIG.rules.stepsPerTurn
                    : 100;
                this._pushWreckGroundExplosion(log, pos, steps - 1);
            }
        }
        if (t.wrapper) t.wrapper.visible = false;
        if (window.AirArenaMultiView) {
            if (typeof window.AirArenaMultiView.close === 'function') window.AirArenaMultiView.close(teamId);
            if (typeof window.AirArenaMultiView.pruneDestroyed === 'function') window.AirArenaMultiView.pruneDestroyed();
            if (typeof window.uiRefreshTeamModeButtons === 'function') window.uiRefreshTeamModeButtons();
        }
        return true;
    }
};
