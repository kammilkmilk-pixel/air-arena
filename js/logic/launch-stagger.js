// ============================================================================
// launch-stagger.js — de-conflict missile/rocket launch steps across seats
// ============================================================================

(function () {
    function staggerSlotSteps() {
        const rules = (typeof CONFIG !== 'undefined' && CONFIG.rules) ? CONFIG.rules : {};
        const n = Number(rules.missileLaunchDelay);
        return (Number.isFinite(n) && n > 0) ? Math.floor(n) : 12;
    }

    function stepsPerTurn() {
        const rules = (typeof CONFIG !== 'undefined' && CONFIG.rules) ? CONFIG.rules : {};
        const n = Number(rules.stepsPerTurn);
        return (Number.isFinite(n) && n > 0) ? Math.floor(n) : 100;
    }

    /**
     * When two or more launchers commit the same combat frame (common when both
     * sides fire together), nudge later slots forward by missileLaunchDelay so
     * launches do not pop on the same instant. Preserves per-team ordering.
     */
    function applyGlobalLaunchStagger() {
        if (typeof teams === 'undefined' || typeof combatActiveIds !== 'function') return;
        const slot = staggerSlotSteps();
        const maxStep = stepsPerTurn();
        const entries = [];

        combatActiveIds().forEach((teamId) => {
            const t = teams[teamId];
            if (!t || t.isDestroyed) return;
            const mslList = t.activeMissiles || [];
            for (let i = 0; i < mslList.length; i++) {
                const m = mslList[i];
                if (!m || m.exploded || m.active) continue;
                const step = Number(m.launchStep);
                entries.push({
                    kind: 'msl',
                    teamId,
                    tie: Number(m.pylonId) || i,
                    obj: m,
                    step: Number.isFinite(step) ? step : 0
                });
            }
            const rktList = t.activeRockets || [];
            for (let j = 0; j < rktList.length; j++) {
                const r = rktList[j];
                if (!r || r.exploded || r.active) continue;
                const ls = Number(r.launchStep);
                if (!Number.isFinite(ls) || ls < 0) continue;
                entries.push({
                    kind: 'rkt',
                    teamId,
                    tie: String(r.trackId || j),
                    obj: r,
                    step: ls
                });
            }
        });

        if (entries.length < 2) return;

        entries.sort((a, b) => {
            if (a.step !== b.step) return a.step - b.step;
            if (a.teamId !== b.teamId) return String(a.teamId).localeCompare(String(b.teamId));
            if (a.kind !== b.kind) return a.kind === 'msl' ? -1 : 1;
            return String(a.tie).localeCompare(String(b.tie));
        });

        const used = new Set();
        entries.forEach((e) => {
            let s = e.step;
            while (used.has(s)) s += slot;
            if (s > maxStep) {
                let found = false;
                for (let tryStep = e.step; tryStep <= maxStep; tryStep++) {
                    if (!used.has(tryStep)) {
                        s = tryStep;
                        found = true;
                        break;
                    }
                }
                if (!found) s = Math.min(s, maxStep);
            }
            e.obj.launchStep = s;
            if (e.kind === 'rkt') {
                e.obj.launchRatio = Math.min(1, s / Math.max(1, maxStep));
            }
            used.add(s);
        });
    }

    const api = {
        staggerSlotSteps,
        applyGlobalLaunchStagger
    };

    const root = (typeof globalThis !== 'undefined')
        ? globalThis
        : ((typeof window !== 'undefined') ? window : this);
    root.AirArenaLaunchStagger = api;
})();