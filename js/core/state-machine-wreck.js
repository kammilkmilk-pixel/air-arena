// ============================================================================
// state-machine-wreck.js - soft-kill wreck fall / debris API mixin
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

    beginWreckFall(teamId, burstAfterTurns = 1) {
        const t = this.getTeamOrNull(teamId);
        if (!t) return false;
        t.isDestroyed = true;
        t.wreckPhase = 'falling';
        t.wreckBurstTurn = Number(GameContext.state.currentTurn || 1) + Math.max(1, burstAfterTurns);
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

    finalizeWreckBurst(teamId) {
        const t = this.getTeamOrNull(teamId);
        if (!t) return false;
        const pos = t.wrapper ? t.wrapper.position.clone() : null;
        const quat = t.wrapper
            ? (t.wrapper.userData.logicalQuat || t.wrapper.quaternion).clone()
            : null;
        t.wreckPhase = 'gone';
        t.isDestroyed = true;
        this.markDestroyedFlightState(teamId);
        if (pos && typeof window.spawnAircraftDebris === 'function') {
            window.spawnAircraftDebris(pos, quat, t.colorMain);
        }
        if (pos && typeof battleLog !== 'undefined' && battleLog.length) {
            const log = battleLog[battleLog.length - 1];
            if (log) {
                if (!log.vfxTriggers) log.vfxTriggers = [];
                const steps = (typeof CONFIG !== 'undefined' && CONFIG.rules && CONFIG.rules.stepsPerTurn)
                    ? CONFIG.rules.stepsPerTurn
                    : 100;
                log.vfxTriggers.push({
                    type: 'debris',
                    step: Math.max(0, steps - 1),
                    pos: pos.clone(),
                    color: t.colorMain || '#555555',
                    quat: quat ? quat.clone() : null
                });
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
