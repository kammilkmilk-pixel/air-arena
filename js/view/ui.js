// ============================================================================
// ui.js - MFD 儀表板與輸入控制 (5檔磁吸滑軌控制)
// ============================================================================

function uiCurrentTeamId() { return GameContext.getActiveTeamId(); }
function uiCurrentTeam() { return GameContext.getActiveTeam(); }
function uiRefreshPreview(team) { GameContext.callService('updateTacticalPreview', team); }
let uiAutoAIBattleTimer = null;
let uiAutoAIFirstDelayDone = false;
let uiTurnComputeBusy = false;

/** Yield so the browser can paint the computing overlay before sync AI / resolution. */
function uiYieldPaint() {
    if (window.AirArenaBatchRun && typeof AirArenaBatchRun.isActive === 'function' && AirArenaBatchRun.isActive()) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            resolve();
        };
        setTimeout(finish, 50);
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                requestAnimationFrame(finish);
            });
        }
    });
}

function uiShowComputingOverlay(subtitle = '戰術結算與 AI 決策') {
    const lock = document.getElementById('combat-lock-screen');
    if (lock) {
        lock.style.display = 'block';
        lock.classList.add('is-visible');
        lock.setAttribute('aria-busy', 'true');
    }
    const bar = document.getElementById('replay-control-bar');
    if (bar) bar.classList.add('is-computing');
    // Keep user collapse: do not auto-expand roster/status/tree during engage compute.
    const repStatus = document.getElementById('replay-status');
    if (repStatus) {
        repStatus.innerText = '狀態: 運算中';
        repStatus.style.color = '#ffcc66';
    }
    uiSetComputeSub(subtitle);
    const dashboard = document.getElementById('ui-dashboard');
    if (dashboard) {
        dashboard.style.pointerEvents = 'none';
        dashboard.style.opacity = '0.2';
    }
    uiSetControlsVisible(false);
}

function uiHideComputingOverlay() {
    const lock = document.getElementById('combat-lock-screen');
    if (lock) {
        lock.style.display = 'none';
        lock.classList.remove('is-visible');
        lock.setAttribute('aria-busy', 'false');
    }
    const bar = document.getElementById('replay-control-bar');
    if (bar) bar.classList.remove('is-computing');
    const sub = document.getElementById('compute-lock-sub');
    if (sub) {
        sub.textContent = '';
        sub.hidden = true;
    }
}

function uiRestorePlanningUiAfterCompute() {
    uiHideComputingOverlay();
    if (!GameContext.isAnimating() && !GameContext.isReplayMode()) {
        const dashboard = document.getElementById('ui-dashboard');
        if (dashboard) {
            dashboard.style.pointerEvents = 'auto';
            dashboard.style.opacity = '1.0';
        }
        const repStatus = document.getElementById('replay-status');
        if (repStatus && repStatus.innerText === '狀態: 運算中') {
            repStatus.innerText = '狀態: 戰術規劃中';
            repStatus.style.color = '#aaa';
        }
        if (typeof uiSyncSelectionChrome === 'function') uiSyncSelectionChrome(uiCurrentTeamId());
    }
}

function uiGetLivingHumanTeamIds() {
    const living = (GameContext.getLivingTeamIds && GameContext.getLivingTeamIds())
        || (typeof uiLivingTeamIds === 'function' ? uiLivingTeamIds() : []);
    return living.filter((id) => {
        const t = teams[id];
        return !!(t && !t.aiEnabled && !t.isDestroyed && t.matchActive !== false);
    });
}

/** Prefer current human seat, else same-faction human, else first living human. */
function uiPickControlTeamAfterSettle(preferredId) {
    const humans = uiGetLivingHumanTeamIds();
    if (!humans.length) {
        return preferredId || GameContext.getActiveTeamId() || 'red';
    }
    if (preferredId && humans.includes(preferredId)) return preferredId;
    const active = GameContext.getActiveTeamId();
    if (humans.includes(active)) return active;
    if (active && GameContext.getFaction) {
        const af = GameContext.getFaction(active);
        const same = humans.find((id) => GameContext.getFaction(id) === af);
        if (same) return same;
    }
    return humans[0];
}

/**
 * After combat settle: if any human is alive, force their seat + camera and show stick panel.
 * Fixes occasional stuck state when active seat was AI (or computing overlay hid controls).
 */
function uiForceHumanControlView() {
    const humans = uiGetLivingHumanTeamIds();
    if (!humans.length) {
        if (typeof uiSyncSelectionChrome === 'function') uiSyncSelectionChrome(uiCurrentTeamId());
        return null;
    }
    let preferred = GameContext.getActiveTeamId();
    if (window.AirArenaNetplay && AirArenaNetplay.isActive && AirArenaNetplay.isActive()
        && AirArenaNetplay.getLocalSeatId) {
        const seat = AirArenaNetplay.getLocalSeatId();
        if (seat && humans.includes(seat)) preferred = seat;
    }
    const next = uiPickControlTeamAfterSettle(preferred);
    // Save combat multi-view BEFORE selectTeam focuses a single seat.
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.collapseForHumanPlanning === 'function') {
        window.AirArenaMultiView.collapseForHumanPlanning(next);
    }
    if (typeof selectTeam === 'function') {
        selectTeam(next);
    } else {
        GameContext.setActiveTeamId(next);
    }
    // Guarantee panel even if selectTeam no-op'd (replay/matchActive edge cases).
    if (!GameContext.isAnimating() && !GameContext.isReplayMode()) {
        const dashboard = document.getElementById('ui-dashboard');
        if (dashboard) {
            dashboard.style.pointerEvents = 'auto';
            dashboard.style.opacity = '1.0';
        }
        uiSetControlsVisible(true);
        const t = teams[next];
        if (t && typeof updateDashboardUI === 'function') updateDashboardUI(t);
        if (t && typeof uiRefreshPreview === 'function') uiRefreshPreview(t);
    } else if (typeof uiSyncSelectionChrome === 'function') {
        uiSyncSelectionChrome(next);
    }
    return next;
}
window.uiForceHumanControlView = uiForceHumanControlView;
window.uiPickControlTeamAfterSettle = uiPickControlTeamAfterSettle;

function uiSetComputeSub(subtitle) {
    const sub = document.getElementById('compute-lock-sub');
    if (!sub) return;
    const text = subtitle != null ? String(subtitle) : '';
    sub.textContent = text;
    sub.hidden = !text;
}

/**
 * Run pending AI seats (with paint yields), then resolve the turn if everyone is ready.
 * Shows computing feedback in the top status row (spinner + 狀態) while JS blocks.
 */
async function uiRunPendingAIAndMaybeResolve() {
    if (uiTurnComputeBusy || GameContext.isAnimating() || GameContext.isReplayMode()) return false;
    uiTurnComputeBusy = true;
    let handedToTurnExec = false;
    try {
        const living = uiLivingTeamIds();
        const pendingHumans = living.filter((id) => {
            const t = teams[id];
            return !!(t && !t.aiEnabled && !t.ready && !t.isDestroyed && t.matchActive !== false);
        });
        // Wait until all living human seats have submitted before computing AI or locking the HUD.
        if (pendingHumans.length > 0) return false;
        const pendingAi = living.filter((id) => {
            const t = teams[id];
            return !!(t && t.aiEnabled && !t.ready && !t.isDestroyed && t.matchActive !== false);
        });
        const allReadyAlready = !!(GameContext.areAllLivingReady && GameContext.areAllLivingReady());
        if (!pendingAi.length && !allReadyAlready) return false;

        uiShowComputingOverlay(pendingAi.length ? 'NPC 決策中…' : '戰術結算中…');
        await uiYieldPaint();

        // WEGO simultaneous planning: snapshot turn-start state before any AI seat commits,
        // and mask live queuedAction so neither modern nor baseline brains can peek at another
        // seat's current-turn weapon/missile submission.
        const turnStartSnapshot = (GameContext && GameContext.getSerializableBattleState)
            ? GameContext.getSerializableBattleState()
            : null;
        if (turnStartSnapshot && turnStartSnapshot.teams) {
            Object.keys(turnStartSnapshot.teams).forEach((tid) => {
                const st = turnStartSnapshot.teams[tid];
                if (st) st.queuedAction = 'none';
            });
        }
        const stashedLiveQueued = {};
        living.forEach((tid) => {
            const t = teams[tid];
            if (!t) return;
            stashedLiveQueued[tid] = t.queuedAction;
            t.queuedAction = 'none';
        });

        const plannedBatch = [];
        try {
            for (let i = 0; i < pendingAi.length; i++) {
                const id = pendingAi[i];
                uiSetComputeSub(`NPC 決策 ${String(id).toUpperCase()} (${i + 1}/${pendingAi.length})…`);
                const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
                const planned = uiPlanAI(id, turnStartSnapshot);
                if (planned && planned.deferred && planned.action) {
                    plannedBatch.push({ id, action: planned.action });
                } else if (teams[id]) {
                    // Legacy baseline brain called applyPilotAction directly: stash its queuedAction
                    // and re-mask until all pending seats finish planning.
                    stashedLiveQueued[id] = teams[id].queuedAction;
                    teams[id].queuedAction = 'none';
                }
                const dt = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
                if (!window.AirArenaHitchLast) window.AirArenaHitchLast = {};
                window.AirArenaHitchLast.decide = window.AirArenaHitchLast.decide || {};
                window.AirArenaHitchLast.decide[id] = Math.round(dt);
                await uiYieldPaint();
            }
        } finally {
            Object.keys(stashedLiveQueued).forEach((tid) => {
                if (teams[tid]) teams[tid].queuedAction = stashedLiveQueued[tid];
            });
        }

        // Batch-commit all planned AI actions simultaneously after planning completes.
        for (let i = 0; i < plannedBatch.length; i++) {
            uiCommitAIAction(plannedBatch[i].id, plannedBatch[i].action);
        }

        if (GameContext.areAllLivingReady && GameContext.areAllLivingReady()) {
            uiSetComputeSub('戰術結算中…');
            await uiYieldPaint();
            handedToTurnExec = true;
            if (window.executeTurnSimultaneously) window.executeTurnSimultaneously();
            return true;
        }
        uiRestorePlanningUiAfterCompute();
        return false;
    } catch (err) {
        console.error('回合提交運算失敗：', err);
        uiRestorePlanningUiAfterCompute();
        return false;
    } finally {
        if (!handedToTurnExec) uiTurnComputeBusy = false;
        else {
            // Turn exec owns the lock screen until playing; release busy after schedule.
            uiTurnComputeBusy = false;
        }
    }
}
window.uiShowComputingOverlay = uiShowComputingOverlay;
window.uiHideComputingOverlay = uiHideComputingOverlay;
window.uiRunPendingAIAndMaybeResolve = uiRunPendingAIAndMaybeResolve;
let uiMatchSetupState = {
    mode: '1v1',
    mapId: 'citymap',
    spawnAltitude: 60,
    spawnSeparation: 200,
    playerFaction: 'red',
    playMode: 'pve',
    coopLayout: 'wing',
    challengeId: 'skirmish',
    gameRule: 'standard',
    lastPveChallengeId: 'skirmish',
    lastCoopChallengeId: 'coop-2v2',
    seats: {
        'red-1': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'nori' },
        'red-2': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'hawk' },
        'red-3': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'viper' },
        'red-4': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'nova' },
        'blue-1': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'fox' },
        'blue-2': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'kite' },
        'blue-3': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'echo' },
        'blue-4': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'apex' }
    }
};
let uiMatchSetupBound = false;

function uiSanitizeSpawnAltitude(alt) {
    if (GameContext && GameContext.sanitizeSpawnAltitude) return GameContext.sanitizeSpawnAltitude(alt);
    const n = Math.round(Number(alt));
    return [28, 45, 60, 80, 92].includes(n) ? n : 60;
}

function uiSanitizeSpawnSeparation(sep) {
    if (GameContext && GameContext.sanitizeSpawnSeparation) return GameContext.sanitizeSpawnSeparation(sep);
    const n = Math.round(Number(sep));
    return [60, 100, 140, 200].includes(n) ? n : 200;
}

function uiSyncSpawnSelects(altitude, separation) {
    const alt = String(uiSanitizeSpawnAltitude(altitude));
    const sep = String(uiSanitizeSpawnSeparation(separation));
    ['match-spawn-alt', 'arena-spawn-alt'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = alt;
    });
    ['match-spawn-sep', 'arena-spawn-sep'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = sep;
    });
}

function uiSanitizeMatchMode(mode) {
    if (GameContext && GameContext.sanitizeMatchMode) return GameContext.sanitizeMatchMode(mode);
    return (mode === '2v2' || mode === '3v3' || mode === '4v4') ? mode : '1v1';
}

function uiTeamSizeForMode(mode) {
    const m = uiSanitizeMatchMode(mode);
    if (m === '4v4') return 4;
    if (m === '3v3') return 3;
    if (m === '2v2') return 2;
    return 1;
}

function uiMatchSeatDefs(mode) {
    const perSide = uiTeamSizeForMode(mode);
    const out = [];
    for (let i = 1; i <= perSide; i++) {
        out.push({
            id: `red-${i}`,
            label: `RED-${i}`,
            faction: 'red',
            slot: i,
            elementId: (perSide === 4 && i >= 3) ? 2 : 1,
            live: true
        });
    }
    for (let i = 1; i <= perSide; i++) {
        out.push({
            id: `blue-${i}`,
            label: `BLUE-${i}`,
            faction: 'blue',
            slot: i,
            elementId: (perSide === 4 && i >= 3) ? 2 : 1,
            live: true
        });
    }
    return out;
}

/** Catalog rows: Lab = all seats + AI brains; PVP/PVE = player faction loadout only. */
function uiCatalogVisibleSeatDefs(mode, playMode, labCatalog) {
    const defs = uiMatchSeatDefs(mode);
    if (labCatalog) return defs;
    const pm = uiSanitizePlayMode(playMode);
    if (pm !== 'pvp' && pm !== 'pve' && pm !== 'coop') return defs;
    if (pm === 'coop' && uiMatchSetupState.coopLayout === 'duo') {
        return defs.filter((d) => d.id === 'red-1' || d.id === 'blue-1');
    }
    const fac = uiMatchSetupState.playerFaction === 'blue' ? 'blue' : 'red';
    return defs.filter((d) => d.faction === fac);
}

function uiMirrorCoopDuoAiLoadout(seats) {
    [['red-1', 'red-2'], ['blue-1', 'blue-2']].forEach(([srcId, dstId]) => {
        const src = seats[srcId];
        if (!src || !seats[dstId]) return;
        seats[dstId].loadout = src.loadout;
        seats[dstId].pylons = (src.pylons || []).slice();
        seats[dstId].control = 'ai';
        seats[dstId].aiModel = 'Asuke_03';
    });
}

function uiMirrorPveEnemyLoadout(seats, mode, playerFaction) {
    const fac = playerFaction === 'blue' ? 'blue' : 'red';
    const opp = fac === 'blue' ? 'red' : 'blue';
    const perSide = uiTeamSizeForMode(mode);
    for (let n = 1; n <= perSide; n++) {
        const srcId = `${fac}-${n}`;
        const dstId = `${opp}-${n}`;
        const src = seats[srcId];
        if (!src || !seats[dstId]) continue;
        seats[dstId].loadout = src.loadout;
        seats[dstId].pylons = (src.pylons || []).slice();
        seats[dstId].control = 'ai';
        seats[dstId].aiModel = 'Asuke_03';
    }
}

function uiFinalizeCatalogSeatControls(seats, mode, playMode, playerFaction, labCatalog) {
    const pm = uiSanitizePlayMode(playMode);
    if (labCatalog) return;
    // Preserve per-seat Human / AI choices on player-visible seats (defaulting to Human across PVP & PVE).
    // In PVE / Co-op, enemy-side seats still mirror loadout and run Asuke_03 AI.
    if (pm === 'pve') uiMirrorPveEnemyLoadout(seats, mode, playerFaction);
    if (pm === 'coop') {
        const layout = uiMatchSetupState.coopLayout === 'duo' ? 'duo' : 'wing';
        if (layout === 'wing') {
            uiMirrorPveEnemyLoadout(seats, mode, playerFaction);
        } else {
            uiMirrorCoopDuoAiLoadout(seats);
        }
    }
}

/** Co-op catalog tab/challenge: code stays wired; UI hidden until survival-mode design ships. Dev: ?coop=1 */
function uiCoopCatalogExposed() {
    try {
        const q = new URLSearchParams(window.location.search || '');
        return q.get('coop') === '1' || q.get('coop') === 'true';
    } catch (e) {
        return false;
    }
}

function uiApplyCoopCatalogVisibility() {
    const exposed = uiCoopCatalogExposed();
    const screen = document.getElementById('startup-screen');
    const panel = document.getElementById('match-setup-panel');
    if (screen) screen.setAttribute('data-coop-catalog-exposed', exposed ? '1' : '0');
    if (panel) panel.setAttribute('data-coop-catalog-exposed', exposed ? '1' : '0');
    document.querySelectorAll('.catalog-play-mode-btn[data-play-mode="coop"]').forEach((btn) => {
        btn.hidden = !exposed;
        btn.setAttribute('aria-hidden', exposed ? 'false' : 'true');
        btn.tabIndex = exposed ? 0 : -1;
    });
}

function uiSanitizePlayMode(mode) {
    const m = String(mode || '').toLowerCase();
    if (m === 'coop' && !uiCoopCatalogExposed()) return 'pve';
    if (m === 'pvp' || m === 'lab' || m === 'coop') return m;
    return 'pve';
}

function uiIsCoopCatalog() {
    return uiSanitizePlayMode(uiMatchSetupState.playMode) === 'coop';
}

function uiIsLabCatalog() {
    if (uiSanitizePlayMode(uiMatchSetupState.playMode) === 'lab') return true;
    const id = uiMatchSetupState.challengeId || 'skirmish';
    if (typeof AirArenaChallenges !== 'undefined' && AirArenaChallenges.isLab) {
        return AirArenaChallenges.isLab(id);
    }
    return id === 'lab';
}

function uiApplyCatalogPlayMode() {
    const mode = uiSanitizePlayMode(uiMatchSetupState.playMode);
    uiMatchSetupState.playMode = mode;
    const panel = document.getElementById('match-setup-panel');
    const screen = document.getElementById('startup-screen');
    if (panel) panel.setAttribute('data-play-mode', mode);
    if (screen) screen.setAttribute('data-play-mode', mode);
    document.querySelectorAll('.catalog-play-mode-btn').forEach((btn) => {
        const on = btn.getAttribute('data-play-mode') === mode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const queueBtn = document.getElementById('btn-match-queue');
    if (queueBtn) queueBtn.disabled = mode === 'coop';
    uiApplyCoopCatalogVisibility();
}

function uiSetCatalogPlayMode(next) {
    if (String(next || '').toLowerCase() === 'coop' && !uiCoopCatalogExposed()) {
        uiSetCatalogPlayMode('pve');
        return;
    }
    const mode = uiSanitizePlayMode(next);
    const prev = uiSanitizePlayMode(uiMatchSetupState.playMode);
    if (prev === 'pve' && uiMatchSetupState.challengeId && uiMatchSetupState.challengeId !== 'lab') {
        uiMatchSetupState.lastPveChallengeId = uiMatchSetupState.challengeId;
    }
    if (prev === 'coop' && uiMatchSetupState.challengeId) {
        uiMatchSetupState.lastCoopChallengeId = uiMatchSetupState.challengeId;
    }
    uiMatchSetupState.playMode = mode;
    if (mode === 'lab') {
        uiMatchSetupState.challengeId = 'lab';
    } else if (mode === 'coop') {
        uiMatchSetupState.mode = '2v2';
        const keep = uiMatchSetupState.lastCoopChallengeId || 'coop-2v2';
        uiMatchSetupState.challengeId = keep;
        document.querySelectorAll('.match-mode-btn').forEach((btn) => {
            btn.classList.toggle('is-active', btn.getAttribute('data-mode') === '2v2');
        });
    } else if (mode === 'pve') {
        const keep = uiMatchSetupState.lastPveChallengeId || uiMatchSetupState.challengeId;
        uiMatchSetupState.challengeId = (keep && keep !== 'lab') ? keep : 'skirmish';
    } else {
        uiMatchSetupState.challengeId = 'skirmish';
    }
    uiApplyCatalogPlayMode();
    uiRefreshChallengeSelect();
    uiRefreshMapSelect();
    uiApplyCatalogChrome();
    uiSyncCoopLayoutButtons();
    uiRenderMatchSeatList();
}

function uiSyncCoopLayoutButtons() {
    const layout = uiMatchSetupState.coopLayout === 'duo' ? 'duo' : 'wing';
    document.querySelectorAll('.match-coop-layout-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-coop-layout') === layout);
    });
    const hint = document.getElementById('match-coop-hint');
    if (hint) {
        hint.textContent = layout === 'duo' ? uiT('catalog.coopHintDuo') : uiT('catalog.coopHintWing');
    }
}

const UI_CATALOG_UI_BUILD = 'asuke3-ops';

function uiCatalogBuildLabel() {
    const panel = document.getElementById('match-setup-panel');
    const fromDom = panel && panel.getAttribute('data-catalog-build');
    return String(fromDom || UI_CATALOG_UI_BUILD || '').trim();
}

function uiCatalogDisplayVersion() {
    if (typeof CONFIG !== 'undefined' && typeof CONFIG.getDisplayVersion === 'function') {
        return CONFIG.getDisplayVersion();
    }
    if (typeof CONFIG !== 'undefined' && CONFIG.version) {
        const m = String(CONFIG.version).match(/^(\d+)\.(\d+)/);
        if (m) return m[1] + '.' + m[2];
        return String(CONFIG.version);
    }
    return '3.8';
}

function uiApplyCatalogVersion() {
    const el = document.getElementById('match-setup-version');
    if (!el) return;
    const build = uiCatalogBuildLabel();
    const base = uiCatalogDisplayVersion();
    el.textContent = build ? `${base} · ${build}` : base;
}

function uiT(key) {
    if (window.AirArenaLocale && typeof AirArenaLocale.t === 'function') {
        return AirArenaLocale.t(key);
    }
    return key;
}

function uiTf(key, vars) {
    if (window.AirArenaLocale && typeof AirArenaLocale.tf === 'function') {
        return AirArenaLocale.tf(key, vars);
    }
    let s = uiT(key);
    if (vars && typeof vars === 'object') {
        Object.keys(vars).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
    }
    return s;
}

function uiApplyLocaleChrome() {
    if (window.AirArenaLocale && typeof AirArenaLocale.applyDom === 'function') {
        AirArenaLocale.applyDom();
    } else if (document && document.title !== 'ACTIVE THEATER') {
        document.title = 'ACTIVE THEATER';
    }
}

function uiOnLocaleChange() {
    uiApplyLocaleChrome();
    uiApplyCatalogChrome();
    const panel = document.getElementById('match-setup-panel');
    if (panel && !panel.hidden) {
        uiRefreshChallengeSelect();
        uiRenderMatchSeatList();
    }
}

function uiApplyCatalogChrome() {
    uiApplyLocaleChrome();
    uiApplyCatalogPlayMode();
    const panel = document.getElementById('match-setup-panel');
    const screen = document.getElementById('startup-screen');
    const title = document.getElementById('match-setup-title');
    const lab = uiIsLabCatalog();
    if (panel) panel.classList.toggle('is-lab-catalog', lab);
    if (screen) screen.classList.toggle('is-lab-catalog', lab);
    if (title) title.textContent = lab ? uiT('catalog.labTitle') : uiT('catalog.title');
    uiApplyCatalogVersion();
}

function uiRefreshChallengeSelect() {
    const select = document.getElementById('match-challenge-select');
    if (!select || typeof AirArenaChallenges === 'undefined') return;
    const playMode = uiSanitizePlayMode(uiMatchSetupState.playMode);
    const items = (typeof AirArenaChallenges.listForPlayMode === 'function')
        ? AirArenaChallenges.listForPlayMode(playMode)
        : AirArenaChallenges.list();
    const cur = uiMatchSetupState.challengeId || 'skirmish';
    select.innerHTML = '';
    items.forEach((ch) => {
        const opt = document.createElement('option');
        opt.value = ch.id;
        opt.textContent = uiT('challenge.' + ch.id + '.name') || ch.name;
        select.appendChild(opt);
    });
    if (playMode === 'lab') {
        uiMatchSetupState.challengeId = 'lab';
        if (items.some((c) => c.id === 'lab')) select.value = 'lab';
    } else if (items.length) {
        select.value = items.some((c) => c.id === cur) ? cur : items[0].id;
        uiMatchSetupState.challengeId = select.value;
    }
    const hint = document.getElementById('match-challenge-hint');
    const hintId = (playMode === 'pve' || playMode === 'coop')
        ? (select.value || uiMatchSetupState.challengeId)
        : uiMatchSetupState.challengeId;
    const ch = AirArenaChallenges.get(hintId);
    if (hint && ch) {
        hint.textContent = uiT('challenge.' + ch.id + '.hint') || ch.hint || '';
    }
    uiApplyCatalogChrome();
}

function uiSyncFactionButtons() {
    const fac = uiMatchSetupState.playerFaction === 'blue' ? 'blue' : 'red';
    document.querySelectorAll('.match-faction-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-faction') === fac);
    });
}

function uiApplyPlayerFaction(faction) {
    const fac = faction === 'blue' ? 'blue' : 'red';
    uiMatchSetupState.playerFaction = fac;
    const lead = fac === 'blue' ? 'blue-1' : 'red-1';
    const other = fac === 'blue' ? 'red-1' : 'blue-1';
    const seats = uiMatchSetupState.seats;
    if (uiIsLabCatalog() && seats[lead] && seats[other]) {
        if (seats[lead].control !== 'human' && seats[other].control === 'human') {
            const tmp = { control: seats[lead].control, aiModel: seats[lead].aiModel };
            seats[lead].control = 'human';
            seats[lead].aiModel = null;
            seats[other].control = tmp.control === 'human' ? 'ai' : tmp.control;
            seats[other].aiModel = tmp.aiModel || 'test_01';
        }
    }
    uiSyncFactionButtons();
    uiAssignCatalogPilotsIfNeeded();
    uiRenderMatchSeatList();
}

function uiAssignCatalogPilotsIfNeeded() {
    if (uiIsLabCatalog()) return;
    if (typeof AirArenaPilotRoster === 'undefined' || !AirArenaPilotRoster.assignCatalogPilots) return;
    const ids = uiMatchSeatDefs(uiMatchSetupState.mode).map((d) => d.id);
    AirArenaPilotRoster.assignCatalogPilots(uiMatchSetupState.seats, ids);
}

function uiRandomizePilots() {
    const roster = (typeof AirArenaPilotRoster !== 'undefined') ? AirArenaPilotRoster : null;
    if (!roster) return;
    const used = [];
    uiMatchSeatDefs(uiMatchSetupState.mode).forEach((def) => {
        const p = roster.pickRandom(used, `${Date.now()}:${def.id}:${Math.random()}`);
        if (!uiMatchSetupState.seats[def.id]) uiMatchSetupState.seats[def.id] = {};
        uiMatchSetupState.seats[def.id].pilotId = p.id;
        used.push(p.id);
    });
    uiRenderMatchSeatList();
}

function uiAllowedCatalogMapIds(gameRule) {
    return gameRule === 'base-flags'
        ? ['nyc_theater']
        : ['citymap', 'nyc_theater', 'open-sky'];
}

function uiRefreshMapSelect() {
    const select = document.getElementById('match-map-select');
    if (!select || !window.MapCatalog) return;
    const paint = () => {
        const ruleBtn = document.querySelector('.match-rule-btn.is-active');
        const gameRule = ruleBtn
            ? (ruleBtn.getAttribute('data-game-rule') === 'base-flags' ? 'base-flags' : 'standard')
            : (uiMatchSetupState.gameRule === 'base-flags' ? 'base-flags' : 'standard');
        const allowedBuiltins = uiAllowedCatalogMapIds(gameRule);
        const selected = uiMatchSetupState.mapId || window.MapCatalog.getSelectedId();
        const allItems = window.MapCatalog.list();
        const items = allItems.filter((item) => {
            if (gameRule === 'base-flags') return item.id === 'nyc_theater';
            return allowedBuiltins.includes(item.id) || item.kind === 'custom';
        });
        // Preserve canonical order: citymap -> nyc_theater -> open-sky -> custom
        items.sort((a, b) => {
            const ia = allowedBuiltins.indexOf(a.id);
            const ib = allowedBuiltins.indexOf(b.id);
            if (ia >= 0 && ib >= 0) return ia - ib;
            if (ia >= 0) return -1;
            if (ib >= 0) return 1;
            return 0;
        });
        select.innerHTML = '';
        items.forEach((item) => {
            const opt = document.createElement('option');
            opt.value = item.id;
            if (item.kind === 'custom') opt.textContent = `${item.name} (自訂)`;
            else opt.textContent = item.name;
            select.appendChild(opt);
        });
        const exists = items.some((i) => i.id === selected);
        const fallbackId = gameRule === 'base-flags'
            ? 'nyc_theater'
            : (items.length ? items[0].id : 'citymap');
        select.value = exists ? selected : fallbackId;
        uiMatchSetupState.mapId = select.value;
        if (window.MapCatalog.setSelectedId && select.value) {
            window.MapCatalog.setSelectedId(select.value);
        }
        uiUpdateMapDeleteButton();
    };
    paint();
    if (typeof window.MapCatalog.init === 'function') {
        window.MapCatalog.init().then(paint).catch(() => paint());
    }
}

function uiUpdateMapDeleteButton() {
    const btn = document.getElementById('btn-map-delete');
    const select = document.getElementById('match-map-select');
    if (!btn || !select || !window.MapCatalog) return;
    const item = window.MapCatalog.list().find((m) => m.id === select.value);
    btn.disabled = !(item && item.removable);
}

function uiCloneSeatMap(seats) {
    const out = {};
    Object.keys(seats || {}).forEach((id) => {
        const s = seats[id] || {};
        out[id] = Object.assign({}, s, {
            pylons: Array.isArray(s.pylons) ? s.pylons.slice() : ['fox1', 'fox2', 'fox2', 'fox1']
        });
    });
    return out;
}

function uiReadMatchSetupFromDom() {
    const modeBtn = document.querySelector('.match-mode-btn.is-active');
    let mode = uiSanitizeMatchMode(modeBtn ? modeBtn.getAttribute('data-mode') : uiMatchSetupState.mode);
    const ruleBtn = document.querySelector('.match-rule-btn.is-active');
    const gameRule = ruleBtn
        ? (ruleBtn.getAttribute('data-game-rule') === 'base-flags' ? 'base-flags' : 'standard')
        : (uiMatchSetupState.gameRule === 'base-flags' ? 'base-flags' : 'standard');
    const mapSelect = document.getElementById('match-map-select');
    const rawMapId = (mapSelect && mapSelect.value) || uiMatchSetupState.mapId || 'citymap';
    const mapId = gameRule === 'base-flags' ? 'nyc_theater' : rawMapId;
    const altEl = document.getElementById('match-spawn-alt');
    const sepEl = document.getElementById('match-spawn-sep');
    const spawnAltitude = altEl ? uiSanitizeSpawnAltitude(altEl.value) : 60;
    const spawnSeparation = sepEl ? uiSanitizeSpawnSeparation(sepEl.value) : 200;
    const playBtn = document.querySelector('.catalog-play-mode-btn.is-active');
    const playMode = uiSanitizePlayMode((playBtn && playBtn.getAttribute('data-play-mode')) || uiMatchSetupState.playMode);
    const challengeEl = document.getElementById('match-challenge-select');
    let challengeId = (challengeEl && challengeEl.value) || uiMatchSetupState.challengeId || 'skirmish';
    const coopLayoutBtn = document.querySelector('.match-coop-layout-btn.is-active');
    const coopLayout = (coopLayoutBtn && coopLayoutBtn.getAttribute('data-coop-layout') === 'duo') ? 'duo' : 'wing';
    if (playMode === 'coop') {
        mode = '2v2';
        challengeId = (challengeEl && challengeEl.value) || uiMatchSetupState.challengeId || 'coop-2v2';
    }
    if (playMode === 'lab') challengeId = 'lab';
    else if (playMode === 'pvp') challengeId = 'skirmish';
    else if (challengeId === 'lab') challengeId = uiMatchSetupState.lastPveChallengeId || 'skirmish';
    const facBtn = document.querySelector('.match-faction-btn.is-active');
    const playerFaction = (facBtn && facBtn.getAttribute('data-faction') === 'blue') ? 'blue' : 'red';
    const seats = {
        'red-1': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'nori' },
        'red-2': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'hawk' },
        'red-3': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'viper' },
        'red-4': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'nova' },
        'blue-1': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'fox' },
        'blue-2': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'kite' },
        'blue-3': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'echo' },
        'blue-4': { control: 'human', aiModel: null, loadout: 'standard', pylons: ['fox1', 'fox2', 'fox2', 'fox1'], pilotId: 'apex' }
    };
    const labCatalog = playMode === 'lab' || (typeof AirArenaChallenges !== 'undefined'
        && AirArenaChallenges.isLab && AirArenaChallenges.isLab(challengeId));
    const visibleDefs = uiCatalogVisibleSeatDefs(mode, playMode, labCatalog);
    const visibleIds = {};
    visibleDefs.forEach((d) => { visibleIds[d.id] = true; });
    uiMatchSeatDefs(mode).forEach((def) => {
        const prev = uiMatchSetupState.seats[def.id] || {};
        if (!visibleIds[def.id]) {
            seats[def.id] = Object.assign({}, seats[def.id], prev);
            return;
        }
        const controlEl = document.getElementById(`match-control-${def.id}`);
        const loadoutEl = document.getElementById(`match-loadout-${def.id}`);
        const rawCtrl = controlEl ? controlEl.value : (prev.control === 'ai' ? (prev.aiModel || 'Asuke_03') : 'human');
        const parsed = (window.AirArenaAIRegistry && window.AirArenaAIRegistry.normalizeControlValue)
            ? window.AirArenaAIRegistry.normalizeControlValue(rawCtrl)
            : {
                control: (rawCtrl && rawCtrl !== 'human') ? 'ai' : 'human',
                aiModel: (rawCtrl && rawCtrl !== 'human') ? 'Asuke_03' : null
            };
        seats[def.id] = (function () {
            let pyl = [1, 2, 3, 4].map((n) => {
                const el = document.getElementById(`match-pylon-${def.id}-${n}`);
                const raw = el ? el.value : (prev.pylons && prev.pylons[n - 1]) || 'fox2';
                if (raw === 'fox1' || raw === 'fox2' || raw === 'bomb' || raw === 'rocket' || raw === 'empty') {
                    return raw;
                }
                return 'fox2';
            });
            const loadoutFromDom = (loadoutEl && loadoutEl.value) || prev.loadout || 'standard';
            return {
                control: parsed.control,
                aiModel: parsed.aiModel,
                loadout: uiLoadoutPresetForPylons(pyl, loadoutFromDom),
                pilotId: (function () {
                    const pel = document.getElementById(`match-pilot-${def.id}`);
                    return (pel && pel.value) || prev.pilotId || 'random';
                }()),
                pylons: pyl
            };
        }());
    });
    uiMatchSetupState.coopLayout = coopLayout;
    if (typeof AirArenaChallenges === 'undefined' || !AirArenaChallenges.isLab || !AirArenaChallenges.isLab(challengeId)) {
        if (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.assignCatalogPilots) {
            AirArenaPilotRoster.assignCatalogPilots(seats, uiMatchSeatDefs(mode).map((d) => d.id));
        }
    }
    // Keep uiMatchSetupState.seats clean (user choices only, defaulting to Human) so
    // PvE opponent AI mirroring does not overwrite hidden seats if the user switches faction/tab.
    uiMatchSetupState = {
        mode,
        mapId,
        spawnAltitude,
        spawnSeparation,
        playerFaction,
        playMode,
        coopLayout,
        coop: playMode === 'coop',
        challengeId,
        gameRule,
        lastPveChallengeId: playMode === 'pve' && challengeId !== 'lab'
            ? challengeId
            : (uiMatchSetupState.lastPveChallengeId || 'skirmish'),
        lastCoopChallengeId: playMode === 'coop'
            ? challengeId
            : (uiMatchSetupState.lastCoopChallengeId || 'coop-2v2'),
        seats
    };
    const draftSeats = uiCloneSeatMap(seats);
    uiFinalizeCatalogSeatControls(draftSeats, mode, playMode, playerFaction, labCatalog);
    uiSyncSpawnSelects(spawnAltitude, spawnSeparation);
    return Object.assign({}, uiMatchSetupState, { seats: draftSeats });
}

function seatPylonsHaveRocket(pylons) {
    return Array.isArray(pylons) && pylons.some((w) => w === 'rocket');
}

function seatPylonsHaveBomb(pylons) {
    return Array.isArray(pylons) && pylons.some((w) => w === 'bomb');
}

function uiLoadoutPresetForPylons(pylons, fallback) {
    const base = (typeof fallback === 'string' && fallback) ? fallback : 'standard';
    if (!Array.isArray(pylons) || pylons.length < 4) return base;
    const rocket = seatPylonsHaveRocket(pylons);
    const bomb = seatPylonsHaveBomb(pylons);
    if (rocket && bomb) return 'strike';
    if (rocket) return 'fox2-rocket';
    if (bomb) return 'strike';
    if (pylons.every((w) => w === 'empty')) return 'gun-priority';
    if (pylons.every((w) => w === 'fox1')) return 'fox1-priority';
    if (pylons.every((w) => w === 'fox2')) return 'fox2-priority';
    if (base === 'fox2-rocket' || base === 'strike'
        || base === 'gun-priority' || base === 'fox1-priority' || base === 'fox2-priority') {
        return 'standard';
    }
    return base;
}

function uiSyncLoadoutFromPylons(seatId, pylons) {
    const loadoutEl = document.getElementById(`match-loadout-${seatId}`);
    if (!loadoutEl) return;
    const presetLoadouts = ['gun-priority', 'fox1-priority', 'fox2-priority'];
    const fallback = presetLoadouts.includes(loadoutEl.value) ? 'standard' : loadoutEl.value;
    loadoutEl.value = uiLoadoutPresetForPylons(pylons, fallback);
}

function uiApplyPylonValuesToDom(seatId, pylons) {
    [1, 2, 3, 4].forEach((n) => {
        const el = document.getElementById(`match-pylon-${seatId}-${n}`);
        if (el && pylons[n - 1]) el.value = pylons[n - 1];
    });
}

function uiRenderMatchSeatList() {
    const list = document.getElementById('match-seat-list');
    if (!list) return;
    const mode = uiMatchSetupState.mode;
    const lab = uiIsLabCatalog();
    const playMode = uiSanitizePlayMode(uiMatchSetupState.playMode);
    const defs = uiCatalogVisibleSeatDefs(mode, playMode, lab);
    const showControlSelect = true;
    let lastElementKey = '';
    list.innerHTML = defs.map((def) => {
        const seat = uiMatchSetupState.seats[def.id] || {
            control: 'human',
            aiModel: null,
            loadout: 'standard',
            pylons: ['fox1', 'fox2', 'fox2', 'fox1'],
            pilotId: 'random'
        };
        const pylons = (typeof sanitizePylonLoadout === 'function')
            ? sanitizePylonLoadout(seat.pylons)
            : (seat.pylons || ['fox1', 'fox2', 'fox2', 'fox1']);
        const disabled = def.live ? '' : ' is-disabled';
        const note = def.live ? '' : ` title="${uiT('seat.inactive')}"`;
        const controlValue = (window.AirArenaAIRegistry && window.AirArenaAIRegistry.controlSelectValue)
            ? window.AirArenaAIRegistry.controlSelectValue(seat)
            : (seat.control === 'ai' ? (seat.aiModel || 'Asuke_03') : 'human');
        const humanLabel = uiT('seat.human');
        const aiLabel = uiT('seat.ai');
        const isAiSelected = controlValue !== 'human';
        const controlSelect = showControlSelect
            ? (lab
                ? `<select id="match-control-${def.id}" class="match-control-select" aria-label="${def.label} control"${def.live ? '' : ' disabled'}>
                        <option value="human"${controlValue === 'human' ? ' selected' : ''}>${humanLabel}</option>
                        <option value="Rei_03"${controlValue === 'Rei_03' ? ' selected' : ''}>Rei_03</option>
                        <option value="Rei_04"${controlValue === 'Rei_04' ? ' selected' : ''}>Rei_04</option>
                        <option value="Asuke_01"${controlValue === 'Asuke_01' ? ' selected' : ''}>Asuke_01</option>
                        <option value="Asuke_02"${controlValue === 'Asuke_02' ? ' selected' : ''}>Asuke_02</option>
                        <option value="Asuke_03"${controlValue === 'Asuke_03' ? ' selected' : ''}>Asuke_03</option>
                    </select>`
                : `<select id="match-control-${def.id}" class="match-control-select" aria-label="${def.label} control"${def.live ? '' : ' disabled'}>
                        <option value="human"${!isAiSelected ? ' selected' : ''}>${humanLabel}</option>
                        <option value="Asuke_03"${isAiSelected ? ' selected' : ''}>${aiLabel}</option>
                    </select>`)
            : '';
        const pilotSelect = '';
        let elementHdr = '';
        if (mode === '4v4') {
            const elKey = `${def.faction}-el-${def.elementId}`;
            if (elKey !== lastElementKey) {
                lastElementKey = elKey;
                const facTag = lab ? (def.faction === 'blue' ? 'BLUE · ' : 'RED · ') : '';
                const elLabel = def.elementId === 2 ? uiT('seat.element2') : uiT('seat.element1');
                elementHdr = `<div class="match-seat-element-hdr">${facTag}${elLabel}</div>`;
            }
        }
        const pylonSelects = [0, 1, 2, 3].map((i) => {
            const raw = pylons[i];
            const w = (raw === 'fox1' || raw === 'fox2' || raw === 'bomb' || raw === 'rocket' || raw === 'empty')
                ? raw
                : 'fox2';
            return `<select id="match-pylon-${def.id}-${i + 1}" class="match-pylon-select" aria-label="${def.label} pylon ${i + 1}"${def.live ? '' : ' disabled'}>
                <option value="empty"${w === 'empty' ? ' selected' : ''}>P${i + 1} ${uiT('seat.pylonEmpty')}</option>
                <option value="fox2"${w === 'fox2' ? ' selected' : ''}>P${i + 1} FOX-2</option>
                <option value="fox1"${w === 'fox1' ? ' selected' : ''}>P${i + 1} FOX-1</option>
                <option value="rocket"${w === 'rocket' ? ' selected' : ''}>P${i + 1} ${uiT('seat.pylonRocket')}</option>
                <option value="bomb"${w === 'bomb' ? ' selected' : ''}>P${i + 1} ${uiT('seat.pylonBomb')}</option>
            </select>`;
        }).join('');
        return `${elementHdr}
            <div class="match-seat-row${disabled}${lab ? ' is-lab' : ''}" data-seat="${def.id}"${note}>
                <div class="match-seat-name ${def.faction}">${def.label}</div>
                ${pilotSelect}
                ${controlSelect}
                <select id="match-loadout-${def.id}" aria-label="${def.label} loadout"${def.live ? '' : ' disabled'}>
                    <option value="standard"${seat.loadout === 'standard' ? ' selected' : ''}>${uiT('seat.loadoutStandard')}</option>
                    <option value="fox2-rocket"${seat.loadout === 'fox2-rocket' ? ' selected' : ''}>${uiT('seat.loadoutFox2Rocket')}</option>
                    <option value="strike"${seat.loadout === 'strike' ? ' selected' : ''}>${uiT('seat.loadoutStrike')}</option>
                    <option value="gun-priority"${seat.loadout === 'gun-priority' ? ' selected' : ''}>${uiT('seat.loadoutGun')}</option>
                    <option value="fox2-priority"${seat.loadout === 'fox2-priority' ? ' selected' : ''}>${uiT('seat.loadoutFox2')}</option>
                    <option value="fox1-priority"${seat.loadout === 'fox1-priority' ? ' selected' : ''}>${uiT('seat.loadoutFox1')}</option>
                </select>
                <div class="match-pylon-row">${pylonSelects}</div>
            </div>
        `;
    }).join('');
    const hint = document.getElementById('match-mode-hint');
    if (hint) {
        hint.classList.remove('is-hidden');
        const mKey = uiSanitizeMatchMode(mode);
        if (lab) {
            hint.textContent = uiT(`catalog.hintLab${mKey}`);
        } else if (playMode === 'pvp') {
            hint.textContent = uiT(`catalog.hintPvp${mKey}`);
        } else if (playMode === 'pve') {
            hint.textContent = uiT(`catalog.hintPve${mKey}`);
        } else if (playMode === 'coop') {
            hint.textContent = uiT('catalog.hintCoop2v2');
        } else {
            hint.textContent = uiT(`catalog.hint${mKey}`);
        }
    }
}

function uiBindMatchSetupOnce() {
    if (uiMatchSetupBound) return;
    const panel = document.getElementById('match-setup-panel');
    if (!panel) return;
    uiMatchSetupBound = true;

    panel.addEventListener('click', (e) => {
        const playBtn = e.target.closest('.catalog-play-mode-btn');
        if (playBtn) {
            const pm = playBtn.getAttribute('data-play-mode');
            if (pm === 'coop' && !uiCoopCatalogExposed()) return;
            uiReadMatchSetupFromDom();
            uiSetCatalogPlayMode(pm);
            return;
        }
        const modeBtn = e.target.closest('.match-mode-btn');
        if (modeBtn) {
            uiReadMatchSetupFromDom();
            uiMatchSetupState.mode = uiSanitizeMatchMode(modeBtn.getAttribute('data-mode'));
            document.querySelectorAll('.match-mode-btn').forEach((btn) => {
                btn.classList.toggle('is-active', btn === modeBtn);
            });
            uiRenderMatchSeatList();
            return;
        }
        const facBtn = e.target.closest('.match-faction-btn');
        if (facBtn) {
            uiReadMatchSetupFromDom();
            uiApplyPlayerFaction(facBtn.getAttribute('data-faction'));
            return;
        }
        const coopLayoutBtn = e.target.closest('.match-coop-layout-btn');
        if (coopLayoutBtn) {
            uiReadMatchSetupFromDom();
            uiMatchSetupState.coopLayout = coopLayoutBtn.getAttribute('data-coop-layout') === 'duo' ? 'duo' : 'wing';
            uiSyncCoopLayoutButtons();
            uiRenderMatchSeatList();
            return;
        }
    });

    panel.addEventListener('change', (e) => {
        if (e.target && e.target.id === 'match-challenge-select') {
            const id = e.target.value;
            uiMatchSetupState.challengeId = id;
            if (typeof AirArenaChallenges !== 'undefined') {
                const ch = AirArenaChallenges.get(id);
                const hint = document.getElementById('match-challenge-hint');
                if (hint && ch) hint.textContent = uiT('challenge.' + ch.id + '.hint') || ch.hint || '';
                if (ch && ch.mode) {
                    uiMatchSetupState.mode = ch.mode;
                    document.querySelectorAll('.match-mode-btn').forEach((btn) => {
                        btn.classList.toggle('is-active', btn.getAttribute('data-mode') === ch.mode);
                    });
                }
                if (ch && ch.mapId && window.MapCatalog) {
                    if (uiMatchSetupState.gameRule !== 'base-flags') {
                        uiMatchSetupState.mapId = ch.mapId;
                        window.MapCatalog.setSelectedId(ch.mapId);
                    }
                    uiRefreshMapSelect();
                }
                uiApplyCatalogChrome();
                uiRenderMatchSeatList();
            }
            return;
        }
        if (e.target && e.target.id === 'match-map-select') {
            const id = e.target.value;
            if (window.MapCatalog) window.MapCatalog.setSelectedId(id);
            uiMatchSetupState.mapId = id;
            uiUpdateMapDeleteButton();
            return;
        }
        if (e.target && (e.target.id === 'match-spawn-alt' || e.target.id === 'match-spawn-sep')) {
            uiReadMatchSetupFromDom();
            return;
        }
        if (!e.target.closest('#match-seat-list')) return;
        if (e.target && String(e.target.id || '').indexOf('match-loadout-') === 0) {
            const seatId = String(e.target.id).replace('match-loadout-', '');
            const preset = e.target.value;
            const applyPylons = (types) => {
                [1, 2, 3, 4].forEach((n) => {
                    const el = document.getElementById(`match-pylon-${seatId}-${n}`);
                    if (el) el.value = types[n - 1] || 'fox2';
                });
            };
            if (typeof pylonsForLoadout === 'function') {
                applyPylons(pylonsForLoadout(preset));
            } else if (preset === 'standard') {
                applyPylons(['fox1', 'fox2', 'fox2', 'fox1']);
            } else if (preset === 'fox2-rocket') {
                applyPylons(['rocket', 'fox2', 'fox2', 'rocket']);
            } else if (preset === 'strike') {
                applyPylons(['bomb', 'fox2', 'fox2', 'rocket']);
            } else if (preset === 'gun-priority') {
                applyPylons(['empty', 'empty', 'empty', 'empty']);
            } else if (preset === 'fox1-priority') {
                applyPylons(['fox1', 'fox1', 'fox1', 'fox1']);
            } else if (preset === 'fox2-priority') {
                applyPylons(['fox2', 'fox2', 'fox2', 'fox2']);
            }
        } else if (e.target && String(e.target.id || '').indexOf('match-pylon-') === 0) {
            // Customizing a single pylon leaves strict preset overrides so user picks persist on ENGAGE.
            const m = String(e.target.id).match(/^match-pylon-(.+)-([1-4])$/);
            if (m) {
                const seatId = m[1];
                const loadoutEl = document.getElementById(`match-loadout-${seatId}`);
                if (loadoutEl && (loadoutEl.value === 'gun-priority' || loadoutEl.value === 'fox1-priority' || loadoutEl.value === 'fox2-priority')) {
                    loadoutEl.value = 'standard';
                }
                const pyl = [1, 2, 3, 4].map((n) => {
                    const el = document.getElementById(`match-pylon-${seatId}-${n}`);
                    return el ? el.value : 'fox2';
                });
                uiSyncLoadoutFromPylons(seatId, pyl);
            }
        }
        uiReadMatchSetupFromDom();
    });

    const importBtn = document.getElementById('btn-map-import');
    const fileInput = document.getElementById('match-map-file');
    const deleteBtn = document.getElementById('btn-map-delete');
    if (importBtn && fileInput) {
        importBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file || !window.MapCatalog) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const json = JSON.parse(String(reader.result));
                    const doc = window.MapLoader ? window.MapLoader.normalizeDoc(json) : json;
                    const entry = window.MapCatalog.addMap(doc);
                    uiRefreshMapSelect();
                    const select = document.getElementById('match-map-select');
                    if (select) select.value = entry.id;
                    uiMatchSetupState.mapId = entry.id;
                    uiUpdateMapDeleteButton();
                    if (typeof showSMSAlert === 'function') {
                        showSMSAlert(`地圖已加入: ${entry.name}`, '#00ff88');
                    }
                } catch (err) {
                    console.warn('[MapCatalog] 匯入失敗', err);
                    if (typeof showSMSAlert === 'function') {
                        showSMSAlert('地圖匯入失敗', '#ff3355');
                    }
                }
            };
            reader.readAsText(file);
            fileInput.value = '';
        });
    }
    if (deleteBtn) {
        deleteBtn.addEventListener('click', () => {
            const select = document.getElementById('match-map-select');
            if (!select || !window.MapCatalog) return;
            const id = select.value;
            const item = window.MapCatalog.list().find((m) => m.id === id);
            if (!item || !item.removable) return;
            if (!window.confirm(`刪除自訂地圖「${item.name}」？`)) return;
            window.MapCatalog.removeMap(id);
            uiRefreshMapSelect();
        });
    }

    const randomBtn = document.getElementById('btn-pilot-random');
    if (randomBtn) {
        randomBtn.addEventListener('click', () => {
            uiReadMatchSetupFromDom();
            uiRandomizePilots();
        });
    }

    const engage = document.getElementById('btn-match-engage');
    if (engage) {
        engage.addEventListener('click', () => {
            uiConfirmMatchSetup();
        });
    }

    uiBindNetplayControlsOnce();
}

function uiSetNetStatus(text, kind) {
    const el = document.getElementById('match-net-status');
    if (!el) return;
    const t = text != null ? String(text) : '';
    el.hidden = !t;
    el.textContent = t;
    el.classList.toggle('is-error', kind === 'error');
    el.classList.toggle('is-ok', kind === 'ok');
}

function uiRefreshNetReconnectBtn() {
    const btn = document.getElementById('btn-match-reconnect');
    if (!btn || !window.AirArenaNetplay) return;
    const tok = AirArenaNetplay.getReconnectToken && AirArenaNetplay.getReconnectToken();
    btn.hidden = !tok;
}

function uiPrepareNetplayDraft(draft) {
    const net = window.AirArenaNetplay;
    if (!net || !net.isActive || !net.isActive()) return draft;
    const cfg = (net.getMatchConfig && net.getMatchConfig()) || draft;
    const coop = !!(draft.coop || (cfg && cfg.coop));
    const out = Object.assign({}, draft, {
        mode: coop ? '2v2' : '1v1',
        seats: Object.assign({}, draft.seats, cfg.seats || {})
    });
    if (coop) {
        out.coop = true;
        out.coopLayout = draft.coopLayout || (cfg && cfg.coopLayout) || 'wing';
        uiFinalizeCatalogSeatControls(out.seats, '2v2', 'coop', out.playerFaction, false);
    } else {
        out.seats['red-1'] = Object.assign({}, out.seats['red-1'], { control: 'human', aiModel: null });
        out.seats['blue-1'] = Object.assign({}, out.seats['blue-1'], { control: 'human', aiModel: null });
    }
    if (cfg.mapId) out.mapId = cfg.mapId;
    if (cfg.spawnAltitude != null) out.spawnAltitude = cfg.spawnAltitude;
    if (cfg.spawnSeparation != null) out.spawnSeparation = cfg.spawnSeparation;
    return out;
}

function uiBindNetplayControlsOnce() {
    if (uiBindNetplayControlsOnce._bound) return;
    uiBindNetplayControlsOnce._bound = true;

    const persistNet = () => {
        try {
            if (!window.AirArenaNetplay) return;
            if (AirArenaNetplay.getRoom()) {
                sessionStorage.setItem('aa-net-room', AirArenaNetplay.getRoom());
                sessionStorage.setItem('aa-net-reconnect', AirArenaNetplay.getReconnectToken() || '');
                sessionStorage.setItem('aa-net-seat', AirArenaNetplay.getLocalSeatId() || 'red');
                sessionStorage.setItem('aa-net-role', AirArenaNetplay.getRole() || '');
            }
            sessionStorage.setItem('aa-net-cloud', uiNetplayPreferCloud() ? '1' : '0');
        } catch (_) { /* ignore */ }
    };

    function uiNetplayPreferCloud() {
        const sel = document.getElementById('match-net-mode');
        if (sel) return sel.value === 'cloud';
        return !!(window.AirArenaNetplayPreferCloud);
    }

    function uiApplyNetplayModeUi() {
        const cloud = uiNetplayPreferCloud();
        if (window.AirArenaNetplay && AirArenaNetplay.setPreferCloud) {
            AirArenaNetplay.setPreferCloud(cloud);
        } else {
            window.AirArenaNetplayPreferCloud = cloud;
        }
        const cfgBtn = document.getElementById('btn-match-cloud-cfg');
        if (cfgBtn) cfgBtn.disabled = !cloud;
        const queueBtn = document.getElementById('btn-match-queue');
        if (queueBtn) queueBtn.disabled = uiIsCoopCatalog();
        if (cloud && window.AirArenaNetplay && AirArenaNetplay.isCloudConfigured
            && !AirArenaNetplay.isCloudConfigured()) {
            uiSetNetStatus('雲端模式：尚未設定 Supabase URL／anon key（按「雲端設定」）', 'error');
        }
    }

    const showInviteUi = (room, inviteUrl) => {
        const codeInput = document.getElementById('match-join-code');
        const copyBtn = document.getElementById('btn-match-copy-invite');
        if (codeInput && room) codeInput.value = String(room).toUpperCase();
        if (copyBtn) {
            copyBtn.hidden = !inviteUrl;
            copyBtn.dataset.inviteUrl = inviteUrl || '';
        }
    };

    window.addEventListener('AirArenaNetplayStatus', (e) => {
        const d = e.detail || {};
        const kind = d.error ? 'error' : (d.peerConnected || d.matched ? 'ok' : null);
        let text = d.status || '';
        if (d.room && window.AirArenaNetplay && AirArenaNetplay.isHost && AirArenaNetplay.isHost() && !d.error) {
            text = `房間碼 ${d.room}${d.peerConnected ? ' · 對手已入房' : ' · 等待加入'} — ${d.status || ''}`.trim();
            const invite = AirArenaNetplay.inviteJoinUrl ? AirArenaNetplay.inviteJoinUrl(d.room) : '';
            showInviteUi(d.room, invite);
        }
        uiSetNetStatus(text, kind);
        uiRefreshNetReconnectBtn();
        if (typeof uiPaintNetplayPlanLine === 'function') uiPaintNetplayPlanLine(d.status);
    });

    window.addEventListener('AirArenaNetplayMatchConfig', () => {
        uiSetNetStatus('已收到開局設定，按 ENGAGE 開始', 'ok');
        const engage = document.getElementById('btn-match-engage');
        if (engage) engage.disabled = false;
    });

    function uiPageCanUseLanRoom() {
        const host = String((window.location && window.location.hostname) || '').toLowerCase();
        if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
        if (/^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
        if (host.endsWith('.local')) return true;
        return false;
    }

    const modeSel = document.getElementById('match-net-mode');
    if (modeSel) {
        try {
            const stored = sessionStorage.getItem('aa-net-cloud');
            const urlCloud = new URLSearchParams(window.location.search || '').get('cloud') === '1';
            const configured = !!(window.AirArenaNetplay && AirArenaNetplay.isCloudConfigured
                && AirArenaNetplay.isCloudConfigured());
            const lanOk = uiPageCanUseLanRoom();
            const lanOpt = modeSel.querySelector('option[value="lan"]');
            if (lanOpt) lanOpt.disabled = !lanOk;
            if (!lanOk || urlCloud || stored === '1' || (stored !== '0' && configured)) {
                modeSel.value = 'cloud';
            }
        } catch (_) { /* ignore */ }
        modeSel.addEventListener('change', () => uiApplyNetplayModeUi());
        uiApplyNetplayModeUi();
    }

    const cfgBtn = document.getElementById('btn-match-cloud-cfg');
    if (cfgBtn) {
        cfgBtn.addEventListener('click', () => {
            const cur = (typeof AirArenaSupabaseConfig !== 'undefined' && AirArenaSupabaseConfig.resolve)
                ? AirArenaSupabaseConfig.resolve()
                : null;
            const url = window.prompt('Supabase Project URL', (cur && cur.url) || '');
            if (url == null) return;
            const key = window.prompt('Supabase anon key', (cur && cur.anonKey) || '');
            if (key == null) return;
            if (typeof AirArenaSupabaseConfig !== 'undefined' && AirArenaSupabaseConfig.saveLocal) {
                AirArenaSupabaseConfig.saveLocal(String(url).trim(), String(key).trim());
            }
            window.AIRARENA_SUPABASE = { url: String(url).trim(), anonKey: String(key).trim() };
            uiSetNetStatus('雲端設定已儲存（本機）', 'ok');
            uiApplyNetplayModeUi();
        });
    }

    const cloudOpts = () => ({ preferCloud: uiNetplayPreferCloud(), transport: uiNetplayPreferCloud() ? 'supabase' : 'websocket' });

    const hostBtn = document.getElementById('btn-match-host');
    if (hostBtn) {
        hostBtn.addEventListener('click', () => {
            if (!window.AirArenaNetplay) return;
            if (uiNetplayPreferCloud() && AirArenaNetplay.isCloudConfigured && !AirArenaNetplay.isCloudConfigured()) {
                uiSetNetStatus('請先按「雲端設定」填入 Supabase URL／anon key', 'error');
                return;
            }
            const draft = uiReadMatchSetupFromDom();
            const netCfg = Object.assign({}, draft);
            uiSetNetStatus(uiNetplayPreferCloud() ? '正在連線雲端房間…' : '正在連線房間伺服器…');
            hostBtn.disabled = true;
            const run = AirArenaNetplay.startHostRoomAsync
                ? AirArenaNetplay.startHostRoomAsync(Object.assign({ matchConfig: netCfg }, cloudOpts()))
                : Promise.resolve({ ok: AirArenaNetplay.startHostRoom(Object.assign({ matchConfig: netCfg }, cloudOpts())) });
            run.then((res) => {
                hostBtn.disabled = false;
                if (!res || !res.ok) {
                    uiSetNetStatus(
                        (res && (res.hint || res.error)) ||
                        (uiNetplayPreferCloud()
                            ? '雲端連線失敗。檢查 Supabase Realtime／Anonymous Auth。'
                            : '連線失敗。請在電腦執行 npm start，手機用同一 Wi‑Fi 開 LAN 網址。'),
                        'error'
                    );
                    return;
                }
                const room = res.room || (AirArenaNetplay.getRoom && AirArenaNetplay.getRoom());
                const invite = res.inviteUrl || (AirArenaNetplay.inviteJoinUrl && room
                    ? AirArenaNetplay.inviteJoinUrl(room)
                    : '');
                showInviteUi(room, invite);
                uiSetNetStatus(
                    `房間 ${room} 已建立（${res.transport || (uiNetplayPreferCloud() ? 'supabase' : 'lan')}）。對手加入此碼或開啟複製連結。`,
                    'ok'
                );
                persistNet();
                uiRefreshNetReconnectBtn();
            }).catch((err) => {
                hostBtn.disabled = false;
                uiSetNetStatus(String(err && err.message || err), 'error');
            });
        });
    }

    const joinBtn = document.getElementById('btn-match-join');
    if (joinBtn) {
        joinBtn.addEventListener('click', () => {
            if (!window.AirArenaNetplay) return;
            if (uiNetplayPreferCloud() && AirArenaNetplay.isCloudConfigured && !AirArenaNetplay.isCloudConfigured()) {
                uiSetNetStatus('請先按「雲端設定」填入 Supabase URL／anon key', 'error');
                return;
            }
            const codeInput = document.getElementById('match-join-code');
            let code = codeInput ? String(codeInput.value || '').trim() : '';
            if (!code) {
                try {
                    code = window.prompt('輸入房間邀請碼', sessionStorage.getItem('aa-net-room') || '') || '';
                } catch (_) {
                    code = '';
                }
            }
            code = String(code).trim().toUpperCase();
            if (!code) {
                uiSetNetStatus('請先輸入邀請碼', 'error');
                if (codeInput) codeInput.focus();
                return;
            }
            if (codeInput) codeInput.value = code;
            uiSetNetStatus(`正在加入 ${code}…`);
            joinBtn.disabled = true;
            const run = AirArenaNetplay.joinRoomAsync
                ? AirArenaNetplay.joinRoomAsync(code, cloudOpts())
                : Promise.resolve({ ok: AirArenaNetplay.joinRoom(code, cloudOpts()) });
            run.then((res) => {
                joinBtn.disabled = false;
                if (!res || !res.ok) {
                    uiSetNetStatus(
                        (res && (res.hint || res.error)) ||
                        '加入失敗。確認房主房間仍在，且雙方使用相同連線模式（LAN 或雲端）。',
                        'error'
                    );
                    return;
                }
                uiSetNetStatus(`已加入 ${res.room || code} — 等待開局設定後 ENGAGE`, 'ok');
                persistNet();
                uiRefreshNetReconnectBtn();
            }).catch((err) => {
                joinBtn.disabled = false;
                uiSetNetStatus(String(err && err.message || err), 'error');
            });
        });
    }

    const queueBtn = document.getElementById('btn-match-queue');
    if (queueBtn) {
        queueBtn.addEventListener('click', () => {
            if (!window.AirArenaNetplay) return;
            if (uiNetplayPreferCloud() && AirArenaNetplay.isCloudConfigured && !AirArenaNetplay.isCloudConfigured()) {
                uiSetNetStatus('請先按「雲端設定」填入 Supabase URL／anon key', 'error');
                return;
            }
            uiSetNetStatus(uiNetplayPreferCloud() ? '雲端排隊中…' : '排隊配對中…');
            queueBtn.disabled = true;
            const run = AirArenaNetplay.joinQueueAsync
                ? AirArenaNetplay.joinQueueAsync(Object.assign({ mode: '1v1' }, cloudOpts()))
                : Promise.resolve({ ok: AirArenaNetplay.joinQueue(Object.assign({ mode: '1v1' }, cloudOpts())) });
            run.then((res) => {
                queueBtn.disabled = false;
                if (!res || !res.ok) {
                    uiSetNetStatus((res && (res.hint || res.error)) || '無法連線', 'error');
                    return;
                }
                uiSetNetStatus(res.room ? `配對中／已進房 ${res.room}` : '排隊中，等待對手…', 'ok');
                persistNet();
            }).catch((err) => {
                queueBtn.disabled = false;
                uiSetNetStatus(String(err && err.message || err), 'error');
            });
        });
    }

    const reconBtn = document.getElementById('btn-match-reconnect');
    if (reconBtn) {
        reconBtn.addEventListener('click', () => {
            if (!window.AirArenaNetplay) return;
            uiSetNetStatus('嘗試重連…');
            const run = AirArenaNetplay.tryReconnectAsync
                ? AirArenaNetplay.tryReconnectAsync()
                : Promise.resolve({ ok: !!AirArenaNetplay.tryReconnect() });
            run.then((res) => {
                if (!res || !res.ok) uiSetNetStatus((res && res.error) || '重連失敗', 'error');
                else uiSetNetStatus('重連成功', 'ok');
                uiRefreshNetReconnectBtn();
            });
        });
    }

    const copyBtn = document.getElementById('btn-match-copy-invite');
    if (copyBtn) {
        copyBtn.addEventListener('click', async () => {
            const url = copyBtn.dataset.inviteUrl
                || (window.AirArenaNetplay && AirArenaNetplay.getRoom && AirArenaNetplay.inviteJoinUrl
                    ? AirArenaNetplay.inviteJoinUrl(AirArenaNetplay.getRoom())
                    : '');
            if (!url) {
                uiSetNetStatus('尚無邀請連結', 'error');
                return;
            }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(url);
                } else {
                    window.prompt('複製此連結到手機開啟', url);
                }
                uiSetNetStatus('邀請連結已複製', 'ok');
            } catch (_) {
                window.prompt('複製此連結到手機開啟', url);
            }
        });
    }

    // Prefill join code from URL/session for mobile
    try {
        const params = new URLSearchParams(window.location.search || '');
        const pre = params.get('room') || params.get('hostRoom') || sessionStorage.getItem('aa-net-room');
        const codeInput = document.getElementById('match-join-code');
        if (codeInput && pre) codeInput.value = String(pre).toUpperCase();
    } catch (_) { /* ignore */ }
}

function uiShowMatchSetup() {
    if (window.AirArenaEngineAudio && typeof AirArenaEngineAudio.stop === 'function') {
        AirArenaEngineAudio.stop();
    }
    const screen = document.getElementById('startup-screen');
    const panel = document.getElementById('match-setup-panel');
    const footer = document.getElementById('startup-setup-footer');
    const scroller = document.getElementById('startup-scroll');
    if (!screen || !panel) return false;
    uiBindBootSplashOnce();
    uiBindMatchSetupOnce();
    try {
        const q = new URLSearchParams(window.location.search);
        if (q.get('lab') === '1' || q.get('lab') === 'true') {
            uiMatchSetupState.playMode = 'lab';
            uiMatchSetupState.challengeId = 'lab';
        } else if (uiCoopCatalogExposed() && (q.get('coop') === '1' || q.get('coop') === 'true')) {
            uiMatchSetupState.playMode = 'coop';
            uiMatchSetupState.mode = '2v2';
            uiMatchSetupState.challengeId = uiMatchSetupState.lastCoopChallengeId || 'coop-2v2';
        }
    } catch (e) { /* ignore */ }
    uiApplyCoopCatalogVisibility();
    if (!uiCoopCatalogExposed() && uiSanitizePlayMode(uiMatchSetupState.playMode) === 'coop') {
        uiMatchSetupState.playMode = 'pve';
    }
    if (!uiMatchSetupState.seats) {
        uiMatchSetupState = {
            mode: '1v1',
            mapId: 'citymap',
            spawnAltitude: 60,
            spawnSeparation: 200,
            playerFaction: 'red',
            playMode: uiMatchSetupState.playMode || 'pve',
            challengeId: uiMatchSetupState.challengeId || 'skirmish',
            lastPveChallengeId: uiMatchSetupState.lastPveChallengeId || 'skirmish',
            seats: {
                'red-1': { control: 'human', aiModel: null, loadout: 'standard' },
                'red-2': { control: 'human', aiModel: null, loadout: 'standard' },
                'red-3': { control: 'human', aiModel: null, loadout: 'standard' },
                'red-4': { control: 'human', aiModel: null, loadout: 'standard' },
                'blue-1': { control: 'human', aiModel: null, loadout: 'standard' },
                'blue-2': { control: 'human', aiModel: null, loadout: 'standard' },
                'blue-3': { control: 'human', aiModel: null, loadout: 'standard' },
                'blue-4': { control: 'human', aiModel: null, loadout: 'standard' }
            }
        };
    }
    document.querySelectorAll('.match-mode-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-mode') === uiMatchSetupState.mode);
    });
    uiApplyCatalogPlayMode();
    uiRefreshMapSelect();
    uiRefreshChallengeSelect();
    uiSyncCoopLayoutButtons();
    uiSyncFactionButtons();
    uiSyncSpawnSelects(uiMatchSetupState.spawnAltitude, uiMatchSetupState.spawnSeparation);
    uiRenderMatchSeatList();
    panel.hidden = false;
    if (footer) footer.hidden = false;
    screen.classList.remove('is-entering', 'is-boot');
    screen.style.display = '';
    screen.style.opacity = '1';
    screen.style.pointerEvents = 'auto';
    document.documentElement.classList.add('startup-lock');
    document.body.classList.add('startup-lock');
    if (scroller) scroller.scrollTop = 0;
    uiApplyCatalogChrome();
    // Two-frame swap so opacity fade runs after boot splash.
    requestAnimationFrame(() => {
        screen.classList.add('is-setup');
        if (scroller) scroller.scrollTop = 0;
    });
    return true;
}

function uiPlayTheaterClearanceOnEntry() {
    if (window.AirArenaTheaterClearance && typeof AirArenaTheaterClearance.play === 'function') {
        AirArenaTheaterClearance.play();
    }
}

function uiDismissStartupScreen() {
    const startup = document.getElementById('startup-screen');
    if (!startup) {
        uiPlayTheaterClearanceOnEntry();
        return;
    }
    startup.style.opacity = '0';
    document.documentElement.classList.remove('startup-lock');
    document.body.classList.remove('startup-lock');
    setTimeout(() => {
        startup.style.display = 'none';
        startup.classList.remove('is-setup', 'is-entering', 'is-boot');
        const footer = document.getElementById('startup-setup-footer');
        if (footer) footer.hidden = true;
        uiPlayTheaterClearanceOnEntry();
    }, 1200);
}

function uiConfirmMatchSetup() {
    const engage = document.getElementById('btn-match-engage');
    if (engage) engage.disabled = true;
    let draft = uiReadMatchSetupFromDom();
    draft = uiPrepareNetplayDraft(draft);
    if (window.AirArenaAudio && AirArenaAudio.unlock) AirArenaAudio.unlock(true);

    const net = window.AirArenaNetplay;
    const netActive = !!(net && net.isActive && net.isActive());
    if (netActive && net.isGuest && net.isGuest() && !net.getMatchConfig()) {
        uiSetNetStatus('尚未收到房主開局設定，請稍候', 'error');
        if (engage) engage.disabled = false;
        return;
    }
    // Prefer netplay matchConfig from host when guest.
    if (netActive && net.getMatchConfig && net.getMatchConfig()) {
        const remoteCfg = net.getMatchConfig();
        draft = uiPrepareNetplayDraft(Object.assign({}, draft, remoteCfg, {
            mapId: remoteCfg.mapId || draft.mapId,
            spawnAltitude: remoteCfg.spawnAltitude != null ? remoteCfg.spawnAltitude : draft.spawnAltitude,
            spawnSeparation: remoteCfg.spawnSeparation != null ? remoteCfg.spawnSeparation : draft.spawnSeparation,
            seats: remoteCfg.seats || draft.seats
        }));
    }

    if (window.MapCatalog) window.MapCatalog.setSelectedId(draft.mapId);

    const finishEngage = () => {
        if (netActive && net.isHost && net.isHost() && window.AirArenaNetplayProtocol) {
            const seed = net.getMatchSeed && net.getMatchSeed();
            if (AirArenaNetplayProtocol.applyMatchSeed) {
                AirArenaNetplayProtocol.applyMatchSeed(seed != null ? seed : AirArenaNetplayProtocol.makeMatchSeed());
            }
            // Refresh host matchConfig from local draft before engage.
            if (typeof net.sendMatchConfig === 'function') {
                // beginEngaged stores + sends
            }
        }

        const cfg = GameContext.stateMachine.applyMatchConfig(draft);
        uiRefreshTeamModeButtons();
        uiRefreshAIDebugPanel();
        if (typeof window.uiUpdateBaseFlagsHud === 'function') window.uiUpdateBaseFlagsHud();

        let activeId = cfg.playerFaction === 'blue' ? 'blue' : 'red';
        if (netActive && net.getLocalSeatId) {
            activeId = net.getLocalSeatId() || activeId;
        } else {
            const redSeats = [
                ['red-1', 'red'],
                ['red-2', 'red2'],
                ['red-3', 'red3'],
                ['red-4', 'red4']
            ];
            const blueSeats = [
                ['blue-1', 'blue'],
                ['blue-2', 'blue2'],
                ['blue-3', 'blue3'],
                ['blue-4', 'blue4']
            ];
            const seatPick = cfg.playerFaction === 'blue'
                ? blueSeats.concat(redSeats)
                : redSeats.concat(blueSeats);
            for (let i = 0; i < seatPick.length; i++) {
                const seatId = seatPick[i][0];
                const teamId = seatPick[i][1];
                if (cfg.seats[seatId] && cfg.seats[seatId].control === 'human' && teams[teamId] && teams[teamId].matchActive !== false) {
                    activeId = teamId;
                    break;
                }
            }
            if (teams[activeId] && teams[activeId].aiEnabled) {
                const living = (GameContext.getLivingTeamIds && GameContext.getLivingTeamIds()) || ['red', 'blue'];
                const human = living.find((id) => teams[id] && !teams[id].aiEnabled);
                if (human) activeId = human;
            }
        }
        const dashboardEl = document.getElementById('ui-dashboard');
        if (dashboardEl) {
            dashboardEl.style.pointerEvents = 'auto';
            dashboardEl.style.opacity = '1.0';
        }

        if (typeof window.selectTeam === 'function') window.selectTeam(activeId);
        else {
            updateDashboardUI(teams[activeId]);
            uiSyncSelectionChrome(activeId);
        }
        uiRefreshTeamModeButtons();

        if (netActive && net.beginEngaged) {
            net.beginEngaged(draft, net.getMatchSeed && net.getMatchSeed());
            try {
                sessionStorage.setItem('aa-net-room', net.getRoom() || '');
                sessionStorage.setItem('aa-net-reconnect', net.getReconnectToken() || '');
                sessionStorage.setItem('aa-net-seat', net.getLocalSeatId() || activeId);
                sessionStorage.setItem('aa-net-role', net.getRole() || '');
            } catch (_) { /* ignore */ }
        }

        if (!netActive && typeof uiAreBothTeamsAI === 'function' && uiAreBothTeamsAI() && typeof uiScheduleBothAITurn === 'function') {
            uiScheduleBothAITurn();
        }

        if (typeof showSMSAlert === 'function') {
            const modeLabel = uiSanitizeMatchMode(cfg.mode);
            let mapLabel = '原版';
            if (window.MapCatalog) {
                const found = window.MapCatalog.list().find((m) => m.id === draft.mapId);
                if (found) mapLabel = found.name;
            }
            const netTag = netActive ? ` · NET ${net.getRole()}/${net.getRoom() || ''}` : '';
            showSMSAlert(
                `MATCH LOCKED: ${modeLabel} · ${mapLabel} · ALT ${cfg.spawnAltitude}m · SEP ${cfg.spawnSeparation}m${netTag}`,
                '#00ff88'
            );
        }
        uiDismissStartupScreen();
    };

    const applyMap = (typeof applySelectedMap === 'function')
        ? applySelectedMap
        : (GameContext.callService ? (id) => GameContext.callService('applySelectedMap', id) : null);

    const mapPromise = applyMap ? Promise.resolve(applyMap(draft.mapId)) : Promise.resolve();
    mapPromise
        .catch((err) => console.warn('[MatchSetup] 地圖套用失敗', err))
        .finally(() => {
            finishEngage();
        });
}

function uiShouldSkipMatchSetup() {
    if (typeof window.AirArenaScenario !== 'undefined' && window.AirArenaScenario.isActive()) return true;
    if (window.AirArenaBatchRun && typeof AirArenaBatchRun.isActive === 'function' && AirArenaBatchRun.isActive()) return true;
    try {
        const params = new URLSearchParams(window.location.search || '');
        if (params.get('skipSetup') === '1' || params.get('skipSetup') === 'true') return true;
        if (params.get('scenario')) return true;
    } catch (_) {}
    return false;
}

function uiBeginBatchMatch() {
    if (window.AirArenaBatchRun && typeof AirArenaBatchRun.applyArena === 'function') {
        AirArenaBatchRun.applyArena();
    }
    const cfg = (window.AirArenaBatchRun && typeof AirArenaBatchRun.buildMatchConfig === 'function')
        ? AirArenaBatchRun.buildMatchConfig()
        : GameContext.createDefaultMatchConfig('2v2');
    if (window.MapCatalog && typeof window.MapCatalog.setSelectedId === 'function') {
        window.MapCatalog.setSelectedId(cfg.mapId || 'citymap');
    }
    const applyMap = (typeof applySelectedMap === 'function')
        ? applySelectedMap
        : (GameContext.callService ? (id) => GameContext.callService('applySelectedMap', id) : null);
    const finish = () => {
        GameContext.stateMachine.applyMatchConfig(cfg);
        if (typeof uiAreBothTeamsAI === 'function' && uiAreBothTeamsAI() && typeof uiScheduleBothAITurn === 'function') {
            uiScheduleBothAITurn();
        }
        uiDismissStartupScreen();
    };
    const mapPromise = applyMap ? Promise.resolve(applyMap(cfg.mapId || 'citymap')) : Promise.resolve();
    mapPromise
        .catch((err) => console.warn('[batch-ai] map apply failed', err))
        .finally(finish);
}

function uiBeginMatchOrShowSetup() {
    if (uiShouldSkipMatchSetup()) {
        if (window.AirArenaBatchRun && typeof AirArenaBatchRun.isActive === 'function' && AirArenaBatchRun.isActive()) {
            uiBeginBatchMatch();
            return;
        }
        const defaults = GameContext.createDefaultMatchConfig('1v1');
        try {
            const params = new URLSearchParams(window.location.search || '');
            const urlLoadout = params.get('loadout');
            if (urlLoadout) {
                const sanitized = GameContext.sanitizeMatchLoadout(urlLoadout);
                const pylons = (typeof pylonsForLoadout === 'function')
                    ? pylonsForLoadout(sanitized)
                    : GameContext.sanitizePylonLoadout(null);
                Object.keys(defaults.seats || {}).forEach((sid) => {
                    defaults.seats[sid].loadout = sanitized;
                    defaults.seats[sid].pylons = pylons.slice();
                });
            }
        } catch (_) { /* ignore */ }
        GameContext.stateMachine.applyMatchConfig(defaults);
        if (typeof window.AirArenaScenario !== 'undefined' && window.AirArenaScenario.isActive()) {
            window.AirArenaScenario.apply();
        } else if (typeof uiAreBothTeamsAI === 'function' && uiAreBothTeamsAI() && typeof uiScheduleBothAITurn === 'function') {
            uiScheduleBothAITurn();
        }
        uiDismissStartupScreen();
        return;
    }
    uiShowBootSplash();
}

let uiBootSplashBound = false;
function uiBindBootSplashOnce() {
    if (uiBootSplashBound) return;
    const screen = document.getElementById('startup-screen');
    if (!screen) return;
    uiBootSplashBound = true;
    screen.addEventListener('click', (e) => {
        const langBtn = e.target.closest('.boot-lang-btn, .catalog-lang-btn');
        if (langBtn && langBtn.getAttribute('data-lang')) {
            if (window.AirArenaLocale && typeof AirArenaLocale.set === 'function') {
                AirArenaLocale.set(langBtn.getAttribute('data-lang'));
            }
            uiOnLocaleChange();
            return;
        }
        if (e.target.closest('#btn-boot-enter')) {
            uiShowMatchSetup();
        }
    });
}

function uiShowBootSplash() {
    const screen = document.getElementById('startup-screen');
    const panel = document.getElementById('match-setup-panel');
    const footer = document.getElementById('startup-setup-footer');
    if (!screen) return false;
    uiBindBootSplashOnce();
    if (window.AirArenaLocale && typeof AirArenaLocale.init === 'function') {
        AirArenaLocale.init();
    } else if (document) {
        document.title = 'ACTIVE THEATER';
    }
    if (panel) panel.hidden = true;
    if (footer) footer.hidden = true;
    screen.classList.add('is-boot');
    screen.classList.remove('is-setup', 'is-entering');
    screen.style.display = '';
    screen.style.opacity = '1';
    screen.style.pointerEvents = 'auto';
    document.documentElement.classList.add('startup-lock');
    document.body.classList.add('startup-lock');
    return true;
}

window.uiShowMatchSetup = uiShowMatchSetup;
window.uiSetCatalogPlayMode = uiSetCatalogPlayMode;
window.uiConfirmMatchSetup = uiConfirmMatchSetup;
window.uiBeginMatchOrShowSetup = uiBeginMatchOrShowSetup;
window.uiDismissStartupScreen = uiDismissStartupScreen;
window.uiShowBootSplash = uiShowBootSplash;

function uiClearAutoAIBattleTimer() {
    if (uiAutoAIBattleTimer) {
        clearTimeout(uiAutoAIBattleTimer);
        uiAutoAIBattleTimer = null;
    }
}
window.uiClearAutoAIBattleTimer = uiClearAutoAIBattleTimer;
let uiPhaseBannerHideTimer = null;

function uiHidePhaseBanner() {
    const phaseBanner = document.getElementById('phase-banner');
    if (uiPhaseBannerHideTimer) {
        clearTimeout(uiPhaseBannerHideTimer);
        uiPhaseBannerHideTimer = null;
    }
    if (!phaseBanner) return;
    phaseBanner.style.opacity = '0';
    phaseBanner.style.display = 'none';
    phaseBanner.innerHTML = '';
}
window.uiHidePhaseBanner = uiHidePhaseBanner;

function uiShowPhaseBanner(html, persist = false) {
    if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) return;
    const phaseBanner = document.getElementById('phase-banner');
    if (!phaseBanner) return;
    if (uiPhaseBannerHideTimer) {
        clearTimeout(uiPhaseBannerHideTimer);
        uiPhaseBannerHideTimer = null;
    }
    phaseBanner.innerHTML = html;
    phaseBanner.style.display = 'block';
    phaseBanner.style.opacity = '1';
    phaseBanner.style.zIndex = '9500';
    if (!persist) {
        uiPhaseBannerHideTimer = setTimeout(() => {
            phaseBanner.style.opacity = '0';
            uiPhaseBannerHideTimer = null;
        }, 2200);
    }
}
window.uiShowPhaseBanner = uiShowPhaseBanner;
function uiLivingTeamIds() {
    if (GameContext.getLivingTeamIds) return GameContext.getLivingTeamIds();
    return ['red', 'blue'].filter((id) => teams[id] && teams[id].matchActive !== false && !teams[id].isDestroyed);
}
function uiAreBothTeamsAI() {
    const living = uiLivingTeamIds();
    return living.length > 0 && living.every((id) => teams[id] && teams[id].aiEnabled);
}
/** Strip leading "NPC:" from seat status labels (keep AI internals unchanged). */
function uiStripNpcStatusPrefix(text) {
    return String(text || '').replace(/^NPC[:：]\s*/i, '').trim() || '待機中';
}
function uiScheduleBothAITurn() {
    uiClearAutoAIBattleTimer();
    if (!uiAreBothTeamsAI() || GameContext.isAnimating() || GameContext.isReplayMode()) return;
    const turnNo = Number(GameContext.state.currentTurn || 1);
    if (turnNo <= 1 && Array.isArray(GameContext.state.battleLog) && GameContext.state.battleLog.length === 0) {
        uiAutoAIFirstDelayDone = false;
    }
    if (window.AirArenaBatchRun && typeof AirArenaBatchRun.skipFirstDelay === 'function' && AirArenaBatchRun.skipFirstDelay()) {
        uiAutoAIFirstDelayDone = true;
    }
    const delayMs = uiAutoAIFirstDelayDone ? 0 : 3000;
    const statusText = delayMs > 0 ? '3秒後自動提交' : '自動提交中';
    const living = uiLivingTeamIds();

    living.forEach((id) => GameContext.stateMachine.setAIStatus(id, 'autoplan', statusText));
    updateDashboardUI(teams[uiCurrentTeamId()]);

    uiAutoAIBattleTimer = setTimeout(() => {
        uiAutoAIBattleTimer = null;
        if (!uiAutoAIFirstDelayDone) uiAutoAIFirstDelayDone = true;
        if (!uiAreBothTeamsAI() || GameContext.isAnimating() || GameContext.isReplayMode()) return;
        uiRunPendingAIAndMaybeResolve();
    }, delayMs);
}
/** Kick both-AI loop from scenario boot / external tools (resets first-turn delay). */
function uiKickBothAIBattle(resetFirstDelay = true) {
    if (resetFirstDelay) uiAutoAIFirstDelayDone = false;
    uiScheduleBothAITurn();
}
window.uiKickBothAIBattle = uiKickBothAIBattle;
window.uiScheduleBothAITurn = uiScheduleBothAITurn;
window.uiAreBothTeamsAI = uiAreBothTeamsAI;
function uiFactionHasHuman(faction) {
    return uiLivingTeamIds().some((id) => {
        const t = teams[id];
        return t && !t.aiEnabled && (GameContext.getFaction ? GameContext.getFaction(id) : id) === faction;
    });
}
/**
 * Wingman orders: only for AI seats whose faction already has a human.
 * Enemy-faction wingman stays closed unless someone switches that other team to human control.
 */
function uiIsNpcWingman(teamId) {
    const t = teams[teamId];
    if (!t || !t.aiEnabled || t.isDestroyed || t.matchActive === false) return false;
    const faction = GameContext.getFaction ? GameContext.getFaction(teamId) : teamId;
    return uiFactionHasHuman(faction);
}
/** Player may issue wingman UI for this AI seat (own side, or other side only after human takeover). */
function uiCanCommandWingman(teamId) {
    return uiIsNpcWingman(teamId) && !GameContext.isReplayMode();
}
function uiSetControlsVisible(visible) {
    const wrap = document.getElementById('ui-wrapper');
    if (!wrap) return;
    wrap.classList.toggle('is-controls-hidden', !visible);
    if (!visible && window.AirArenaOpsRadial && typeof window.AirArenaOpsRadial.open === 'function') {
        window.AirArenaOpsRadial.open(false);
    }
}
function uiSyncSelectionChrome(teamId) {
    const id = teamId || uiCurrentTeamId();
    const t = teams[id];
    const showControls = !!(t && !t.aiEnabled && !t.isDestroyed && t.matchActive !== false && !GameContext.isReplayMode() && !GameContext.isAnimating());
    uiSetControlsVisible(showControls);
    uiRefreshWingmanOrderButtons(id);
    uiRefreshTeamModeButtons();
    if (showControls && typeof updateDashboardUI === 'function' && !GameContext.isAnimating()) {
        updateDashboardUI(t);
    }
}
function uiRefreshWingmanOrderButtons(teamId) {
    const hud = document.getElementById('wingman-order-hud');
    if (!hud) return;
    const id = teamId || uiCurrentTeamId();
    const show = uiCanCommandWingman(id);
    hud.hidden = !show;
    if (!show) return;
    const t = teams[id];
    const order = (t && t.wingmanOrder) || 'follow';
    hud.querySelectorAll('.wingman-order-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-order') === order);
    });
}
function uiUpdateWingmanHud() {
    const hud = document.getElementById('wingman-order-hud');
    if (!hud || hud.hidden) return;
    if (typeof camera === 'undefined' || !camera) return;
    const id = uiCurrentTeamId();
    const t = teams[id];
    if (!t || !t.wrapper || !uiCanCommandWingman(id)) {
        hud.hidden = true;
        return;
    }
    const pos = t.wrapper.position.clone();
    pos.project(camera);
    if (pos.z > 1 || pos.x < -1.2 || pos.x > 1.2 || pos.y < -1.2 || pos.y > 1.2) {
        hud.style.visibility = 'hidden';
        return;
    }
    hud.style.visibility = 'visible';
    const x = (pos.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-pos.y * 0.5 + 0.5) * window.innerHeight;
    const frame = hud.querySelector('.wingman-frame');
    const orders = hud.querySelector('.wingman-orders');
    if (frame) {
        frame.style.left = `${x}px`;
        frame.style.top = `${y}px`;
    }
    if (orders) {
        orders.style.left = `${x}px`;
        orders.style.top = `${y}px`;
    }
}
function uiSetWingmanOrder(order, teamId = null) {
    const id = teamId || uiCurrentTeamId();
    const t = teams[id];
    if (!t || !t.aiEnabled || t.isDestroyed) return;
    // Enemy wingman stays closed until that faction has a human seat.
    if (!uiCanCommandWingman(id)) return;
    if (!GameContext.stateMachine.setWingmanOrder(id, order)) return;
    uiRefreshWingmanOrderButtons(id);
    uiRefreshAIDebugWingmanOrders(id);
    const labels = {
        follow: '跟隨', attack: '攻擊我的目標', strike: '對地攻擊',
        free: '主動進攻', cover: '掩護', break: '脫離'
    };
    if (typeof showSMSAlert === 'function') {
        showSMSAlert(`${id.toUpperCase()} 指令: ${labels[order] || order}`, '#ffffff');
    }
    // Apply immediately so status/path reflect the new order (don't wait for human Ready).
    if (t.aiEnabled && !t.ready && !t.isDestroyed) {
        uiRunAI(id);
    } else {
        updateDashboardUI(t || teams[uiCurrentTeamId()]);
    }
}
function uiRefreshAIDebugWingmanOrders(teamId) {
    const wrap = document.getElementById('ai-debug-wingman');
    if (!wrap) return;
    const id = teamId || uiAIDebugExpandedTeam;
    const t = id ? teams[id] : null;
    const show = !!(t && uiCanCommandWingman(id));
    wrap.hidden = !show;
    if (!show) return;
    const order = t.wingmanOrder || 'follow';
    wrap.querySelectorAll('.ai-debug-wingman-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-order') === order);
    });
}
function uiBindAIDebugWingmanOnce() {
    const wrap = document.getElementById('ai-debug-wingman');
    if (!wrap || wrap.dataset.bound) return;
    wrap.dataset.bound = '1';
    wrap.addEventListener('click', (e) => {
        const btn = e.target.closest('.ai-debug-wingman-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const id = uiAIDebugExpandedTeam;
        if (!id) return;
        const order = btn.getAttribute('data-order');
        if (order === '__gt_cycle__') {
            uiCycleGroundTarget(id);
            return;
        }
        uiSetWingmanOrder(order, id);
    });
}
function uiCycleGroundTarget(teamId = null) {
    const id = teamId || uiCurrentTeamId();
    // Designate on the human lead seat (current team), not necessarily the AI wingman.
    const designatorId = uiCurrentTeamId() || id;
    let gt = null;
    if (GameContext.stateMachine && typeof GameContext.stateMachine.cycleDesignatedGroundTarget === 'function') {
        gt = GameContext.stateMachine.cycleDesignatedGroundTarget(designatorId, 1);
    } else if (typeof GameContext.cycleDesignatedGroundTarget === 'function') {
        gt = GameContext.cycleDesignatedGroundTarget(designatorId, 1);
    }
    if (!gt) {
        if (typeof showSMSAlert === 'function') showSMSAlert('無可用對地目標', '#ffaa66');
        return;
    }
    // Mirror designation onto the commanded AI wingman(s) of the same faction so strike resolves immediately.
    const mirrorIds = new Set();
    if (id && id !== designatorId) mirrorIds.add(id);
    const desTeam = teams[designatorId];
    const desFaction = desTeam && (desTeam.faction || (GameContext.getFaction && GameContext.getFaction(designatorId)));
    const activeIds = (GameContext.getActiveMatchIds ? GameContext.getActiveMatchIds() : Object.keys(teams || {}));
    for (const cid of activeIds) {
        if (!cid || cid === designatorId) continue;
        const ct = teams[cid];
        if (!ct || !ct.aiEnabled || ct.isDestroyed) continue;
        const cf = ct.faction || (GameContext.getFaction && GameContext.getFaction(cid));
        if (desFaction && cf === desFaction) mirrorIds.add(cid);
    }
    mirrorIds.forEach((wid) => {
        if (GameContext.stateMachine && typeof GameContext.stateMachine.setDesignatedGroundTarget === 'function') {
            GameContext.stateMachine.setDesignatedGroundTarget(wid, gt.id);
        } else if (teams[wid]) {
            teams[wid].designatedGroundTargetId = gt.id;
        }
    });
    if (typeof showSMSAlert === 'function') {
        showSMSAlert(`對地目標: ${gt.name || gt.id}`, '#ffcc66');
    }
    const rerunTargets = new Set(mirrorIds);
    if (id) rerunTargets.add(id);
    rerunTargets.forEach((wid) => {
        const wt = teams[wid];
        if (wt && wt.aiEnabled && !wt.ready && !wt.isDestroyed && wt.wingmanOrder === 'strike') {
            uiRunAI(wid);
        }
    });
    updateDashboardUI(teams[uiCurrentTeamId()] || teams[id]);
}

function uiBindWingmanOrderHudOnce() {
    const hud = document.getElementById('wingman-order-hud');
    if (!hud || hud.dataset.bound) return;
    hud.dataset.bound = '1';
    hud.addEventListener('click', (e) => {
        const gtBtn = e.target.closest('.wingman-gt-btn');
        if (gtBtn) {
            e.preventDefault();
            e.stopPropagation();
            uiCycleGroundTarget(uiCurrentTeamId());
            return;
        }
        const btn = e.target.closest('.wingman-order-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        uiSetWingmanOrder(btn.getAttribute('data-order'));
    });
}
window.uiSyncSelectionChrome = uiSyncSelectionChrome;
window.uiUpdateWingmanHud = uiUpdateWingmanHud;
window.uiSetWingmanOrder = uiSetWingmanOrder;

const UI_REPLAY_MAIN_COLLAPSE_KEY = 'airarena.replayMainCollapsed';
function uiIsReplayMainCollapsed() {
    const bar = document.getElementById('replay-control-bar');
    return !!(bar && bar.classList.contains('is-main-collapsed'));
}
function uiSetReplayMainCollapsed(collapsed) {
    const bar = document.getElementById('replay-control-bar');
    const btn = document.getElementById('btn-replay-main-toggle');
    if (!bar || !btn) return;
    const on = !!collapsed;
    bar.classList.toggle('is-main-collapsed', on);
    btn.setAttribute('aria-expanded', on ? 'false' : 'true');
    btn.textContent = on ? '▾' : '▴';
    btn.title = on ? '展開隊伍／狀態／決策樹' : '收合隊伍／狀態／決策樹';
    btn.setAttribute('aria-label', btn.title);
    const aiPanel = document.getElementById('ai-debug-panel');
    if (aiPanel) aiPanel.classList.toggle('is-bar-collapsed', on);
    try { localStorage.setItem(UI_REPLAY_MAIN_COLLAPSE_KEY, on ? '1' : '0'); } catch (_) { /* ignore */ }
    if (!on && uiAIDebugExpandedTeam) uiPositionAIDebugPanel(uiAIDebugExpandedTeam);
}
function uiToggleReplayMainCollapsed() {
    uiSetReplayMainCollapsed(!uiIsReplayMainCollapsed());
}
function uiBindReplayMainCollapseOnce() {
    const btn = document.getElementById('btn-replay-main-toggle');
    if (!btn || btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        uiToggleReplayMainCollapsed();
    });
    let preferCollapsed = false;
    try { preferCollapsed = localStorage.getItem(UI_REPLAY_MAIN_COLLAPSE_KEY) === '1'; } catch (_) { /* ignore */ }
    uiSetReplayMainCollapsed(preferCollapsed);
}

function uiPylonTypeLabel(p) {
    const type = (typeof pylonWeaponType === 'function')
        ? pylonWeaponType(p)
        : (p && (p.weaponType || p.weapon)) || 'fox2';
    if (type === 'fox1') return 'F1';
    if (type === 'fox2') return 'F2';
    return String(type || '?').slice(0, 2).toUpperCase();
}
function uiReplaySeatVitals(id, t) {
    const replay = typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode();
    if (!replay || typeof AirArenaReplayHud === 'undefined' || !AirArenaReplayHud.seatVitalsFromLog) return null;
    const logs = (typeof battleLog !== 'undefined' && Array.isArray(battleLog))
        ? battleLog
        : ((GameContext.state && GameContext.state.battleLog) || []);
    if (!logs.length) return null;
    const val = (GameContext.state && GameContext.state.virtualReplayTime != null)
        ? GameContext.state.virtualReplayTime
        : 1;
    const cur = AirArenaReplayHud.resolveCursor(val, logs.length);
    if (!cur) return null;
    const log = logs[cur.turnIdx];
    const prev = cur.turnIdx > 0 ? logs[cur.turnIdx - 1] : null;
    if (!log) return null;
    const snap = AirArenaReplayHud.seatVitalsFromLog(id, log, prev, cur.step, cur.progress);
    if (!snap) return null;
    const maxHp = (typeof MAX_HP === 'number' && MAX_HP > 0) ? MAX_HP : 100;
    return {
        hp: snap.hp != null ? snap.hp : ((t && typeof t.hp === 'number') ? t.hp : maxHp),
        ap: snap.ap != null ? snap.ap : ((t && typeof t.ap === 'number') ? t.ap : 0),
        pylons: (snap.pylons && snap.pylons.length) ? snap.pylons : ((t && t.pylons) || [])
    };
}

let uiReplayVitalsStamp = '';
function uiRefreshSeatVitals() {
    const replayOn = typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode();
    if (replayOn && typeof AirArenaReplayHud !== 'undefined' && AirArenaReplayHud.resolveCursor) {
        const logs = (typeof battleLog !== 'undefined' && Array.isArray(battleLog))
            ? battleLog
            : ((GameContext.state && GameContext.state.battleLog) || []);
        const val = (GameContext.state && GameContext.state.virtualReplayTime != null)
            ? GameContext.state.virtualReplayTime
            : 1;
        const cur = AirArenaReplayHud.resolveCursor(val, logs.length);
        const stamp = cur ? `${cur.turnIdx}:${cur.step}` : '';
        if (stamp && stamp === uiReplayVitalsStamp) return;
        uiReplayVitalsStamp = stamp;
    } else {
        uiReplayVitalsStamp = '';
    }
    const maxHp = (typeof MAX_HP === 'number' && MAX_HP > 0) ? MAX_HP : 100;
    const maxAp = (typeof MAX_AP === 'number' && MAX_AP > 0) ? MAX_AP : 300;
    uiSeatIds().forEach((id) => {
        const t = teams[id];
        const live = uiIsSeatLive(id);
        const hpFill = document.getElementById(`seat-hp-${id}`);
        const apFill = document.getElementById(`seat-ap-${id}`);
        const hpBar = hpFill && hpFill.parentElement;
        const apBar = apFill && apFill.parentElement;
        const pylonsEl = document.getElementById(`seat-pylons-${id}`);
        if (!live || !t) {
            if (hpFill) hpFill.style.transform = 'scaleX(0)';
            if (apFill) apFill.style.transform = 'scaleX(0)';
            if (hpBar) {
                hpBar.classList.remove('is-low');
                hpBar.title = 'HP';
            }
            if (apBar) {
                apBar.classList.remove('is-low');
                apBar.title = 'AP';
            }
            if (pylonsEl) pylonsEl.innerHTML = '';
            return;
        }
        const replaySnap = uiReplaySeatVitals(id, t);
        const hp = replaySnap
            ? replaySnap.hp
            : ((typeof t.hp === 'number' && !isNaN(t.hp)) ? t.hp : maxHp);
        const ap = replaySnap
            ? replaySnap.ap
            : ((typeof t.ap === 'number' && !isNaN(t.ap)) ? t.ap : 0);
        const hpPct = Math.max(0, Math.min(1, hp / maxHp));
        const apPct = Math.max(0, Math.min(1, ap / maxAp));
        if (hpFill) hpFill.style.transform = `scaleX(${hpPct})`;
        if (apFill) apFill.style.transform = `scaleX(${apPct})`;
        if (hpBar) {
            hpBar.classList.toggle('is-low', hpPct < 0.3);
            hpBar.title = `HP ${Math.round(hp)}/${maxHp}`;
        }
        if (apBar) {
            apBar.classList.toggle('is-low', apPct < 0.25);
            apBar.title = `AP ${Math.round(ap)}/${maxAp}`;
        }
        if (!pylonsEl) return;
        const pylons = replaySnap && Array.isArray(replaySnap.pylons)
            ? replaySnap.pylons
            : (Array.isArray(t.pylons) ? t.pylons : []);
        const liveCount = pylons.filter((p) => p && p.state && p.state !== 'empty').length;
        const armedCount = pylons.filter((p) => p && p.state === 'armed').length;
        const poweringCount = pylons.filter((p) => p && p.state === 'powering').length;
        let statusWord = '空';
        if (armedCount > 0) statusWord = 'ARM';
        else if (poweringCount > 0) statusWord = 'PWR';
        else if (liveCount > 0) statusWord = 'STBY';
        const slots = pylons.map((p) => {
            const state = (p && p.state) || 'empty';
            const type = (typeof pylonWeaponType === 'function')
                ? pylonWeaponType(p)
                : (p && (p.weaponType || p.weapon)) || 'fox2';
            const label = uiPylonTypeLabel(p);
            return `<span class="seat-pylon-slot is-${state}" data-type="${type}" title="${label} ${state}"></span>`;
        }).join('');
        pylonsEl.innerHTML =
            `<span class="seat-pylon-meta">${liveCount}/${pylons.length || 0} ${statusWord}</span>${slots}`;
        pylonsEl.title = `掛架 ${liveCount}/${pylons.length || 0}｜ARM ${armedCount}｜PWR ${poweringCount}`;
    });
}
window.uiRefreshSeatVitals = uiRefreshSeatVitals;

function uiTeamLabel(teamId) {
    const t = teams[teamId];
    const seatMap = {
        red: 'RED-1', red2: 'RED-2', red3: 'RED-3', red4: 'RED-4',
        blue: 'BLUE-1', blue2: 'BLUE-2', blue3: 'BLUE-3', blue4: 'BLUE-4'
    };
    const seat = seatMap[teamId] || String(teamId || 'RED-1').toUpperCase();
    const cfg = (typeof GameContext !== 'undefined' && GameContext.getMatchConfig)
        ? GameContext.getMatchConfig() : null;
    const elPrefix = (cfg && cfg.mode === '4v4')
        ? ((t && t.elementId === 2) || String(teamId).endsWith('3') || String(teamId).endsWith('4') ? '[2隊] ' : '[1隊] ')
        : '';
    let role = '玩家';
    if (t && t.aiEnabled) {
        role = (t.aiModel === 'Rei_03' || t.aiModel === 'Rei_04') ? t.aiModel : 'AI';
    }
    const cs = (t && t.callsign)
        || (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.callsignForTeam
            ? AirArenaPilotRoster.callsignForTeam(t || { id: teamId })
            : '');
    return cs ? `${elPrefix}${seat} ${role} ${cs}` : `${elPrefix}${seat} ${role}`;
}
function uiSeatIds() {
    return ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4'];
}
function uiIsSeatLive(teamId) {
    const t = teams[teamId];
    return !!(t && t.wrapper && t.matchActive !== false);
}
/**
 * Top-bar team roster shows ONLY the player's own friendly faction.
 * - Netplay: local seat's faction.
 * - Single-player / hotseat PvP: active team's faction if human, else playerFaction from matchConfig.
 * - All-AI spectator / lab: active team's faction (defaults to 'red').
 */
function uiVisibleRosterFaction() {
    const net = window.AirArenaNetplay || window.AirArenaHostAuthority;
    if (net && typeof net.isActive === 'function' && net.isActive() && typeof net.getLocalSeatId === 'function') {
        const lid = net.getLocalSeatId();
        const lfac = GameContext && GameContext.getFaction ? GameContext.getFaction(lid) : null;
        if (lfac) return lfac;
    }
    const activeId = uiCurrentTeamId();
    const activeTeam = teams[activeId];
    if (activeTeam && !activeTeam.aiEnabled && GameContext && GameContext.getFaction) {
        const afac = GameContext.getFaction(activeId);
        if (afac) return afac;
    }
    const cfg = (typeof GameContext !== 'undefined' && GameContext.getMatchConfig)
        ? GameContext.getMatchConfig() : null;
    const anyHuman = uiSeatIds().find((id) => uiIsSeatLive(id) && teams[id] && !teams[id].aiEnabled);
    if (anyHuman && GameContext && GameContext.getFaction) {
        return GameContext.getFaction(anyHuman) || (cfg && cfg.playerFaction) || 'red';
    }
    if (activeId && GameContext && GameContext.getFaction) {
        return GameContext.getFaction(activeId) || 'red';
    }
    return (cfg && cfg.playerFaction === 'blue') ? 'blue' : 'red';
}
function uiSelectSeat(teamId) {
    if (!uiIsSeatLive(teamId)) return;
    // In ACMI replay mode, clicking any roster seat focuses/unlocks that aircraft in Auto-Director
    if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) {
        if (window.AirArenaReplayDirector && typeof window.AirArenaReplayDirector.focusSeat === 'function') {
            window.AirArenaReplayDirector.focusSeat(teamId);
            if (typeof window.refreshReplayDirectorFrame === 'function') {
                window.refreshReplayDirectorFrame({ snap: true });
            }
        }
        return;
    }
    const t = teams[teamId];
    const crashed = !!(t && (t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0) ||
        t.wreckPhase === 'falling' || t.wreckPhase === 'gone'));
    if (crashed) return;
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.toggleFromSeatButton === 'function') {
        window.AirArenaMultiView.toggleFromSeatButton(teamId);
    } else if (typeof selectTeam === 'function') {
        selectTeam(teamId);
    }
    uiRefreshTeamModeButtons();
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.syncOverlayLabels === 'function') {
        window.AirArenaMultiView.syncOverlayLabels();
    }
}
function uiSeatRowEl(teamId) {
    return document.querySelector(`.team-seat-col[data-team-id="${teamId}"], .team-seat-row[data-team-id="${teamId}"]`);
}
function uiRefreshTeamModeButtons() {
    const activeId = uiCurrentTeamId();
    const friendlyFaction = uiVisibleRosterFaction();
    const cfg = (typeof GameContext !== 'undefined' && GameContext.getMatchConfig)
        ? GameContext.getMatchConfig() : null;
    const is4v4 = !!(cfg && cfg.mode === '4v4');
    let visibleCount = 0;

    uiSeatIds().forEach((id) => {
        const row = uiSeatRowEl(id);
        const btn = document.getElementById(`btn-sel-${id}`);
        const live = uiIsSeatLive(id);
        const faction = (GameContext.getFaction && GameContext.getFaction(id)) || id;
        const showInBar = live && faction === friendlyFaction;
        if (showInBar) visibleCount += 1;
        if (row) {
            if (row.classList.contains('team-seat-col')) row.hidden = !showInBar;
            else row.style.display = showInBar ? '' : 'none';
        }
        if (!btn) return;
        const viewOpen = !!(window.AirArenaMultiView && window.AirArenaMultiView.isOpen(id));
        btn.classList.toggle('faction-red', faction === 'red');
        btn.classList.toggle('faction-blue', faction === 'blue');
        btn.classList.toggle('is-active', showInBar && activeId === id);
        btn.classList.toggle('is-view-open', showInBar && viewOpen);
        btn.innerText = uiTeamLabel(id);
        btn.title = showInBar
            ? (viewOpen
                ? (activeId === id
                    ? (window.AirArenaMultiView && window.AirArenaMultiView.shouldHoldSplitForHuman && window.AirArenaMultiView.shouldHoldSplitForHuman()
                        ? `規劃中為玩家單視角；交戰時分屏含 ${id.toUpperCase()}。再點可從分屏設定移除`
                        : `再點一次關閉 ${id.toUpperCase()} 視角（至少保留一窗）；右鍵或雙擊切換 PLAYER/AI`)
                    : `左鍵聚焦 ${id.toUpperCase()}；再點一次可關閉視角；右鍵或雙擊切換 PLAYER/AI`)
                : `左鍵加入交戰分屏／打開 ${id.toUpperCase()} 視角；右鍵或雙擊切換 PLAYER/AI`)
            : '座位未啟用';
        btn.disabled = !showInBar;
    });

    const rosterEl = document.getElementById('replay-team-roster');
    if (rosterEl) {
        rosterEl.setAttribute('data-visible-count', String(Math.max(1, Math.min(4, visibleCount))));
        rosterEl.classList.toggle('is-4v4', is4v4 && visibleCount === 4);
    }
}
window.uiRefreshTeamModeButtons = uiRefreshTeamModeButtons;
function uiBindSeatControls(teamId) {
    const btnSel = document.getElementById(`btn-sel-${teamId}`);
    const btnEngage = document.getElementById(`btn-engage-${teamId}`);
    if (btnSel) {
        btnSel.addEventListener('click', () => uiSelectSeat(teamId));
        btnSel.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (uiIsSeatLive(teamId)) uiToggleAI(teamId);
        });
        btnSel.addEventListener('dblclick', (e) => {
            e.preventDefault();
            if (uiIsSeatLive(teamId)) uiToggleAI(teamId);
        });
    }
    if (btnEngage) {
        btnEngage.addEventListener('click', () => {
            if (!uiIsSeatLive(teamId)) return;
            const t = teams[teamId];
            if (!t) return;
            const destroyed = !!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0));
            if (t.aiEnabled || destroyed) uiToggleAIDebugForTeam(teamId);
            else toggleReadyState(teamId);
        });
    }
}
function toggleReadyState(teamId) {
    let t = teams[teamId];
    if (!t || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed) return;
    if (t.aiEnabled) return;
    if (t.matchActive === false) return;

    const net = window.AirArenaNetplay;
    if (net && net.isActive && net.isActive() && net.isEngaged && net.isEngaged()) {
        // Only local netplay seat may ready; remote seat is driven by intents.
        if (net.getLocalSeatId && teamId !== net.getLocalSeatId()) return;
    }

    const nextReady = !t.ready;
    if (!GameContext.stateMachine.setReady(teamId, nextReady)) return;

    if (nextReady) {
        if (uiCurrentTeamId() === teamId) resetJoystickUI();
    }

    updateDashboardUI(teams[uiCurrentTeamId()]);

    if (nextReady) {
        if (net && net.shouldInterceptReady && net.shouldInterceptReady(teamId)) {
            net.captureAndSendLocalIntent(teamId);
            if (net.isGuest && net.isGuest()) {
                uiShowComputingOverlay('等對方按交戰開始');
                uiSetComputeSub('已送出指令');
            }
            return;
        }
        // Async: show 運算中, yield paint, then AI + turn resolve (keeps spinner alive during freeze).
        uiRunPendingAIAndMaybeResolve().then((resolved) => {
            if (resolved) return;
            if (uiCurrentTeamId() === teamId) {
                const nextHuman = uiLivingTeamIds().find((id) =>
                    teams[id] && !teams[id].aiEnabled && !teams[id].ready && !teams[id].isDestroyed && id !== teamId
                );
                if (nextHuman && window.selectTeam) window.selectTeam(nextHuman);
            }
        });
        return;
    }
}
function uiToggleAI(teamId) {
    const t = teams[teamId];
    if (!t || t.ready || GameContext.isAnimating() || GameContext.isReplayMode()) return;
    GameContext.stateMachine.toggleAI(teamId);
    if (t.aiEnabled) {
        t.aiModel = t.aiModel || ((window.AirArenaAIRegistry && window.AirArenaAIRegistry.DEFAULT_MODEL) || 'test_01');
    } else {
        t.aiModel = null;
    }
    if (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.applyControlVoice) {
        AirArenaPilotRoster.applyControlVoice(t, !t.aiEnabled, Object.keys(teams).map((id) => teams[id]));
    }
    if (!t.aiEnabled && uiAIDebugExpandedTeam === teamId) uiAIDebugExpandedTeam = null;
    uiClearAutoAIBattleTimer();
    uiRefreshTeamModeButtons();
    uiSyncSelectionChrome(uiCurrentTeamId());
    updateDashboardUI(t);
    uiRefreshPreview(t);
    uiRefreshAIDebugPanel();
    const modelTag = t.aiEnabled ? (t.aiModel || 'AI') : '玩家';
    showSMSAlert(
        `${teamId.toUpperCase()} ${t.aiEnabled ? `切換為 NPC（${modelTag}）` : '切換為玩家控制'}`,
        t.aiEnabled ? '#ffbb00' : '#00ff88'
    );
    if (uiAreBothTeamsAI()) uiScheduleBothAITurn();
}
function uiCommitAIAction(teamId, action) {
    const t = teams[teamId];
    if (!t || !action) return false;
    if (GameContext && GameContext.stateMachine && typeof GameContext.stateMachine.applyPilotAction === 'function') {
        GameContext.stateMachine.applyPilotAction(teamId, action);
    }
    uiAppendAIDecisionTrail(teamId, action);
    uiAppendAIDebugTrace(teamId, action);
    updateDashboardUI(t);
    if (!t.ready) uiRefreshPreview(t);
    uiRefreshAIDebugPanel();
    return true;
}
function uiPlanAI(teamId, battleStateSnapshot = null) {
    const t = teams[teamId];
    if (!t || !t.aiEnabled || t.ready || t.isDestroyed || GameContext.isAnimating() || GameContext.isReplayMode()) return null;
    const brain = (window.AirArenaAIRegistry && window.AirArenaAIRegistry.getPilotForTeam)
        ? window.AirArenaAIRegistry.getPilotForTeam(teamId)
        : window.AirArenaAI;
    if (!brain) return null;
    if (typeof brain.plan === 'function') {
        const action = brain.plan(teamId, battleStateSnapshot);
        return action ? { deferred: true, action } : null;
    }
    if (typeof brain.run !== 'function') return null;
    const action = brain.run(teamId);
    uiAppendAIDecisionTrail(teamId, action);
    uiAppendAIDebugTrace(teamId, action);
    updateDashboardUI(t);
    if (!t.ready) uiRefreshPreview(t);
    uiRefreshAIDebugPanel();
    return action ? { deferred: false, action } : null;
}
function uiRunAI(teamId) {
    const t = teams[teamId];
    if (!t || !t.aiEnabled || t.ready || t.isDestroyed || GameContext.isAnimating() || GameContext.isReplayMode()) return false;
    const brain = (window.AirArenaAIRegistry && window.AirArenaAIRegistry.getPilotForTeam)
        ? window.AirArenaAIRegistry.getPilotForTeam(teamId)
        : window.AirArenaAI;
    if (!brain || typeof brain.run !== 'function') return false;
    const action = brain.run(teamId);
    uiAppendAIDecisionTrail(teamId, action);
    uiAppendAIDebugTrace(teamId, action);
    updateDashboardUI(t);
    if (!t.ready) uiRefreshPreview(t);
    uiRefreshAIDebugPanel();
    return !!action;
}
function uiMaybeRunAIAndResolve(teamId) {
    const t = teams[teamId];
    if (!t || !t.aiEnabled || t.ready || t.isDestroyed) return false;
    uiRunPendingAIAndMaybeResolve();
    return true;
}

let uiAIDebugExpandedTeam = null;

function uiFormatTuningMetaLine() {
    const meta = (typeof window !== 'undefined' && window.AIR_ARENA_AI_TUNING_META) ? window.AIR_ARENA_AI_TUNING_META : null;
    if (!meta) return 'TUNING default';
    const sourceRaw = String(meta.source || 'unknown');
    const sourceName = sourceRaw.split(/[\\/]/).pop();
    const generated = meta.generatedAt ? String(meta.generatedAt).replace('T', ' ').replace('Z', ' UTC') : '-';
    return `TUNING ${sourceName} @ ${generated}`;
}

function uiThreatLevelClass(level) {
    if (level === 'high') return 'ai-threat-high';
    if (level === 'medium') return 'ai-threat-medium';
    return 'ai-threat-low';
}

function uiGetAIDebugTeam(teamId) {
    return teamId ? teams[teamId] : null;
}

function uiRoundVec3(pos) {
    if (!pos) return null;
    return { x: Number(pos.x.toFixed(2)), y: Number(pos.y.toFixed(2)), z: Number(pos.z.toFixed(2)) };
}

/** Always-on compact decision ring buffer length (export-all / death forensics). */
const AI_DECISION_TRAIL_MAX = 40;

function uiGetAircraftForward(team) {
    if (!team || !team.wrapper || !team.wrapper.quaternion || typeof THREE === 'undefined') {
        return { forward: null, fwdY: null };
    }
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(team.wrapper.quaternion).normalize();
    return {
        forward: {
            x: Number(f.x.toFixed(3)),
            y: Number(f.y.toFixed(3)),
            z: Number(f.z.toFixed(3))
        },
        fwdY: Number(f.y.toFixed(3))
    };
}

/** Bank in degrees (+ = right wing up) and body-up Y (< 0 = inverted), from the logical pose. */
function uiGetAircraftBank(team, quat) {
    const w = team && team.wrapper;
    const q = quat || (w && ((w.userData && w.userData.logicalQuat) || w.quaternion));
    if (!q || typeof THREE === 'undefined') return { bank: null, upY: null };
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const bank = Math.atan2(right.y, up.y) * 180 / Math.PI;
    return {
        bank: Number.isFinite(bank) ? Number(bank.toFixed(1)) : null,
        upY: Number(up.y.toFixed(3))
    };
}

function uiRoundOrNull(v, d) {
    return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : null;
}

function uiParseAltitudeLaneFromTree(tree) {
    if (!Array.isArray(tree)) return {};
    let line = null;
    for (let i = tree.length - 1; i >= 0; i--) {
        if (String(tree[i] || '').indexOf('altitudeLane:') === 0) {
            line = String(tree[i]);
            break;
        }
    }
    if (!line) return {};
    const get = (key) => {
        const m = line.match(new RegExp(`${key}=([^\\s]+)`));
        return m ? m[1] : null;
    };
    const numOrNull = (v) => (v == null || v === 'n/a' ? null : Number(v));
    return {
        lane: get('lane'),
        roofExit: numOrNull(get('roofExit')),
        straightClimb: numOrNull(get('straightClimb')),
        sky: numOrNull(get('sky')),
        facade: numOrNull(get('facade'))
    };
}

/**
 * Dump-only TAP compact fields from the decide tree.
 * tap: sel=<state> | skip=<why> | none=<why>
 * tapGate: remainder of tapRoleGate: (catalog needle when TAP picked)
 * prepTimeout: shoot | hang (missileGate prep-timeout needle)
 * alleyTime: remainder of alleyTime: (A.2b notice)
 */
function uiParseTapDumpFromTree(tree) {
    if (!Array.isArray(tree)) return { tap: null, tapGate: null, prepTimeout: null, alleyTime: null };
    let tap = null;
    let tapGate = null;
    let prepTimeout = null;
    let alleyTime = null;
    for (let i = tree.length - 1; i >= 0; i--) {
        const s = String(tree[i] || '');
        if (!tapGate && s.indexOf('tapRoleGate:') === 0) {
            tapGate = s.replace(/^tapRoleGate:\s*/, '') || null;
        }
        if (!alleyTime && s.indexOf('alleyTime:') === 0) {
            alleyTime = s.replace(/^alleyTime:\s*/, '') || null;
        }
        if (!prepTimeout && s.indexOf('missileGate: prepTimeoutShoot=') === 0) prepTimeout = 'shoot';
        else if (!prepTimeout && s.indexOf('missileGate: prepTimeoutHang=') === 0) prepTimeout = 'hang';
        if (!tap && s.indexOf('tacticalApproach:') === 0) {
            const sel = s.match(/\bselected=([A-Za-z0-9_]+)/);
            const skip = s.match(/\btapSkip=([A-Za-z0-9_]+)/);
            const none = s.match(/\btapNone=([A-Za-z0-9_]+)/);
            if (sel) tap = 'sel=' + sel[1];
            else if (skip) tap = 'skip=' + skip[1];
            else if (none) tap = 'none=' + none[1];
            else if (/\bskipped=1\b/.test(s)) tap = 'skip=other';
            else if (/\bnone\b/.test(s)) tap = 'none=unknown';
        }
        if (tap && tapGate && prepTimeout && alleyTime) break;
    }
    return { tap, tapGate, prepTimeout, alleyTime };
}

function uiBuildCompactDecisionFrame(teamId, action) {
    const team = uiGetAIDebugTeam(teamId);
    if (!team || !action) return null;
    const turn = Number((GameContext && GameContext.state && GameContext.state.currentTurn) || 0);
    const dbg = action.debug || {};
    const tree = Array.isArray(dbg.tree) ? dbg.tree : [];
    const pos = team.wrapper && team.wrapper.position ? team.wrapper.position : null;
    const fwdInfo = uiGetAircraftForward(team);
    const ur = action.urbanRoute || dbg.urbanRoute || null;
    const laneInfo = uiParseAltitudeLaneFromTree(tree);
    const tapInfo = uiParseTapDumpFromTree(tree);
    const bankInfo = uiGetAircraftBank(team);
    // setReady clears pilot inputs; the flown command survives only in the preview chain.
    const flown = Array.isArray(team.chain) && team.chain[0] ? team.chain[0] : {};
    const endQuat = Array.isArray(team.pathQuats) && team.pathQuats.length
        ? team.pathQuats[team.pathQuats.length - 1]
        : null;
    const endInfo = endQuat ? uiGetAircraftBank(team, endQuat) : { bank: null, upY: null };
    return {
        turn,
        bank: bankInfo.bank,
        upY: bankInfo.upY,
        bankEnd: endInfo.bank,
        upYEnd: endInfo.upY,
        rollTarget: uiRoundOrNull(action.rollTarget, 3),
        rollCmd: uiRoundOrNull(flown.roll, 3),
        pitchCmd: uiRoundOrNull(flown.pitch, 3),
        yawCmd: uiRoundOrNull(flown.yaw, 3),
        stalled: team.stalled ? 1 : 0,
        forcedInward: team.airspaceForcedInward ? 1 : 0,
        state: action.state || null,
        thr: typeof action.throttle === 'number' ? action.throttle : null,
        joyX: typeof action.joyX === 'number' ? Number(action.joyX.toFixed(2)) : null,
        joyY: typeof action.joyY === 'number' ? Number(action.joyY.toFixed(2)) : null,
        ap: typeof team.ap === 'number' ? Number(team.ap.toFixed(1)) : null,
        alt: pos ? Number(pos.y.toFixed(1)) : null,
        pos: uiRoundVec3(pos),
        forward: fwdInfo.forward,
        fwdY: fwdInfo.fwdY,
        enemyDist: dbg.distance != null ? Number(dbg.distance) : null,
        coverDist: dbg.coverDistance != null ? Number(dbg.coverDistance) : null,
        coverFwd: dbg.coverForwardDistance != null ? Number(dbg.coverForwardDistance) : null,
        roof: dbg.roofClearance != null ? Number(dbg.roofClearance) : null,
        headroom: dbg.headroom != null ? Number(dbg.headroom) : null,
        risk: dbg.collisionRisk || null,
        gate: dbg.decideGate || null,
        lane: (ur && ur.lane) || laneInfo.lane || null,
        roofExit: ur && ur.roofExit != null ? ur.roofExit : laneInfo.roofExit,
        straightClimb: ur && ur.straightClimb != null ? ur.straightClimb : laneInfo.straightClimb,
        sky: laneInfo.sky,
        facade: ur && ur.facadeClosing != null ? ur.facadeClosing : laneInfo.facade,
        urbanSrc: ur && ur.source ? ur.source : null,
        urbanScore: ur && ur.score != null ? ur.score : null,
        queue: action.queueAction || 'none',
        rocketFuze: action.rocketFuze || (action.queueAction === 'rocket' ? (team.rocketFuze || 'vt') : null),
        chaff: (action.queueAction === 'chaff' && (team.chaffAmmo == null || team.chaffAmmo > 0)) ? 1 : 0,
        flare: (action.queueAction === 'flare' && (team.flareAmmo == null || team.flareAmmo > 0)) ? 1 : 0,
        chaffRequested: dbg.shouldChaffNow ? 1 : 0,
        flareRequested: (dbg.shouldFlareNow || dbg.flare) ? 1 : 0,
        chaffAmmo: dbg.chaffReserve != null ? dbg.chaffReserve : (team.chaffAmmo != null ? team.chaffAmmo : null),
        flareAmmo: team.flareAmmo != null ? team.flareAmmo : null,
        reason: action.reason || null,
        role: team.aiTacticalRole || null,
        tap: tapInfo.tap || null,
        tapGate: tapInfo.tapGate || null,
        prepTimeout: tapInfo.prepTimeout || null,
        alleyTime: tapInfo.alleyTime || null
    };
}

function uiEmptyWeaponCounters() {
    return {
        schema: 'air-arena-weapon-counters-v1',
        turns: 0,
        mslQ: 0,
        gunQ: 0,
        rocketQ: 0,
        rocketVt: 0,
        rocketImpact: 0,
        bombQ: 0,
        illum: 0,
        mslAtk: 0,
        mslPrep: 0,
        chaff: 0,
        flare: 0,
        chaffRequested: 0,
        flareRequested: 0,
        chaffExpended: 0,
        flareExpended: 0,
        chaffEsc: 0,
        flareEsc: 0,
        gunHitTurns: 0,
        gunHitSteps: 0,
        stallTurns: 0,
        damageDealtByWeapon: { gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 },
        kills: 0,
        killsGun: 0,
        killsMsl: 0,
        killsFox1: 0,
        killsFox2: 0
    };
}

function uiGetAIWeaponCounters(teamId) {
    const team = uiGetAIDebugTeam(teamId);
    const base = (!team || !team.aiWeaponCounters)
        ? uiEmptyWeaponCounters()
        : { ...uiEmptyWeaponCounters(), ...team.aiWeaponCounters };
    base.kills = Number(team && team.combatKills) || Number(base.kills) || 0;
    base.killsGun = Number(team && team.combatKillsGun) || Number(base.killsGun) || 0;
    base.killsMsl = Number(team && team.combatKillsMsl) || Number(base.killsMsl) || 0;
    base.killsFox1 = Number(team && team.combatKillsFox1) || Number(base.killsFox1) || 0;
    base.killsFox2 = Number(team && team.combatKillsFox2) || Number(base.killsFox2) || 0;
    base.flareExpended = Number(team && team.flaresExpended) || Number(base.flareExpended) || 0;
    base.chaffExpended = Number(team && team.chaffExpended) || Number(base.chaffExpended) || 0;
    base.gunHitTurns = Number(team && team.gunHitTurns) || Number(base.gunHitTurns) || 0;
    base.gunHitSteps = Number(team && team.gunHitSteps) || Number(base.gunHitSteps) || 0;
    base.stallTurns = Number(team && team.stallTurns) || Number(base.stallTurns) || 0;
    if (team && team.damageDealtByWeapon && typeof team.damageDealtByWeapon === 'object') {
        base.damageDealtByWeapon = Object.assign(
            { gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 },
            team.damageDealtByWeapon
        );
    }
    return base;
}

/** Match-long tallies; bumps once per turn (same-turn trail replace does not double-count). */
function uiBumpWeaponCounters(team, action, frame, isNewTurn) {
    if (!team || !action || !frame || !isNewTurn) return;
    if (!team.aiWeaponCounters) team.aiWeaponCounters = uiEmptyWeaponCounters();
    const c = team.aiWeaponCounters;
    c.turns += 1;
    const q = String(frame.queue || action.queueAction || 'none');
    if (q === 'missile') c.mslQ += 1;
    if (q === 'gun') c.gunQ += 1;
    if (q === 'rocket') {
        c.rocketQ = (c.rocketQ || 0) + 1;
        if (frame.rocketFuze === 'impact') c.rocketImpact = (c.rocketImpact || 0) + 1;
        else c.rocketVt = (c.rocketVt || 0) + 1;
    }
    if (q === 'bomb') c.bombQ = (c.bombQ || 0) + 1;
    const st = String(frame.state || action.state || '');
    const reason = String(frame.reason || action.reason || '');
    if (st === 'fox1Illuminate' || /illuminate/i.test(reason)) c.illum += 1;
    if (st === 'missileAttack' || /^missileAttack[-_]/i.test(st)) c.mslAtk += 1;
    if (st === 'missilePrep' || /^missilePrep[-_]/i.test(st)) c.mslPrep += 1;
    const escaping = /escape|Escape|obstacleEmergency|urbanRouteEscape|building-escaping|chaff while building|flare while building/i
        .test(`${st} ${reason}`);
    if (frame.chaffRequested) c.chaffRequested = (c.chaffRequested || 0) + 1;
    if (frame.flareRequested) c.flareRequested = (c.flareRequested || 0) + 1;
    if (frame.chaff) {
        c.chaff += 1;
        if (escaping) c.chaffEsc += 1;
    }
    if (frame.flare) {
        c.flare += 1;
        if (escaping) c.flareEsc += 1;
    }
}

function uiAppendAIDecisionTrail(teamId, action) {
    const team = uiGetAIDebugTeam(teamId);
    if (!team || !team.aiEnabled || !action) return;
    if (team.aiDecisionTrailFrozen || team.isDestroyed) return;
    if (action.state === 'destroyed') return;
    if (!Array.isArray(team.aiDecisionTrail)) team.aiDecisionTrail = [];
    const frame = uiBuildCompactDecisionFrame(teamId, action);
    if (!frame) return;
    const last = team.aiDecisionTrail[team.aiDecisionTrail.length - 1];
    const isNewTurn = !(last && last.turn === frame.turn);
    if (!isNewTurn) {
        team.aiDecisionTrail[team.aiDecisionTrail.length - 1] = frame;
    } else {
        team.aiDecisionTrail.push(frame);
    }
    uiBumpWeaponCounters(team, action, frame, isNewTurn);
    if (team.aiDecisionTrail.length > AI_DECISION_TRAIL_MAX) {
        team.aiDecisionTrail.splice(0, team.aiDecisionTrail.length - AI_DECISION_TRAIL_MAX);
    }
}

function uiGetAIDecisionTrail(teamId) {
    const team = uiGetAIDebugTeam(teamId);
    if (!team || !Array.isArray(team.aiDecisionTrail)) return [];
    return team.aiDecisionTrail.slice();
}

function uiBuildAIDebugSnapshot(teamId, opts = {}) {
    const team = uiGetAIDebugTeam(teamId);
    if (!team) return null;
    const includeJsonTail = opts.includeJsonTail !== false;
    const action = team.aiLastAction || null;
    const dbg = action && action.debug ? action.debug : null;
    const turn = Number((GameContext && GameContext.state && GameContext.state.currentTurn) || 1);
    const arenaMode = (GameContext && GameContext.getArenaMode) ? GameContext.getArenaMode() : 'buildings';
    const matchCfg = (GameContext && GameContext.getMatchConfig) ? GameContext.getMatchConfig() : null;
    const faction = (GameContext.getFaction && GameContext.getFaction(teamId))
        || (String(teamId).startsWith('blue') ? 'blue' : 'red');
    const control = team.aiEnabled ? (team.aiModel || 'ai') : 'human';
    const pos = team.wrapper && team.wrapper.position ? team.wrapper.position : null;
    const fwdInfo = uiGetAircraftForward(team);
    const lockedTargetId = team.lockedTargetId || null;
    const targetId = (GameContext.getTargetId && GameContext.getTargetId(teamId))
        || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(teamId))
        || null;
    const enemyId = targetId
        || (String(teamId).startsWith('red') ? 'blue' : 'red');
    const enemy = teams[enemyId];
    const enemyPos = enemy && enemy.wrapper && enemy.wrapper.position ? enemy.wrapper.position : null;

    let leadId = null;
    let wingmanOrder = team.wingmanOrder || null;
    const wingBrain = (window.AirArenaAIRegistry && window.AirArenaAIRegistry.getPilotForTeam)
        ? window.AirArenaAIRegistry.getPilotForTeam(teamId)
        : window.AirArenaAI;
    if (wingBrain && typeof wingBrain.getWingmanLeadId === 'function') {
        leadId = wingBrain.getWingmanLeadId(teamId);
    }
    if (wingBrain && typeof wingBrain.getWingmanOrder === 'function') {
        wingmanOrder = wingBrain.getWingmanOrder(teamId);
    }

    const allyIds = (GameContext.getAllyIds && GameContext.getAllyIds(teamId)) || [];
    const hostileIds = (GameContext.getHostileIds && GameContext.getHostileIds(teamId)) || [];
    const allies = allyIds.map((id) => {
        const a = teams[id];
        if (!a) return { id };
        const aPos = a.wrapper && a.wrapper.position ? a.wrapper.position : null;
        return {
            id,
            control: a.aiEnabled ? 'ai' : 'human',
            wingmanOrder: a.wingmanOrder || null,
            state: (a.aiLastAction && a.aiLastAction.state) || null,
            statusText: a.aiStatusText || null,
            hp: a.hp,
            ready: !!a.ready,
            isDestroyed: !!a.isDestroyed,
            distance: (pos && aPos) ? Number(pos.distanceTo(aPos).toFixed(1)) : null
        };
    });
    const hostiles = hostileIds.map((id) => {
        const h = teams[id];
        if (!h) return { id };
        const hPos = h.wrapper && h.wrapper.position ? h.wrapper.position : null;
        return {
            id,
            hp: h.hp,
            ap: h.ap,
            isDestroyed: !!h.isDestroyed,
            distance: (pos && hPos) ? Number(pos.distanceTo(hPos).toFixed(1)) : null
        };
    });

    return {
        schema: 'air-arena-ai-debug-v2',
        exportedAt: new Date().toISOString(),
        turn,
        teamId,
        faction,
        control,
        aiModel: team.aiEnabled ? (team.aiModel || null) : null,
        matchMode: matchCfg ? matchCfg.mode : null,
        enemyId,
        targetId,
        lockedTargetId,
        leadId,
        wingmanOrder,
        arenaMode,
        policyMode: team.aiPolicyMode || 'heuristic',
        manualOverride: team.aiManualOverride || 'auto',
        statusText: team.aiStatusText || null,
        ready: !!team.ready,
        isDestroyed: !!team.isDestroyed,
        deathCause: team.deathCause || (action && action.deathCause) || null,
        killedBy: team.killedBy || null,
        combatKills: Number(team.combatKills) || 0,
        combatKillsGun: Number(team.combatKillsGun) || 0,
        combatKillsMsl: Number(team.combatKillsMsl) || 0,
        combatKillsFox1: Number(team.combatKillsFox1) || 0,
        combatKillsFox2: Number(team.combatKillsFox2) || 0,
        missileShots: Array.isArray(team.missileShots) ? team.missileShots.slice() : [],
        rocketShots: Array.isArray(team.rocketShots) ? team.rocketShots.slice() : [],
        damageDealtByWeapon: (team.damageDealtByWeapon && typeof team.damageDealtByWeapon === 'object')
            ? Object.assign({ gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 }, team.damageDealtByWeapon)
            : { gun: 0, fox1: 0, fox2: 0, rocket: 0, bomb: 0 },
        gunHitTurns: Number(team.gunHitTurns) || 0,
        gunHitSteps: Number(team.gunHitSteps) || 0,
        stallTurns: Number(team.stallTurns) || 0,
        flaresExpended: Number(team.flaresExpended) || 0,
        chaffExpended: Number(team.chaffExpended) || 0,
        tacticalRole: team.aiTacticalRole || null,
        tacticalRoleWhy: team.aiTacticalRoleWhy || null,
        tacticalRoleUntilTurn: Number.isFinite(Number(team.aiTacticalRoleUntilTurn))
            ? Number(team.aiTacticalRoleUntilTurn)
            : null,
        matchActive: team.matchActive !== false,
        aircraft: {
            type: team.type || 'mig21',
            ap: team.ap,
            heat: team.heat,
            hp: team.hp,
            stalled: !!team.stalled,
            throttle: team.throttle,
            weapon: team.weapon,
            queuedAction: team.queuedAction || 'none',
            flareAmmo: team.flareAmmo,
            chaffAmmo: team.chaffAmmo != null ? team.chaffAmmo : 0,
            pylons: Array.isArray(team.pylons)
                ? team.pylons.map((p) => ({
                    id: p.id,
                    weaponType: typeof pylonWeaponType === 'function' ? pylonWeaponType(p) : (p.weaponType || null),
                    state: p.state || 'empty',
                    ammo: p.ammo != null ? p.ammo : (p.state === 'empty' ? 0 : 1),
                    ammoMax: p.ammoMax != null ? p.ammoMax : (p.state === 'empty' ? 0 : 1)
                }))
                : [],
            position: uiRoundVec3(pos),
            forward: fwdInfo.forward,
            fwdY: fwdInfo.fwdY
        },
        enemy: enemy ? {
            hp: enemy.hp,
            ap: enemy.ap,
            position: uiRoundVec3(enemyPos),
            distance: (pos && enemyPos) ? Number(pos.distanceTo(enemyPos).toFixed(1)) : null
        } : null,
        allies,
        hostiles,
        action: action ? {
            state: action.state || null,
            statusText: action.statusText || null,
            reason: action.reason || null,
            deathCause: action.deathCause || team.deathCause || null,
            deathStalled: action.deathStalled != null ? action.deathStalled : (team.deathStalled ? 1 : 0),
            lastAliveState: action.lastAliveState || null,
            lastAliveStatusText: action.lastAliveStatusText || null,
            throttle: action.throttle,
            joyX: action.joyX,
            joyY: action.joyY,
            pitchCmd: action.pitchCmd,
            yawCmd: action.yawCmd,
            roll: action.roll,
            weapon: action.weapon,
            queueAction: action.queueAction || 'none',
            powerPylons: !!action.powerPylons,
            singleMissile: !!action.singleMissile
        } : null,
        debug: dbg ? JSON.parse(JSON.stringify(dbg)) : null,
        tree: dbg && Array.isArray(dbg.tree) ? dbg.tree.slice() : [],
        preDeath: team.aiPreDeathAction ? {
            state: team.aiPreDeathAction.state || null,
            statusText: team.aiPreDeathAction.statusText || null,
            reason: team.aiPreDeathAction.reason || null,
            throttle: team.aiPreDeathAction.throttle,
            joyX: team.aiPreDeathAction.joyX,
            joyY: team.aiPreDeathAction.joyY,
            weapon: team.aiPreDeathAction.weapon || null,
            queueAction: team.aiPreDeathAction.queueAction || 'none',
            debug: team.aiPreDeathAction.debug
                ? JSON.parse(JSON.stringify(team.aiPreDeathAction.debug))
                : null
        } : null,
        threatLog: Array.isArray(team.aiThreatLog) ? team.aiThreatLog.slice() : [],
        decisionTrail: uiGetAIDecisionTrail(teamId),
        deathTrail: (team.isDestroyed || (typeof team.hp === 'number' && team.hp <= 0))
            ? uiGetAIDecisionTrail(teamId)
            : null,
        weaponCounters: uiGetAIWeaponCounters(teamId),
        trailMeta: {
            max: AI_DECISION_TRAIL_MAX,
            frozen: !!team.aiDecisionTrailFrozen,
            count: Array.isArray(team.aiDecisionTrail) ? team.aiDecisionTrail.length : 0
        },
        tuningMeta: (typeof window !== 'undefined' && window.AIR_ARENA_AI_TUNING_META) ? { ...window.AIR_ARENA_AI_TUNING_META } : null,
        _includeJsonTail: includeJsonTail
    };
}

function uiFormatAIDebugText(teamId, opts = {}) {
    const snap = uiBuildAIDebugSnapshot(teamId, opts);
    if (!snap) return `${String(teamId || '').toUpperCase()}: N/A`;
    const includeJsonTail = opts.includeJsonTail !== false && snap._includeJsonTail !== false;
    const lines = [];
    lines.push(`# Air Arena AI Debug Snapshot`);
    lines.push(`schema: ${snap.schema}`);
    lines.push(`exportedAt: ${snap.exportedAt}`);
    lines.push(`turn: ${snap.turn}  match: ${snap.matchMode || '-'}  arena: ${snap.arenaMode}`);
    lines.push(`team: ${snap.teamId}  faction: ${snap.faction}  control: ${snap.control}  ready=${snap.ready} destroyed=${snap.isDestroyed}`);
    lines.push(`target: ${snap.targetId || '-'}  locked: ${snap.lockedTargetId || '-'}  enemy: ${snap.enemyId || '-'}`);
    lines.push(`wingman: order=${snap.wingmanOrder || '-'} lead=${snap.leadId || '-'}`);
    lines.push(`state: ${(snap.action && snap.action.state) || '-'}  status: ${snap.statusText || '-'}`);
    if (snap.isDestroyed) {
        const act = snap.action || {};
        const kb = snap.killedBy;
        const kbBit = kb && kb.attackerId
            ? ` killedBy=${kb.attackerId}/${kb.weapon || '-'}${kb.friendly ? '/friendly' : ''}`
            : '';
        lines.push(`death: cause=${act.deathCause || snap.deathCause || '-'} stalled=${act.deathStalled ?? '-'}${kbBit} lastAlive=${act.lastAliveState || '-'} (${act.lastAliveStatusText || '-'})`);
    }
    if (snap.aircraft) {
        const a = snap.aircraft;
        const p = a.position;
        const f = a.forward;
        lines.push(`aircraft: ap=${a.ap} heat=${a.heat} hp=${a.hp} stalled=${a.stalled} thr=${a.throttle} wpn=${a.weapon} queue=${a.queuedAction}`);
        lines.push(`position: ${p ? `x=${p.x} y=${p.y} z=${p.z}` : '-'}`);
        lines.push(`forward: ${f ? `x=${f.x} y=${f.y} z=${f.z} fwdY=${a.fwdY ?? '-'}` : '-'}`);
    }
    if (snap.enemy) {
        const e = snap.enemy;
        const p = e.position;
        lines.push(`enemy: hp=${e.hp} ap=${e.ap} dist=${e.distance ?? '-'} pos=${p ? `(${p.x},${p.y},${p.z})` : '-'}`);
    }
    if (snap.allies && snap.allies.length) {
        lines.push(`allies: ${snap.allies.map((a) => `${a.id}(${a.control},ord=${a.wingmanOrder || '-'},st=${a.state || '-'},d=${a.distance ?? '-'})`).join(' | ')}`);
    }
    if (snap.hostiles && snap.hostiles.length) {
        lines.push(`hostiles: ${snap.hostiles.map((h) => `${h.id}(hp=${h.hp},d=${h.distance ?? '-'})`).join(' | ')}`);
    }
    if (snap.control === 'human' && !snap.action) {
        lines.push(`action: (human — no AI decide)`);
    } else if (snap.action) {
        const act = snap.action;
        lines.push(`action: ${act.state} | ${act.statusText || act.reason || '-'}`);
        lines.push(`controls: thr=${act.throttle} joyX=${act.joyX} joyY=${act.joyY} pitchCmd=${act.pitchCmd ?? '-'} roll=${act.roll ?? '-'} queue=${act.queueAction}`);
    } else {
        lines.push(`action: (none)`);
    }
    if (snap.debug) {
        const d = snap.debug;
        lines.push(`telemetry: dist=${d.distance} ang=${d.angleDeg} closure=${d.closure} sep=${d.predictedSeparation} headOn=${d.headOn}`);
        lines.push(`sensor: contact=${d.contact} seen=${d.seenNow} mem=${d.memoryTurnsLeft} radar=${d.sensorRadar} visual=${d.sensorVisual} los=${d.sensorLOS} passive=${d.passiveSearchBearing} passiveRange=${d.passiveSearchRange}`);
        lines.push(`threat: level=${d.threatLevel || '-'} score=${d.threatScore} evade=${d.missileThreat} commit=${d.canOffensiveCommit ?? '-'}`);
        if (d.safety) {
            lines.push(`safety: selected=${d.safety.selected} score=${d.safety.score} minAlt=${d.safety.minAlt} ap=${d.safety.finalAP} override=${d.safety.overridden} protected=${d.safety.protected} offensive=${d.safety.offensiveProtected}`);
        }
        if (d.policy) {
            lines.push(`policyEval: mode=${d.policy.mode} selected=${d.policy.selectedState} base=${d.policy.baseState} score=${d.policy.selectedScore} override=${d.policy.overridden}`);
        }
    }
    lines.push(`tuning: ${uiFormatTuningMetaLine()}`);
    lines.push(`tree:`);
    if (snap.tree.length) {
        snap.tree.forEach((line) => lines.push(`- ${line}`));
    } else {
        lines.push(`- (none)`);
    }
    if (snap.threatLog.length) {
        lines.push(`threatLog:`);
        snap.threatLog.forEach((item) => {
            lines.push(`- T${item.turn} ${item.threatLevel || 'low'} D${item.distance} A${item.angleDeg} LOS:${item.losBlocked ? 'MASKED' : 'OPEN'} ${item.flare ? 'FLARE' : 'EVADE'}`);
        });
    }
    const trail = Array.isArray(snap.decisionTrail) ? snap.decisionTrail : [];
    if (snap.weaponCounters) {
        const w = snap.weaponCounters;
        lines.push(
            `weaponCounters: turns=${w.turns} mslQ=${w.mslQ} gunQ=${w.gunQ} illum=${w.illum}` +
            ` atk/prep=${w.mslAtk}/${w.mslPrep} chaff=${w.chaff}(${w.chaffEsc}esc) flare=${w.flare}(${w.flareEsc}esc)` +
            ` kills=${w.kills || 0}(g${w.killsGun || 0}/m${w.killsMsl || 0}` +
            `/f1${w.killsFox1 || 0}/f2${w.killsFox2 || 0})`
        );
    }
    const shots = Array.isArray(snap.missileShots) ? snap.missileShots : [];
    if (shots.length) {
        const sum = (typeof summarizeMissileShots === 'function')
            ? summarizeMissileShots(shots)
            : null;
        if (sum) {
            lines.push(
                `missileShots: n=${sum.n} fox1=${sum.fox1} fox2=${sum.fox2}` +
                ` hit=${sum.hit} coast=${sum.coast} building=${sum.building} exhausted=${sum.exhausted}` +
                (sum.open ? ` open=${sum.open}` : '') +
                (sum.fox1Why ? ` f1why=${sum.fox1Why}` : '') +
                (sum.fox2Why ? ` f2why=${sum.fox2Why}` : '')
            );
        }
        shots.forEach((s) => {
            if (!s) return;
            const dist = Number.isFinite(Number(s.dist)) ? Number(s.dist).toFixed(0) : '-';
            const ang = Number.isFinite(Number(s.angDeg)) ? Number(s.angDeg).toFixed(0) : '-';
            lines.push(
                `- T${s.turn || 0} ${s.type || 'fox2'} d=${dist} a=${ang}` +
                ` ${s.outcome || 'open'}` +
                (s.why ? ` why=${s.why}` : '') +
                (s.coastSteer ? ` coastSteer=1` : '') +
                (s.targetId ? ` tgt=${s.targetId}` : '')
            );
        });
    }
    if (trail.length) {
        const meta = snap.trailMeta || {};
        lines.push(`decisionTrail: count=${trail.length}/${meta.max || AI_DECISION_TRAIL_MAX} frozen=${meta.frozen ? 1 : 0}`);
        trail.forEach((f) => {
            lines.push(
                `- T${f.turn} ${f.state || '-'} thr=${f.thr} joy=${f.joyX},${f.joyY} alt=${f.alt} ap=${f.ap} ` +
                `cvr=${f.coverDist}/${f.coverFwd} roof=${f.roof} risk=${f.risk} gate=${f.gate || '-'} ` +
                `src=${f.urbanSrc || '-'} sc=${f.straightClimb ?? '-'} fac=${f.facade ?? '-'} ` +
                `role=${f.role || '-'} tap=${f.tap || '-'}${f.tapGate ? ` tapGate=${f.tapGate}` : ''}` +
                `${f.prepTimeout ? ` prepTimeout=${f.prepTimeout}` : ''}` +
                `${f.alleyTime ? ` alleyTime=${f.alleyTime}` : ''}`
            );
        });
    }
    if (includeJsonTail) {
        const clean = { ...snap };
        delete clean._includeJsonTail;
        lines.push(`json:`);
        lines.push(JSON.stringify(clean, null, 2));
    }
    return lines.join('\n');
}

function uiActiveMatchIdsForDebug() {
    if (GameContext.getActiveMatchIds) return GameContext.getActiveMatchIds();
    return ['red', 'blue'].filter((id) => teams[id] && teams[id].matchActive !== false);
}

function uiBuildAIRosterSnapshot() {
    const ids = uiActiveMatchIdsForDebug();
    const turn = Number((GameContext && GameContext.state && GameContext.state.currentTurn) || 1);
    const arenaMode = (GameContext && GameContext.getArenaMode) ? GameContext.getArenaMode() : 'buildings';
    const matchCfg = (GameContext && GameContext.getMatchConfig) ? GameContext.getMatchConfig() : null;
    const units = {};
    const rosterSummary = [];
    ids.forEach((id) => {
        const snap = uiBuildAIDebugSnapshot(id, { includeJsonTail: false });
        if (!snap) return;
        const clean = { ...snap };
        delete clean._includeJsonTail;
        units[id] = clean;
        rosterSummary.push({
            id,
            faction: snap.faction,
            control: snap.control,
            aiModel: snap.aiModel || null,
            ready: snap.ready,
            isDestroyed: snap.isDestroyed,
            deathCause: snap.deathCause || null,
            killedBy: snap.killedBy || null,
            combatKills: snap.combatKills || 0,
            combatKillsFox1: snap.combatKillsFox1 || 0,
            combatKillsFox2: snap.combatKillsFox2 || 0,
            missileShots: Array.isArray(snap.missileShots) ? snap.missileShots : [],
            rocketShots: Array.isArray(snap.rocketShots) ? snap.rocketShots : [],
            damageDealtByWeapon: snap.damageDealtByWeapon || null,
            gunHitTurns: snap.gunHitTurns || 0,
            stallTurns: snap.stallTurns || 0,
            hp: snap.aircraft ? snap.aircraft.hp : null,
            ap: snap.aircraft ? snap.aircraft.ap : null,
            flareAmmo: snap.aircraft ? snap.aircraft.flareAmmo : null,
            chaffAmmo: snap.aircraft ? snap.aircraft.chaffAmmo : null,
            pylons: snap.aircraft && Array.isArray(snap.aircraft.pylons) ? snap.aircraft.pylons : [],
            wingmanOrder: snap.wingmanOrder,
            leadId: snap.leadId,
            lockedTargetId: snap.lockedTargetId,
            targetId: snap.targetId,
            state: snap.action ? snap.action.state : null,
            statusText: snap.statusText,
            trailCount: snap.trailMeta ? snap.trailMeta.count : 0,
            trailFrozen: snap.trailMeta ? !!snap.trailMeta.frozen : false,
            weaponCounters: snap.weaponCounters || null
        });
    });
    const redAlive = rosterSummary.filter((r) => r.faction === 'red' && !r.isDestroyed).length;
    const blueAlive = rosterSummary.filter((r) => r.faction === 'blue' && !r.isDestroyed).length;
    const lastAssetLoss = (GameContext && GameContext.state && GameContext.state.lastAssetLoss) || null;
    let winner = null;
    let endReason = null;
    if (redAlive === 0 && blueAlive === 0) {
        winner = (lastAssetLoss && lastAssetLoss.winnerFaction) || 'draw';
        endReason = lastAssetLoss && lastAssetLoss.winnerFaction !== 'draw' ? 'asset_loss' : 'mutual_destruction';
    } else if (redAlive === 0 && blueAlive > 0) {
        winner = 'blue';
        endReason = 'elimination';
    } else if (blueAlive === 0 && redAlive > 0) {
        winner = 'red';
        endReason = 'elimination';
    } else if (GameContext && GameContext.state && GameContext.state.phase === 'game_over') {
        winner = (lastAssetLoss && lastAssetLoss.winnerFaction) || 'draw';
        endReason = lastAssetLoss && lastAssetLoss.winnerFaction !== 'draw' ? 'asset_loss' : 'turn_limit';
    }
    return {
        schema: 'air-arena-ai-debug-roster-v2',
        exportedAt: new Date().toISOString(),
        turn,
        matchMode: matchCfg ? matchCfg.mode : null,
        arenaMode,
        winner,
        endReason,
        assetLoss: lastAssetLoss,
        unitIds: ids.slice(),
        trailMax: AI_DECISION_TRAIL_MAX,
        rosterSummary,
        units
    };
}

function uiFormatAIRosterText(roster) {
    const dump = roster || uiBuildAIRosterSnapshot();
    const lines = [];
    lines.push(`# Air Arena AI Roster Dump`);
    lines.push(`schema: ${dump.schema}`);
    lines.push(`exportedAt: ${dump.exportedAt}`);
    lines.push(`turn: ${dump.turn}  mode: ${dump.matchMode || '-'}  arena: ${dump.arenaMode}  trailMax=${dump.trailMax || AI_DECISION_TRAIL_MAX}`);
    lines.push(`## Roster`);
    (dump.rosterSummary || []).forEach((r) => {
        const w = r.weaponCounters;
        const wBit = w
            ? `  wpn=msl${w.mslQ}/gun${w.gunQ}/ill${w.illum}/kills${w.kills || 0}`
            : '';
        const kb = r.killedBy;
        const kbBit = kb && kb.attackerId ? `  killedBy=${kb.attackerId}/${kb.weapon || '-'}` : '';
        const shotSum = (typeof summarizeMissileShots === 'function')
            ? summarizeMissileShots(r.missileShots)
            : null;
        const shotBit = shotSum && shotSum.n
            ? `  shots=${shotSum.fox1}/${shotSum.fox2} h/c/b/e=${shotSum.hit}/${shotSum.coast}/${shotSum.building}/${shotSum.exhausted}` +
                (shotSum.fox1Why ? ` f1why=${shotSum.fox1Why}` : '') +
                (shotSum.fox2Why ? ` f2why=${shotSum.fox2Why}` : '')
            : '';
        lines.push(
            `- ${String(r.id).toUpperCase()}  ${r.faction}  ${String(r.control).toUpperCase()}` +
            `  ready=${r.ready} destroyed=${r.isDestroyed}` +
            `  hp=${r.hp ?? '-'} ap=${r.ap ?? '-'}` +
            `  kills=${r.combatKills ?? 0}` +
            kbBit +
            shotBit +
            `  order=${r.wingmanOrder || '-'} lead=${r.leadId || '-'}` +
            `  target=${r.targetId || '-'} locked=${r.lockedTargetId || '-'}` +
            `  trail=${r.trailCount ?? 0}${r.trailFrozen ? 'F' : ''}` +
            wBit +
            `  state=${r.state || '-'}  ${r.statusText || ''}`
        );
    });
    (dump.unitIds || []).forEach((id) => {
        lines.push('');
        lines.push(`## ${String(id).toUpperCase()}`);
        lines.push(uiFormatAIDebugText(id, { includeJsonTail: false }));
    });
    return lines.join('\n');
}

async function uiExportAllAIDebug() {
    const roster = uiBuildAIRosterSnapshot();
    if (!roster.unitIds || !roster.unitIds.length) {
        showSMSAlert('沒有可匯出的參戰機', '#ffbb00');
        return false;
    }
    const text = uiFormatAIRosterText(roster);
    const turn = roster.turn || 0;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `ai-debug-roster-T${turn}-${stamp}.json`;
    let downloaded = false;
    try {
        uiDownloadTextFile(filename, JSON.stringify(roster, null, 2), 'application/json;charset=utf-8');
        downloaded = true;
    } catch (dlErr) {
        console.error('[ai-debug] export-all download failed', dlErr);
        showSMSAlert('全機決策匯出失敗', '#ff5555');
        return false;
    }
    const canClipboard = (typeof document === 'undefined' || typeof document.hasFocus !== 'function' || document.hasFocus());
    if (canClipboard) {
        try {
            await uiCopyTextToClipboard(text);
            showSMSAlert(`全機決策已複製 + 下載 (${roster.unitIds.length}機, 含自動軌跡)`, '#00ff88');
            return true;
        } catch (clipErr) {
            if (clipErr && clipErr.name !== 'NotAllowedError') {
                console.warn('[ai-debug] clipboard copy unavailable, JSON downloaded:', clipErr.message || clipErr);
            }
        }
    }
    if (downloaded) {
        showSMSAlert(`全機決策已下載 JSON (${roster.unitIds.length}機)`, '#00ff88');
        return true;
    }
    return false;
}

function uiCopyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
            resolve();
        } catch (err) {
            reject(err);
        } finally {
            document.body.removeChild(ta);
        }
    });
}

function uiDownloadTextFile(filename, text, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function uiAIDebugFilename(teamId, suffix, ext) {
    const turn = Number((GameContext && GameContext.state && GameContext.state.currentTurn) || 0);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return `ai-debug-${teamId}-T${turn}-${suffix}-${stamp}.${ext}`;
}

function uiAppendAIDebugTrace(teamId, action) {
    const team = uiGetAIDebugTeam(teamId);
    if (!team || !team.aiDebugRecording || !action) return;
    if (!Array.isArray(team.aiDebugTrace)) team.aiDebugTrace = [];
    const snap = uiBuildAIDebugSnapshot(teamId);
    if (!snap) return;
    const clean = { ...snap };
    delete clean._includeJsonTail;
    team.aiDebugTrace.push(clean);
    if (team.aiDebugTrace.length > 600) team.aiDebugTrace.shift();
}

function uiRefreshAIDebugRecordControls() {
    // Per-team copy/download/record UI removed; roster export remains on the replay bar.
}

async function uiCopyAIDebugSnapshot() {
    const teamId = uiAIDebugExpandedTeam;
    if (!teamId) {
        showSMSAlert('請先展開 RED/BLUE 的 AI 決策樹', '#ffbb00');
        return;
    }
    const text = uiFormatAIDebugText(teamId);
    try {
        await uiCopyTextToClipboard(text);
        showSMSAlert(`${teamId.toUpperCase()} 決策樹已複製`, '#00ff88');
    } catch (err) {
        console.error('[ai-debug] copy failed', err);
        showSMSAlert('複製失敗，請改用下載 JSON', '#ff5555');
    }
}

function uiDownloadAIDebugSnapshot() {
    const teamId = uiAIDebugExpandedTeam;
    if (!teamId) {
        showSMSAlert('請先展開 RED/BLUE 的 AI 決策樹', '#ffbb00');
        return;
    }
    const snap = uiBuildAIDebugSnapshot(teamId);
    if (!snap) return;
    const clean = { ...snap };
    delete clean._includeJsonTail;
    uiDownloadTextFile(uiAIDebugFilename(teamId, 'snapshot', 'json'), JSON.stringify(clean, null, 2), 'application/json;charset=utf-8');
}

function uiToggleAIDebugRecording() {
    const teamId = uiAIDebugExpandedTeam;
    const team = uiGetAIDebugTeam(teamId);
    if (!team) {
        showSMSAlert('請先展開 RED/BLUE 的 AI 決策樹', '#ffbb00');
        return;
    }
    team.aiDebugRecording = !team.aiDebugRecording;
    if (team.aiDebugRecording && !Array.isArray(team.aiDebugTrace)) team.aiDebugTrace = [];
    uiRefreshAIDebugRecordControls();
    showSMSAlert(`${teamId.toUpperCase()} 完整錄製 ${team.aiDebugRecording ? '開始' : '停止'}（自動軌跡仍持續）`, team.aiDebugRecording ? '#00ff88' : '#ffbb00');
}

function uiDownloadAIDebugTrace() {
    const teamId = uiAIDebugExpandedTeam;
    const team = uiGetAIDebugTeam(teamId);
    if (!teamId || !team || !Array.isArray(team.aiDebugTrace) || !team.aiDebugTrace.length) {
        showSMSAlert('沒有可下載的錄製內容', '#ffbb00');
        return;
    }
    const payload = {
        schema: 'air-arena-ai-debug-trace-v1',
        exportedAt: new Date().toISOString(),
        teamId,
        frames: team.aiDebugTrace
    };
    uiDownloadTextFile(uiAIDebugFilename(teamId, 'trace', 'json'), JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
}

function uiThreatLogHtml(team) {
    const logs = Array.isArray(team.aiThreatLog) ? team.aiThreatLog.slice(0, 6) : [];
    if (!logs.length) return '<div class="ai-threat-log"><div class="ai-threat-title">THREAT LOG</div><div class="ai-threat-empty">(none)</div></div>';
    const rows = logs.map((item) => {
        const level = item.threatLevel || 'low';
        const sev = (typeof item.threatScore === 'number') ? item.threatScore.toFixed(2) : '-';
        const los = item.losBlocked ? 'MASKED' : 'OPEN';
        const dist = (item.distance !== undefined && item.distance !== null) ? item.distance : '-';
        const ang = (item.angleDeg !== undefined && item.angleDeg !== null) ? item.angleDeg : '-';
        const asp = (item.enemyAspectDeg !== undefined && item.enemyAspectDeg !== null) ? item.enemyAspectDeg : '-';
        const cover = (item.coverDistance !== undefined && item.coverDistance !== null) ? item.coverDistance : '-';
        const mask = (item.maskScore !== undefined && item.maskScore !== null) ? item.maskScore : '-';
        return `<div class="ai-threat-entry ${uiThreatLevelClass(level)}">` +
            `<span class="ai-threat-badge">${level.toUpperCase()}</span>` +
            `T${item.turn} ${item.flare ? 'FLARE' : 'EVADE'} D${dist} A${ang} ASP${asp} LOS:${los} CVR:${cover} MASK:${mask} ${item.maskState || 'none'} R:${item.collisionRisk || 'low'} S:${sev}` +
            `</div>`;
    }).join('');
    return `<div class="ai-threat-log"><div class="ai-threat-title">THREAT LOG</div>${rows}</div>`;
}

function uiFormatAIDebug(teamId) {
    const t = teams[teamId];
    if (!t) return `${teamId.toUpperCase()}: N/A`;

    if (t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0)) {
        const deadLabel = (t.aiLastAction && t.aiLastAction.statusText) || t.aiStatusText || '被擊墜';
        const deadReason = (t.aiLastAction && t.aiLastAction.reason) || '';
        const deadCause = (t.aiLastAction && t.aiLastAction.deathCause) || t.deathCause || 'combat';
        const lastAlive = (t.aiLastAction && t.aiLastAction.lastAliveState)
            || (t.aiPreDeathAction && t.aiPreDeathAction.state)
            || '-';
        const control = t.aiEnabled ? 'AI' : 'PLAYER';
        const deadTree = (t.aiLastAction && t.aiLastAction.debug && Array.isArray(t.aiLastAction.debug.tree))
            ? t.aiLastAction.debug.tree
            : ((t.aiPreDeathAction && t.aiPreDeathAction.debug && Array.isArray(t.aiPreDeathAction.debug.tree))
                ? t.aiPreDeathAction.debug.tree.concat([`--- death ---`, deadLabel, `deathCause=${deadCause}`])
                : [deadLabel, `deathCause=${deadCause}`, `control=${control.toLowerCase()}`]);
        return `<div>${teamId.toUpperCase()} | ${deadLabel} [${control}]</div>` +
            `<div>HP 0  STATE DESTROYED  CAUSE ${String(deadCause).toUpperCase()}  LAST ${String(lastAlive).toUpperCase()}${deadReason ? `  ${deadReason}` : ''}</div>` +
            `<div>TREE (pre-death preserved):</div><div class="ai-tree">- ${deadTree.join('\n- ')}</div>` +
            uiThreatLogHtml(t);
    }

    if (!t.aiEnabled) return `<div>${teamId.toUpperCase()}: PLAYER</div>`;

    const action = t.aiLastAction;
    const dbg = action && action.debug ? action.debug : null;
    if (!dbg) return `<div>${teamId.toUpperCase()}: ${t.aiStatusText || 'NPC: 待機中'}</div>${uiThreatLogHtml(t)}`;

    const treeText = Array.isArray(dbg.tree) ? `- ${dbg.tree.join('\n- ')}` : '(none)';
    const threatLevelClass = uiThreatLevelClass(dbg.threatLevel || (dbg.missileThreat ? 'medium' : 'low'));
    const safety = dbg.safety || {};
    const policy = dbg.policy || {};
    return `<div>${teamId.toUpperCase()} | ${t.aiStatusText || dbg.mode || 'NPC'}</div>` +
        `<div>DST ${dbg.distance}m  ANG ${dbg.angleDeg}°</div>` +
        `<div>CLS ${dbg.closure}  SEP ${dbg.predictedSeparation}m</div>` +
        `<div>HEAD ${dbg.headOn}  THR ${action.throttle || '-'}  ${(action.weapon || 'gun').toUpperCase()}</div>` +
        `<div>SENSOR CONTACT ${dbg.contact ? 'YES' : 'NO'}  LIVE ${dbg.seenNow ? 'YES' : 'NO'}  MEM ${dbg.memoryTurnsLeft ?? 0}T  RADAR ${dbg.sensorRadar ? 'YES' : 'NO'}  VIS ${dbg.sensorVisual ? 'YES' : 'NO'}  LOS ${dbg.sensorLOS ? 'MASKED' : 'OPEN'}</div>` +
        `<div>LOCAL TARGET X ${dbg.targetLocalX ?? '-'}  Y ${dbg.targetLocalY ?? '-'}  Z ${dbg.targetLocalZ ?? '-'}</div>` +
        `<div>MSL-LOCK ${dbg.missileLock ? 'YES' : 'NO'}  RNG ${dbg.missileLockRange ?? '-'}m  ANG ${dbg.missileLockAngleDeg ?? '-'}°</div>` +
        `<div class="ai-threat-inline ${threatLevelClass}">MSL-THREAT ${(dbg.threatLevel || (dbg.missileThreat ? 'medium' : 'low')).toUpperCase()}  SCORE ${typeof dbg.threatScore === 'number' ? dbg.threatScore.toFixed(2) : '-'}  LOS ${dbg.losBlocked ? 'MASKED' : 'OPEN'}  EN-ASP ${dbg.enemyAspectDeg ?? '-'}°</div>` +
        `<div>COVER-DIST ${dbg.coverDistance ?? '-'}m  FWD ${dbg.coverForwardDistance ?? '-'}m  COLLISION-RISK ${(dbg.collisionRisk || 'low').toUpperCase()}  COVER-MODE ${(dbg.coverMode || 'clear').toUpperCase()}</div>` +
        `<div>MASK-SCORE ${dbg.maskScore ?? '-'}  MASK-DIST ${dbg.maskDistance ?? '-'}m  MASK-STATE ${(dbg.maskState || 'none').toUpperCase()}  PATH ${dbg.maskPathBlocked ? 'BLOCKED' : 'CLEAR'}  SAFE ${dbg.terrainSafeForMask ? 'YES' : 'NO'}</div>` +
        `<div>MASK-POINT ${dbg.maskPoint ? `(${dbg.maskPoint.x}, ${dbg.maskPoint.y}, ${dbg.maskPoint.z})` : '-'}</div>` +
        `<div>${uiFormatTuningMetaLine()}</div>` +
        `<div>PICK ${(policy.selectedState || dbg.mode || '-').toUpperCase()}  BASE ${(policy.baseState || '-').toUpperCase()}  SCORE ${policy.selectedScore ?? '-'}</div>` +
        `<div>SAFETY ${safety.overridden ? 'OVERRIDE' : 'OK'}  SEL ${(safety.selected || '-').toUpperCase()}  MINALT ${safety.minAlt ?? '-'}  AP ${safety.finalAP ?? '-'}  BLDG ${safety.buildingHit ? 'HIT' : 'CLEAR'}  FWDY ${safety.finalForwardY ?? '-'}  LOOP ${safety.climbLoopRisk ? 'YES' : 'NO'}</div>` +
        `<div>FLARE ${dbg.flareReserve ?? '-'}  CD ${dbg.flareCooldown ? 'WAIT' : 'READY'}  ACT-MSL ${dbg.actualMissileThreat ? 'YES' : 'NO'}</div>` +
        `<div>TREE:</div><div class="ai-tree">` + treeText + `</div>` +
        uiThreatLogHtml(t);
}
function uiPositionAIDebugPanel(teamId) {
    const panel = document.getElementById('ai-debug-panel');
    const bar = document.getElementById('replay-control-bar');
    const body = document.getElementById('ai-debug-body');
    if (!panel) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const isMobile = viewportWidth <= 768;
    const panelWidth = panel.offsetWidth || Math.min(isMobile ? viewportWidth * 0.94 : 480, viewportWidth - 16);

    let left = (viewportWidth - panelWidth) / 2;
    let top = 140;

    // Always clear the whole replay/seat bar so 待機中／規劃中 stay clickable.
    if (bar && bar.getClientRects().length) {
        const barRect = bar.getBoundingClientRect();
        top = Math.ceil(barRect.bottom + 8);
        left = barRect.left + (barRect.width / 2) - (panelWidth / 2);
    }

    // Desktop: nudge horizontally toward the clicked seat button, still under the bar.
    if (!isMobile && teamId) {
        const anchor = document.getElementById(`btn-engage-${teamId}`);
        if (anchor && anchor.getClientRects().length) {
            const rect = anchor.getBoundingClientRect();
            left = rect.left + (rect.width / 2) - (panelWidth / 2);
        }
    }

    left = Math.max(8, Math.min(viewportWidth - panelWidth - 8, left));

    // Reserve bottom cockpit HUD on phones so the tree doesn't swallow the screen.
    const bottomReserve = isMobile
        ? Math.max(150, Math.round(viewportHeight * 0.2))
        : 28;
    const maxH = Math.max(140, viewportHeight - top - bottomReserve);
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.maxHeight = `${Math.round(maxH)}px`;

    if (body) {
        const header = panel.querySelector('.ai-debug-header');
        const wing = document.getElementById('ai-debug-wingman');
        const chrome = (header ? header.offsetHeight : 36)
            + (wing && !wing.hidden ? wing.offsetHeight + 8 : 0)
            + 16;
        body.style.maxHeight = `${Math.max(96, Math.round(maxH - chrome))}px`;
    }
}
function uiRefreshAIDebugPanel() {
    const panel = document.getElementById('ai-debug-panel');
    const body = document.getElementById('ai-debug-body');
    const title = document.getElementById('ai-debug-title');
    const content = document.getElementById('ai-debug-content');
    if (!panel || !body || !title || !content) return;

    const teamId = uiAIDebugExpandedTeam;
    const team = teamId ? teams[teamId] : null;
    const destroyed = !!(team && (team.isDestroyed || (typeof team.hp === 'number' && team.hp <= 0)));
    // AI always; human only when destroyed (show death cause / tree footer).
    const isOpen = !!(teamId && team && (team.aiEnabled || destroyed));

    panel.style.display = isOpen ? 'flex' : 'none';
    if (!isOpen) {
        uiRefreshAIDebugWingmanOrders(null);
        return;
    }

    body.style.display = 'grid';
    title.innerText = destroyed
        ? `${teamId.toUpperCase()} 擊墜紀錄`
        : `${teamId.toUpperCase()} NPC 決策樹`;
    content.innerHTML = uiFormatAIDebug(teamId);
    uiRefreshAIDebugWingmanOrders(teamId);
    uiPositionAIDebugPanel(teamId);
}
function uiToggleAIDebugForTeam(teamId) {
    const t = teams[teamId];
    if (!t) return;
    const destroyed = !!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0));
    if (!t.aiEnabled && !destroyed) return;
    uiAIDebugExpandedTeam = (uiAIDebugExpandedTeam === teamId) ? null : teamId;
    if (uiAIDebugExpandedTeam && uiIsReplayMainCollapsed()) uiSetReplayMainCollapsed(false);
    uiRefreshAIDebugPanel();
}

function uiArenaModeStatus(mode) {
    const arenaMode = GameContext && GameContext.sanitizeArenaMode ? GameContext.sanitizeArenaMode(mode) : 'buildings';
    if (arenaMode === 'blank') return '建築物: OFF / 碰撞: OFF / AI障礙: OFF';
    if (arenaMode === 'visual-only') return '建築物: ON / 碰撞: OFF / AI障礙: OFF';
    if (arenaMode === 'sparse-urban') return '建築物: 稀疏 / 碰撞: ON / AI障礙: ON';
    if (arenaMode === 'medium-urban') return '建築物: 中等 / 碰撞: ON / AI障礙: ON';
    if (arenaMode === 'dense-urban' || arenaMode === 'buildings') return '建築物: 密集 / 碰撞: ON / AI障礙: ON';
    if (arenaMode === 'obstacle-stress') return '建築物: ON / 碰撞: ON / AI障礙: ON / 壓力測試';
    return '建築物: ON / 碰撞: ON / AI障礙: ON';
}

function uiApplyDevPanelVisibility() {
    const dev = !!(CONFIG && CONFIG.debug);
    const arenaPanel = document.getElementById('arena-mode-panel');
    if (arenaPanel) arenaPanel.style.display = dev ? '' : 'none';
    const aiPanel = document.getElementById('ai-debug-panel');
    if (aiPanel) aiPanel.style.display = '';
}

function uiRefreshArenaModePanel() {
    const select = document.getElementById('arena-mode-select');
    const status = document.getElementById('arena-mode-status');
    if (!select || !status || !GameContext) return;
    const mode = GameContext.getArenaMode ? GameContext.getArenaMode() : (GameContext.state && GameContext.state.arenaMode) || 'buildings';
    select.value = mode;
    status.textContent = uiArenaModeStatus(mode);
    const cfg = GameContext.getMatchConfig ? GameContext.getMatchConfig() : null;
    if (cfg) uiSyncSpawnSelects(cfg.spawnAltitude, cfg.spawnSeparation);
}

function uiApplyArenaMode(mode) {
    if (!GameContext || !GameContext.setArenaMode) return;
    const applied = GameContext.setArenaMode(mode);
    uiRefreshArenaModePanel();
    if (CONFIG.debug) console.log(`[UI] 場地模式切換: ${applied}`);
}

function uiApplyArenaSpawnFromPanel() {
    if (GameContext.isAnimating && GameContext.isAnimating()) {
        if (typeof showSMSAlert === 'function') showSMSAlert('動畫中無法套用起飛位置', '#ffaa00');
        return false;
    }
    const altEl = document.getElementById('arena-spawn-alt');
    const sepEl = document.getElementById('arena-spawn-sep');
    const altitude = uiSanitizeSpawnAltitude(altEl ? altEl.value : 60);
    const separation = uiSanitizeSpawnSeparation(sepEl ? sepEl.value : 200);
    uiMatchSetupState.spawnAltitude = altitude;
    uiMatchSetupState.spawnSeparation = separation;
    uiSyncSpawnSelects(altitude, separation);
    const sm = GameContext.stateMachine;
    if (!sm || typeof sm.applySpawnLayout !== 'function') return false;
    const applied = sm.applySpawnLayout({
        altitude,
        separation,
        formation: (GameContext.getMatchConfig && GameContext.getMatchConfig().spawnFormation) || 'pair',
        facing: (GameContext.getMatchConfig && GameContext.getMatchConfig().spawnFacing)
    });
    const ids = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'blue'];
    ids.forEach((id) => {
        const t = GameContext.getTeam(id);
        if (t && typeof window.updateTacticalPreview === 'function') window.updateTacticalPreview(t);
    });
    if (typeof showSMSAlert === 'function') {
        showSMSAlert(`起飛位置: ALT ${applied.altitude}m · SEP ${applied.separation}m`, '#00ff88');
    }
    return true;
}

let isDraggingJoystick = false;
let joyGrabOffsetX = 0;
let joyGrabOffsetY = 0;
let isDraggingRollRing = false;
let initialMouseAngle = 0; 
let initialRingRoll = 0;   
window.lastRenderedTeamId = null;

document.addEventListener("DOMContentLoaded", () => {
    uiApplyDevPanelVisibility();
    if (CONFIG.debug) console.log("✈️ UI Manager initialized.");

    uiSeatIds().forEach((id) => uiBindSeatControls(id));
    uiBindWingmanOrderHudOnce();
    uiBindAIDebugWingmanOnce();
    uiBindReplayMainCollapseOnce();
    uiSetControlsVisible(false);
    uiRefreshTeamModeButtons();
    uiRefreshSeatVitals();

    const btnAIDebugExportAll = document.getElementById('btn-ai-debug-export-all');
    if (btnAIDebugExportAll) btnAIDebugExportAll.addEventListener('click', () => { uiExportAllAIDebug(); });
    const arenaModeSelect = document.getElementById('arena-mode-select');
    if (arenaModeSelect) arenaModeSelect.addEventListener('change', (e) => uiApplyArenaMode(e.target.value));
    const btnArenaSpawn = document.getElementById('btn-arena-apply-spawn');
    if (btnArenaSpawn) btnArenaSpawn.addEventListener('click', () => uiApplyArenaSpawnFromPanel());
    uiRefreshArenaModePanel();
    window.addEventListener('resize', () => uiRefreshAIDebugPanel());
    uiRefreshAIDebugPanel();

    // 🚀 節流閥：連續無段變速（1.0–5.0），標籤 AB/MIL/ECO/IDL/BRK 僅作參考刻度
    const thrTrack = document.getElementById('throttle-track');
    const thrHandle = document.getElementById('throttle-handle');
    let isDraggingThrottle = false;
    let lastThrottleAlertMs = 0;

    if (thrTrack && thrHandle) {
        const updateThrottleLogic = (clientY) => {
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam]; 
            if (!t || t.aiEnabled || t.isDestroyed || GameContext.isAnimating() || t.ready) return;
            
            const rect = thrTrack.getBoundingClientRect();
            let percent = 1.0 - ((clientY - rect.top) / rect.height);
            percent = Math.max(0, Math.min(1, percent));

            let newLevel = (typeof handlePercentToThrottle === 'function')
                ? handlePercentToThrottle(percent)
                : (1 + percent * 4);

            // 後燃器過熱保險：熱態不可進入 AB 帶（>4.5）
            const abLockAbs = (typeof getEngineHeatAbLock === 'function') ? getEngineHeatAbLock() : 190;
            const heatLv = (typeof getEngineHeatLevel === 'function') ? getEngineHeatLevel(t.heat) : ((Number(t.heat) || 150) - 150);
            if (newLevel > 4.5 && heatLv > 40) {
                newLevel = 4.5;
                const now = Date.now();
                if (now - lastThrottleAlertMs > 900) {
                    lastThrottleAlertMs = now;
                    showSMSAlert(`🛑 溫度過高：必須低於 ${abLockAbs}°C 才能點火後燃器！`, "#ff0055");
                }
            }

            // Quantize lightly for netplay stability (0.05 steps) while staying continuous.
            newLevel = Math.round(newLevel * 20) / 20;
            if (Math.abs((t.throttle || 0) - newLevel) < 0.049) {
                // Still move handle visually while dragging.
                if (thrHandle) {
                    const topPct = (typeof throttleToHandlePercent === 'function')
                        ? throttleToHandlePercent(newLevel)
                        : ((5 - newLevel) / 4) * 100;
                    thrHandle.style.top = `${topPct}%`;
                }
                return;
            }
            if (!GameContext.stateMachine.setThrottle(currentTeam, newLevel)) return;
            updateDashboardUI(t);
            uiRefreshPreview(t);
        };

        thrHandle.addEventListener('mousedown', (e) => { isDraggingThrottle = true; });
        window.addEventListener('mousemove', (e) => { if (isDraggingThrottle) updateThrottleLogic(e.clientY); });
        window.addEventListener('mouseup', () => { isDraggingThrottle = false; });

        thrHandle.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); isDraggingThrottle = true; }, { passive: false });
        window.addEventListener('touchmove', (e) => { 
            if (isDraggingThrottle) {
                if (e.cancelable) e.preventDefault();
                let touch = Array.from(e.touches).find(evt => evt.target.closest('#throttle-track') || evt.target === thrHandle);
                if (touch) updateThrottleLogic(touch.clientY);
            }
        }, { passive: false });
        window.addEventListener('touchend', () => { isDraggingThrottle = false; });
    }

    // 🌟 SMS 武器切換（wrap 在鎖定警報時仍可點／hover 看原狀態）
    let smsContent = document.getElementById('sms-text-content');
    let smsWrap = document.getElementById('sms-text-wrap') || smsContent;
    if(smsWrap) smsWrap.addEventListener('click', () => {
        let currentTeam = uiCurrentTeamId();
        let t = teams[currentTeam]; 
        if (!t || t.aiEnabled || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed || t.ready) return;
        
        const nextWeapon = GameContext.stateMachine.toggleWeaponMode(currentTeam);
        if (nextWeapon === 'missile') {
            const live = typeof teamLiveMissileType === 'function' ? teamLiveMissileType(t) : null;
            showSMSAlert(
                live === 'fox1'
                    ? '🚀 FOX-1 半主動雷達通電中... [請點擊掛架開機]'
                    : '🚀 FOX-2 飛彈系統通電中... [請點擊掛架開機]',
                '#ffbb00'
            );
        } else if (nextWeapon === 'bomb') {
            showSMSAlert('💣 炸彈模式｜CCIP 落地預示已開 — ENT 投放', '#c8e06a');
        } else if (nextWeapon === 'rocket') {
            const n = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamSalvoCount === 'function')
                ? AirArenaRocket.getTeamSalvoCount(t)
                : 3;
            showSMSAlert(`🚀 火箭巢｜齊射 ${n}/回 · 每巢最多 3（受剩餘彈藥限制）— ENT 發射`, '#ff9966');
        } else {
            showSMSAlert("⚠️ 主保險關閉：切換至機砲模式", "#ff0055");
        }
        updateDashboardUI(t); 
        uiRefreshPreview(t);
    });

    // 🌟 掛架控制（可不經 SMS 飛彈模式，直接點掛架開始通電）
    document.querySelectorAll('.pylon-switch-wrapper').forEach(el => {
        el.addEventListener('click', (e) => {
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam]; 
            if (!t || t.aiEnabled || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed || t.ready) return;
            
            if (!t.pylons) { showSMSAlert("🛑 掛架系統尚未初始化", "#ff0055"); return; }
            let pylonId = parseInt(e.currentTarget.getAttribute('data-pylon'));
            let p = t.pylons.find(item => item.id === pylonId);
            if (!p || p.state === 'empty') { showSMSAlert("🛑 警告：該掛架彈藥耗盡", "#ff0055"); return; }
            const slotType = typeof pylonWeaponType === 'function' ? pylonWeaponType(p) : (p.weaponType || 'fox2');
            // Bomb / rocket pylons: arm without seeker warm-up; FOX → missile mode.
            if (slotType === 'bomb' || slotType === 'rocket') {
                if (t.weapon !== slotType) {
                    if (!GameContext.stateMachine.setWeaponMode(currentTeam, slotType)) return;
                }
            } else if (t.weapon !== 'missile') {
                if (!GameContext.stateMachine.setWeaponMode(currentTeam, 'missile')) return;
            }
            const prevState = p.state;
            const nextState = GameContext.stateMachine.togglePylonPower(currentTeam, pylonId);
            if (slotType === 'bomb') {
                showSMSAlert(
                    nextState === 'armed'
                        ? (prevState === 'armed'
                            ? `💣 PYLON ${pylonId} 炸彈已就緒`
                            : `💣 PYLON ${pylonId} 炸彈就緒｜ENT 投放`)
                        : `ℹ️ PYLON ${pylonId} 炸彈`,
                    nextState === 'armed' ? '#c8e06a' : '#aaa'
                );
            } else if (slotType === 'rocket') {
                const ammo = (typeof AirArenaRocket !== 'undefined')
                    ? AirArenaRocket.ensurePodAmmo(p)
                    : (p.ammo || 0);
                const max = p.ammoMax || ((typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketRoundsPerPod === 'function')
                    ? CONFIG.getRocketRoundsPerPod() : 9);
                showSMSAlert(
                    nextState === 'armed'
                        ? (prevState === 'armed'
                            ? `🚀 PYLON ${pylonId} 火箭巢已就緒 ${ammo}/${max}`
                            : `🚀 PYLON ${pylonId} 火箭巢就緒 ${ammo}/${max}｜ENT 齊射`)
                        : `ℹ️ PYLON ${pylonId} 火箭 ${ammo}/${max}`,
                    nextState === 'armed' ? '#ff9966' : '#aaa'
                );
            } else if (nextState === 'powering' && prevState === 'standby') {
                showSMSAlert(uiTf('sms.pylonPowering', { id: pylonId }), "#ffbb00");
            } else if (nextState === 'standby' && prevState === 'powering') {
                showSMSAlert(uiTf('sms.pylonCut', { id: pylonId }), "#aaa");
            } else if (nextState === 'armed') {
                showSMSAlert(uiTf('sms.pylonArmed', { id: pylonId }), "#00e676");
            }
            updateDashboardUI(t); 
            uiRefreshPreview(t);
        });
    });

    // 🌟 武器確認發射（SMS ENT / LCOS 瞄準環雙擊共用）
    let btnEnt = document.getElementById('sms-enter-btn');
    if(btnEnt) btnEnt.addEventListener('click', () => {
        uiToggleWeaponFireQueue();
    });

    const btnFuze = document.getElementById('sms-fuze-btn');
    if (btnFuze) {
        btnFuze.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (typeof window.uiToggleRocketFuze === 'function') {
                window.uiToggleRocketFuze();
            }
        });
    }
    const smsSalvoPicker = document.getElementById('sms-salvo-picker');
    if (smsSalvoPicker) {
        smsSalvoPicker.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest ? e.target.closest('.sms-salvo-step') : null;
            if (!btn || btn.disabled) return;
            e.preventDefault();
            e.stopPropagation();
            const delta = parseInt(btn.getAttribute('data-salvo-delta'), 10);
            if (typeof window.uiNudgeRocketSalvo === 'function') {
                window.uiNudgeRocketSalvo(null, delta);
            }
        });
    }
    if (typeof window.uiSyncRocketFuzeTooltips === 'function') {
        window.uiSyncRocketFuzeTooltips();
    }

    // 戰術電腦中央：交戰開始 ▶／執行（等同席位「規劃中／待命中」）
    const btnSmsExec = document.getElementById('sms-exec-btn');
    if (btnSmsExec) {
        btnSmsExec.addEventListener('click', () => {
            const teamId = uiCurrentTeamId();
            if (!uiIsSeatLive(teamId)) return;
            const t = teams[teamId];
            if (!t || GameContext.isAnimating() || GameContext.isReplayMode()) return;
            const destroyed = !!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0));
            if (destroyed || t.aiEnabled) {
                uiToggleAIDebugForTeam(teamId);
                return;
            }
            toggleReadyState(teamId);
        });
    }

    // 🌟 頂部 Flare 釋放與武裝事件
    const btnFlare = document.getElementById('btn-flare');
    if (btnFlare) {
        btnFlare.addEventListener('click', () => {
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam]; 
            if (!t || t.aiEnabled || t.isDestroyed || GameContext.isAnimating() || t.ready) return;
            
            if (t.flareAmmo <= 0) { showSMSAlert("🛑 FLARE EMPTY", "#ff0055"); return; }
            const wasArmed = t.flaresArmed;
            GameContext.stateMachine.toggleFlares(currentTeam);
            showSMSAlert(wasArmed ? "⚠️ 熱焰彈解除" : "🔆 熱焰彈排程中", wasArmed ? "#aaa" : "#ff9800");
            updateDashboardUI(t); 
            uiRefreshPreview(t);
        });
    }

    const btnChaff = document.getElementById('btn-chaff');
    if (btnChaff) {
        btnChaff.addEventListener('click', () => {
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam];
            if (!t || t.aiEnabled || t.isDestroyed || GameContext.isAnimating() || t.ready) return;
            if ((t.chaffAmmo || 0) <= 0) { showSMSAlert('🛑 CHAFF EMPTY', '#ff0055'); return; }
            const wasArmed = !!t.chaffArmed;
            if (GameContext.stateMachine.toggleChaff) GameContext.stateMachine.toggleChaff(currentTeam);
            showSMSAlert(wasArmed ? '⚠️ 箔條解除' : '📡 箔條干擾排程中', wasArmed ? '#aaa' : '#00e5ff');
            updateDashboardUI(t);
            uiRefreshPreview(t);
        });
    }

    // 🌟 搖桿觸控事件
    const joyZone = document.getElementById('joystick-zone');
    if (joyZone) {
        joyZone.addEventListener('mousedown', startJoystickDrag); window.addEventListener('mousemove', doJoystickDrag); window.addEventListener('mouseup', endJoystickDrag);
        joyZone.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); startJoystickDrag(e.touches[0]); }, { passive: false }); 
        window.addEventListener('touchmove', (e) => { if (isDraggingJoystick) { if (e.cancelable) e.preventDefault(); doJoystickDrag(e.touches[0]); } }, { passive: false }); 
        window.addEventListener('touchend', endJoystickDrag);
    }

    // 🌟 滾轉輪 (Roll Ring) 觸控與旋轉
    const rollRing = document.getElementById('roll-ring'); const staticCenter = document.getElementById('control-assembly-center'); 
    if (rollRing && staticCenter) {
        function startRoll(clientX, clientY, e) {
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam]; 
            if (!t || t.aiEnabled || t.isDestroyed || GameContext.isAnimating() || t.ready) return;
            // Ghost-steer HUD owns roll while its ring/handles are dragged.
            if (window.isDraggingGhostSteer) return;
            
            isDraggingRollRing = true; if(e && e.stopPropagation) e.stopPropagation(); 
            const rect = staticCenter.getBoundingClientRect(); initialMouseAngle = Math.atan2(clientX - (rect.left + rect.width / 2), -(clientY - (rect.top + rect.height / 2)));
            initialRingRoll = t.pendingRoll !== 0 ? t.pendingRoll : (t.roll || 0);
        }
        function doRoll(clientX, clientY) {
            if (!isDraggingRollRing) return;
            if (window.isDraggingGhostSteer) return;
            let currentTeam = uiCurrentTeamId();
            let t = teams[currentTeam]; if (!t) return;
            
            const rect = staticCenter.getBoundingClientRect(); let currentMouseAngle = Math.atan2(clientX - (rect.left + rect.width / 2), -(clientY - (rect.top + rect.height / 2)));
            let deltaAngle = currentMouseAngle - initialMouseAngle; if (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2; if (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
            let angle = initialRingRoll + deltaAngle;
            if (!GameContext.stateMachine.setRollInput(currentTeam, angle)) return;
            angle = t.pendingRoll || 0;
            
            rollRing.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`; 
            uiRefreshPreview(t);
        }
        function endRoll() { isDraggingRollRing = false; }

        rollRing.addEventListener('mousedown', (e) => startRoll(e.clientX, e.clientY, e));
        window.addEventListener('mousemove', (e) => doRoll(e.clientX, e.clientY));
        window.addEventListener('mouseup', endRoll);
        rollRing.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); startRoll(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
        window.addEventListener('touchmove', (e) => { if (isDraggingRollRing) { if (e.cancelable) e.preventDefault(); doRoll(e.touches[0].clientX, e.touches[0].clientY); } }, { passive: false });
        window.addEventListener('touchend', endRoll);
    }

    window.updateDashboardUI = updateDashboardUI;
});

function startJoystickDrag(e) { 
    let currentTeam = uiCurrentTeamId(); 
    let t = teams[currentTeam]; 
    if (!t || t.aiEnabled || t.isDestroyed || GameContext.isAnimating() || t.ready) return;
    if (window.isDraggingLcosRing) return;
    isDraggingJoystick = true;

    // Relative grab: keep current stick; do not snap/center on pointer-down.
    const joyZone = document.getElementById('joystick-zone');
    if (joyZone) {
        const rect = joyZone.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const maxRadius = Math.max(8, rect.width / 2 - 15);
        const curX = (Number(t.joyX) || 0) * maxRadius;
        const curY = -(Number(t.joyY) || 0) * maxRadius;
        joyGrabOffsetX = e.clientX - (centerX + curX);
        joyGrabOffsetY = e.clientY - (centerY + curY);
    } else {
        joyGrabOffsetX = 0;
        joyGrabOffsetY = 0;
    }
}
function doJoystickDrag(e) { if (!isDraggingJoystick) return; updateJoystickPosition(e); }
function endJoystickDrag() { isDraggingJoystick = false; joyGrabOffsetX = 0; joyGrabOffsetY = 0; }

function updateJoystickPosition(e) {
    const joyZone = document.getElementById('joystick-zone'); const joyHandle = document.getElementById('joystick-handle');
    if (!joyZone || !joyHandle) return;
    const rect = joyZone.getBoundingClientRect(); const centerX = rect.left + rect.width / 2; const centerY = rect.top + rect.height / 2; const maxRadius = rect.width / 2 - 15; 
    let dx = e.clientX - centerX - joyGrabOffsetX; let dy = e.clientY - centerY - joyGrabOffsetY; let dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > maxRadius) { dx = (dx / dist) * maxRadius; dy = (dy / dist) * maxRadius; dist = maxRadius; }
    joyHandle.style.transform = `translate(${dx}px, ${dy}px)`;
    let currentTeam = uiCurrentTeamId();
    let t = teams[currentTeam];
    if (t) { 
        if (t.aiEnabled) return;
        GameContext.stateMachine.setJoystickInput(currentTeam, dx / maxRadius, -dy / maxRadius);
        uiRefreshPreview(t); 
    }
}

function resetJoystickUI() { const joyHandle = document.getElementById('joystick-handle'); if (joyHandle) joyHandle.style.transform = `translate(0px, 0px)`; }


function uiTeamHasFox1Flight(team) {
    if (typeof teamHasFox1InFlight === 'function') return teamHasFox1InFlight(team);
    return !!(team && team.activeMissiles && team.activeMissiles.some(
        (m) => m && m.missileType === 'fox1' && !m.exploded && Number(m.ap) > 0
    ));
}

/** M23: FOX-1 hold/support copy lives on the tactical computer, not the ring. */
function uiApplyFox1TacticalSms(teamObj, opts = {}) {
    const el = document.getElementById('sms-text-content');
    const wrap = document.getElementById('sms-text-wrap');
    if (!el || !teamObj) return false;
    if (wrap && wrap.classList.contains('sms-alert-force')) return false;
    const inFlight = opts.inFlight != null ? !!opts.inFlight : uiTeamHasFox1Flight(teamObj);
    const live = (typeof teamLiveMissileType === 'function') ? teamLiveMissileType(teamObj) : null;
    if (!inFlight && live !== 'fox1') {
        if (el.dataset.fox1Sms === '1') {
            delete el.dataset.fox1Sms;
            if (!opts.fromDashboard && typeof updateDashboardUI === 'function') {
                updateDashboardUI(teamObj);
            }
        }
        return false;
    }
    let distance = Number(opts.distance);
    if (!Number.isFinite(distance) && teamObj.wrapper) {
        const enemyId = (typeof GameContext !== 'undefined' && GameContext.getTargetId && GameContext.getTargetId(teamObj.id))
            || (typeof GameContext !== 'undefined' && GameContext.getNearestHostileId && GameContext.getNearestHostileId(teamObj.id))
            || (String(teamObj.id).startsWith('red') ? 'blue' : 'red');
        const enemyObj = (typeof teams !== 'undefined') ? teams[enemyId] : null;
        if (enemyObj && enemyObj.wrapper && !enemyObj.isDestroyed) {
            distance = teamObj.wrapper.position.distanceTo(enemyObj.wrapper.position);
        }
    }
    const sms = (typeof describeFox1SmsLine === 'function')
        ? describeFox1SmsLine({ distance, inFlight, mode: opts.mode })
        : { text: '' };
    if (!sms.text) {
        if (el.dataset.fox1Sms === '1') {
            delete el.dataset.fox1Sms;
            if (!opts.fromDashboard && typeof updateDashboardUI === 'function') {
                updateDashboardUI(teamObj);
            }
        }
        return false;
    }
    el.dataset.fox1Sms = '1';
    el.innerText = sms.text;
    el.style.color = sms.color || '#ffeb3b';
    return true;
}

function updateDashboardUI(teamObj) {
    let currentTeam = uiCurrentTeamId();
    if (!teamObj || teamObj.id !== currentTeam) return;
    // Keep semi-transparent radial ops HUD in sync when open.
    if (window.AirArenaOpsRadial && window.AirArenaOpsRadial.isOpen && window.AirArenaOpsRadial.isOpen()
        && typeof window.AirArenaOpsRadial.refresh === 'function') {
        try { window.AirArenaOpsRadial.refresh(teamObj); } catch (_) { /* ignore */ }
    }

    // Stall flash is per chase-pane (or active single view), not “any team stalled → full screen”.
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.syncStallOverlays === 'function') {
        window.AirArenaMultiView.syncStallOverlays();
    } else {
        const stallScreen = document.getElementById('stall-screen');
        if (stallScreen) {
            stallScreen.style.display = teamObj.stalled && !teamObj.isDestroyed ? 'flex' : 'none';
        }
    }

    // 🚀 連續節流閥位置（無段）
    let handle = document.getElementById('throttle-handle');
    if (handle) {
        const topPct = (typeof throttleToHandlePercent === 'function')
            ? throttleToHandlePercent(teamObj.throttle)
            : ((5 - (Number(teamObj.throttle) || 4)) / 4) * 100;
        handle.style.top = `${topPct}%`;
        handle.title = `THR ${(Number(teamObj.throttle) || 4).toFixed(2)}`;
    }

    // 刻度亮燈：最近整檔（±0.35）
    document.querySelectorAll('#throttle-track .thr-mark').forEach((el, index) => {
        let level = 5 - index;
        const thr = Number(teamObj.throttle) || 4;
        if (Math.abs(thr - level) <= 0.35) {
            el.classList.add('mark-active');
        } else {
            el.classList.remove('mark-active');
        }
    });

    let baseAp = (typeof teamObj.ap === 'number' && !isNaN(teamObj.ap)) ? teamObj.ap : 120;
    let costAp = (typeof teamObj.previewCostAp === 'number' && !isNaN(teamObj.previewCostAp)) ? teamObj.previewCostAp : 0;
    let previewAp = Math.max(0, baseAp - costAp);

    let baseHeat = (typeof teamObj.heat === 'number' && !isNaN(teamObj.heat))
        ? teamObj.heat
        : ((typeof getEngineHeatIdle === 'function') ? getEngineHeatIdle() : 150);
    let accHeat = (typeof teamObj.previewAccumHeat === 'number' && !isNaN(teamObj.previewAccumHeat)) ? teamObj.previewAccumHeat : 0;
    const heatIdle = (typeof getEngineHeatIdle === 'function') ? getEngineHeatIdle() : 150;
    const heatMax = (typeof getEngineHeatMax === 'function') ? getEngineHeatMax() : 250;
    let previewHeat = Math.min(heatMax, Math.max(heatIdle, baseHeat + accHeat));

    let apVal = document.getElementById('hud-val-ap'); let apNeedle = document.getElementById('needle-ap');
    if (apVal) apVal.innerText = Math.floor(previewAp);
    // Gauge scale matches CONFIG.rules.maxAp (was hard-capped at 250 → 250–300 looked "stuck").
    if (apNeedle) {
        let maxGaugeAP = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getMaxAp === 'function')
            ? CONFIG.getMaxAp()
            : ((typeof MAX_AP === 'number' && MAX_AP > 0) ? MAX_AP : 300);
        let deg = -90 + (previewAp / maxGaugeAP) * 180; if (isNaN(deg)) deg = -90; deg = Math.max(-90, Math.min(90, deg));
        let theta = deg * Math.PI / 180; let x2 = 50 + 28 * Math.sin(theta); let y2 = 50 - 28 * Math.cos(theta);
        apNeedle.setAttribute('x2', x2); apNeedle.setAttribute('y2', y2); apNeedle.style.transform = ''; 
    }

    let heatVal = document.getElementById('hud-val-heat'); let heatNeedle = document.getElementById('needle-heat');
    if (heatVal) heatVal.innerText = Math.floor(previewHeat);
    // 指針：idle(150)→左端，max(250)→右端
    if (heatNeedle) {
        const minH = (typeof getEngineHeatIdle === 'function') ? getEngineHeatIdle() : 150;
        const maxH = (typeof getEngineHeatMax === 'function') ? getEngineHeatMax() : 250;
        const span = Math.max(1, maxH - minH);
        let deg = -90 + ((previewHeat - minH) / span) * 180;
        if (isNaN(deg)) deg = -90;
        deg = Math.max(-90, Math.min(90, deg));
        let theta = deg * Math.PI / 180; let x2 = 50 + 28 * Math.sin(theta); let y2 = 50 - 28 * Math.cos(theta);
        heatNeedle.setAttribute('x2', x2); heatNeedle.setAttribute('y2', y2); heatNeedle.style.transform = ''; 
    }

    let hpFill = document.getElementById('hud-hp-fill-vertical');
    if (hpFill) {
        let currentHp = (typeof teamObj.hp === 'number' && !isNaN(teamObj.hp)) ? teamObj.hp : 100;
        let maxHp = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getAircraftMaxHp === 'function')
            ? CONFIG.getAircraftMaxHp(teamObj.type)
            : ((typeof MAX_HP !== 'undefined' && !isNaN(MAX_HP)) ? MAX_HP : 100);
        let hpPercent = Math.max(0, Math.min(100, (currentHp / maxHp) * 100)); if (isNaN(hpPercent)) hpPercent = 100;
        hpFill.style.height = `${hpPercent}%`;
        if (hpPercent < 30) { hpFill.style.backgroundColor = '#ff1100'; hpFill.style.boxShadow = '0 0 10px #ff1100'; } 
        else { let faction = (GameContext.getFaction && GameContext.getFaction(teamObj.id)) || teamObj.id; let tColor = faction === 'blue' ? '#00bcd4' : '#ff0055'; hpFill.style.backgroundColor = tColor; hpFill.style.boxShadow = `0 0 10px ${tColor}`; }
    }

    let isLocked = false;
    let distance = NaN;
    const enemyId = (GameContext.getTargetId && GameContext.getTargetId(teamObj.id))
        || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(teamObj.id))
        || (String(teamObj.id).startsWith('red') ? 'blue' : 'red');
    const enemyObj = teams[enemyId];
    if (teamObj.wrapper && enemyObj && enemyObj.wrapper && !enemyObj.isDestroyed) {
        distance = teamObj.wrapper.position.distanceTo(enemyObj.wrapper.position); let forward = new THREE.Vector3(0, 0, 1).applyQuaternion(teamObj.wrapper.quaternion).normalize(); let angle = forward.angleTo(new THREE.Vector3().subVectors(enemyObj.wrapper.position, teamObj.wrapper.position).normalize());
        const gunR = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getGunRange === 'function')
            ? CONFIG.getGunRange()
            : (typeof GUN_RANGE !== 'undefined' ? GUN_RANGE : 70);
        isLocked = teamObj.weapon === 'gun'
            ? (distance <= gunR && angle <= Math.PI / 12)
            : (() => {
                const live = ((typeof teamLiveMissileType === 'function') ? teamLiveMissileType(teamObj) : null) || 'fox2';
                const maxR = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getMissileSeekerRange === 'function')
                    ? CONFIG.getMissileSeekerRange(live)
                    : (typeof SEEKER_RANGE !== 'undefined' ? SEEKER_RANGE : 120);
                const maxAng = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getMissileSeekerAngle === 'function')
                    ? CONFIG.getMissileSeekerAngle(live)
                    : (Math.PI / 12);
                const minR = live === 'fox1'
                    ? ((typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getMissileMinArmingRange === 'function')
                        ? CONFIG.getMissileMinArmingRange('fox1') : 50)
                    : 0;
                return distance >= minR && distance <= maxR && angle <= maxAng;
            })();
    }

    let elSmsContent = document.getElementById('sms-text-content');
    const smsAlertHold = !!(document.getElementById('sms-text-wrap')
        && document.getElementById('sms-text-wrap').classList.contains('sms-alert-force'));
    if (elSmsContent && !smsAlertHold) {
        const foxSmsOn = uiApplyFox1TacticalSms(teamObj, { fromDashboard: true, distance });
        if (!foxSmsOn) {
            const liveType = teamObj.weapon === 'missile'
                ? (typeof teamLiveMissileType === 'function' ? teamLiveMissileType(teamObj) : 'fox2')
                : null;
            let wpnName = '機砲';
            let statusText = '[就緒]';
            if (teamObj.weapon === 'bomb') {
                wpnName = '炸彈 CCIP';
                const bombArmed = (typeof AirArenaBomb !== 'undefined')
                    ? AirArenaBomb.teamBombPylons(teamObj).filter((p) => p.state === 'armed').length
                    : 0;
                if (teamObj.wpnQueued && teamObj.queuedAction === 'bomb') statusText = '[已排程]';
                else statusText = bombArmed > 0 ? '[就緒]' : '[未通電]';
            } else if (teamObj.weapon === 'rocket') {
                const pods = (typeof AirArenaRocket !== 'undefined')
                    ? AirArenaRocket.teamRocketPylons(teamObj)
                    : [];
                const firing = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.firingPods === 'function')
                    ? AirArenaRocket.firingPods(teamObj)
                    : pods.filter((p) => p && p.state === 'armed' && (p.ammo || 0) > 0);
                const defaultPodMax = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketRoundsPerPod === 'function')
                    ? CONFIG.getRocketRoundsPerPod() : 9;
                const ammoLabel = firing.length
                    ? firing.map((p) => {
                        const n = (typeof AirArenaRocket !== 'undefined')
                            ? AirArenaRocket.ensurePodAmmo(p)
                            : (Number(p.ammo) || 0);
                        const max = Number(p.ammoMax) || defaultPodMax;
                        return `${n}/${max}`;
                    }).join(' · ')
                    : `0/${defaultPodMax}`;
                const ammo = firing.length
                    ? Math.max.apply(null, firing.map((p) => (typeof AirArenaRocket !== 'undefined'
                        ? AirArenaRocket.ensurePodAmmo(p)
                        : (Number(p.ammo) || 0))))
                    : 0;
                const salvo = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamSalvoCount === 'function')
                    ? AirArenaRocket.getTeamSalvoCount(teamObj, ammo)
                    : Math.min(3, ammo || 3);
                const fuze = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamFuzeMode === 'function')
                    ? AirArenaRocket.getTeamFuzeMode(teamObj)
                    : (teamObj.rocketFuze === 'impact' ? 'impact' : 'vt');
                wpnName = `火箭 ${fuze === 'impact' ? 'IMP' : 'VT'} ${ammoLabel}`;
                if (teamObj.wpnQueued && teamObj.queuedAction === 'rocket') statusText = `[齊射×${salvo}]`;
                else statusText = firing.length ? '[就緒]' : '[未通電]';
            } else if (teamObj.weapon === 'missile') {
                wpnName = liveType === 'fox1' ? 'FOX-1' : 'FOX-2';
                if (teamObj.wpnQueued) { statusText = '[已排程]'; }
                else {
                    const isFox = (p) => {
                        if (!p) return false;
                        const wt = typeof pylonWeaponType === 'function' ? pylonWeaponType(p) : p.weaponType;
                        return wt !== 'bomb' && wt !== 'rocket';
                    };
                    let armedCount = teamObj.pylons ? teamObj.pylons.filter(p => p.state === 'armed' && isFox(p)).length : 0;
                    let poweringCount = teamObj.pylons ? teamObj.pylons.filter(p => p.state === 'powering' && isFox(p)).length : 0;
                    statusText = armedCount > 0 ? (isLocked ? '[已鎖定]' : '[就緒]') : (poweringCount > 0 ? '[開機中]' : '[未通電]');
                }
            } else {
                statusText = teamObj.wpnQueued ? '[已排程]' : (isLocked ? '[已鎖定]' : '[就緒]');
                wpnName = '機砲 [INF]';
            }
            elSmsContent.innerText = `狀態 ${statusText} ${wpnName}`;
            elSmsContent.style.color = teamObj.weapon === 'bomb'
                ? '#c8e06a'
                : (teamObj.weapon === 'rocket' ? '#ff9966' : '#ffeb3b');
        }
        const elFuzeBtn = document.getElementById('sms-fuze-btn');
        if (elFuzeBtn) {
            if (typeof window.uiSyncRocketFuzeTooltips === 'function') {
                window.uiSyncRocketFuzeTooltips();
            }
            if (teamObj.weapon === 'rocket') {
                const fuze = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamFuzeMode === 'function')
                    ? AirArenaRocket.getTeamFuzeMode(teamObj)
                    : (teamObj.rocketFuze === 'impact' ? 'impact' : 'vt');
                elFuzeBtn.hidden = false;
                elFuzeBtn.textContent = fuze === 'impact' ? 'IMP' : 'VT';
                elFuzeBtn.classList.toggle('is-impact', fuze === 'impact');
            } else {
                elFuzeBtn.hidden = true;
            }
        }
        if (typeof window.uiSyncRocketSalvoPicker === 'function') {
            window.uiSyncRocketSalvoPicker(teamObj);
        }
    }
    uiUpdateSmsRadarLockWarn(teamObj);

    if (teamObj.pylons) {
        teamObj.pylons.forEach(p => {
            let stick = document.getElementById(`pylon-stick-${p.id}`);
            let label = document.querySelector(`.pylon-switch-wrapper[data-pylon="${p.id}"] .pylon-label`);
            const wt = typeof pylonWeaponType === 'function' ? pylonWeaponType(p) : p.weaponType;
            let wLabel = 'F2';
            if (wt === 'fox1') wLabel = 'F1';
            else if (wt === 'bomb') wLabel = 'BOMB';
            else if (wt === 'rocket') {
                const ammo = (typeof AirArenaRocket !== 'undefined')
                    ? AirArenaRocket.ensurePodAmmo(p)
                    : (Number(p.ammo) || 0);
                const max = Number(p.ammoMax) || ((typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketRoundsPerPod === 'function')
                    ? CONFIG.getRocketRoundsPerPod() : 9);
                wLabel = `RKT ${ammo}/${max}`;
            }
            if (label) label.innerText = `PYLON ${p.id} ${wLabel}`;
            if (stick) {
                stick.className = 'pylon-stick';
                if (p.state === 'empty') { stick.style.background = '#ff0033'; stick.style.boxShadow = '0 0 10px #ff0033'; } 
                else if (p.state === 'powering') { stick.style.background = '#ffaa00'; stick.style.boxShadow = '0 0 12px #ffaa00'; } 
                else if (p.state === 'armed') { stick.style.background = '#00ff88'; stick.style.boxShadow = '0 0 15px #00ff88'; } 
                else { stick.style.background = '#222'; stick.style.boxShadow = 'inset 0 2px 4px #000'; }
            }
        });
    }

    // 🌟 Flare 亮燈
    const btnFlare = document.getElementById('btn-flare');
    if (btnFlare) {
        if (teamObj.flareAmmo <= 0) { 
            btnFlare.className = 'sms-top-btn'; 
            btnFlare.innerText = 'FLARE [0]'; 
            btnFlare.style.color = '#555'; 
            btnFlare.style.borderColor = '#333'; 
            btnFlare.style.background = '#111';
            btnFlare.style.boxShadow = 'none';
        } 
        else if (teamObj.flaresArmed) { 
            btnFlare.className = 'sms-top-btn'; 
            btnFlare.innerText = `FLARE [${teamObj.flareAmmo}]`; 
            btnFlare.style.color = '#fff'; 
            btnFlare.style.borderColor = '#ff9800'; 
            btnFlare.style.background = '#ff6600'; 
            btnFlare.style.boxShadow = '0 0 12px #ff9800';
        } 
        else { 
            btnFlare.className = 'sms-top-btn'; 
            btnFlare.innerText = `FLARE [${teamObj.flareAmmo}]`; 
            btnFlare.style.color = '#ff9800'; 
            btnFlare.style.borderColor = '#ff9800'; 
            btnFlare.style.background = '#111'; 
            btnFlare.style.boxShadow = 'none';
        } 
    }

    const btnChaff = document.getElementById('btn-chaff');
    if (btnChaff) {
        const ammo = Number(teamObj.chaffAmmo) || 0;
        if (ammo <= 0) {
            btnChaff.innerText = 'CHAFF [0]';
            btnChaff.style.color = '#555';
            btnChaff.style.borderColor = '#333';
            btnChaff.style.background = '#111';
            btnChaff.style.boxShadow = 'none';
        } else if (teamObj.chaffArmed) {
            btnChaff.innerText = `CHAFF [${ammo}]`;
            btnChaff.style.color = '#fff';
            btnChaff.style.borderColor = '#00e5ff';
            btnChaff.style.background = '#0088aa';
            btnChaff.style.boxShadow = '0 0 12px #00e5ff';
        } else {
            btnChaff.innerText = `CHAFF [${ammo}]`;
            btnChaff.style.color = '#00e5ff';
            btnChaff.style.borderColor = '#00e5ff';
            btnChaff.style.background = '#111';
            btnChaff.style.boxShadow = 'none';
        }
    }

    // 戰術電腦中央執行鈕：交戰開始 ▶ ↔ 待命中／執行
    const btnSmsExec = document.getElementById('sms-exec-btn');
    if (btnSmsExec) {
        const live = uiIsSeatLive(teamObj.id);
        btnSmsExec.classList.remove('is-ready', 'is-ai');
        btnSmsExec.disabled = !live || !!teamObj.isDestroyed || GameContext.isAnimating() || GameContext.isReplayMode();
        if (!live || teamObj.isDestroyed) {
            btnSmsExec.innerText = '—';
            btnSmsExec.title = '';
        } else if (teamObj.aiEnabled) {
            btnSmsExec.classList.add('is-ai');
            btnSmsExec.innerText = 'AI 決策';
            btnSmsExec.title = '點擊打開／收合決策樹';
            btnSmsExec.disabled = false;
        } else if (teamObj.ready) {
            btnSmsExec.classList.add('is-ready');
            btnSmsExec.innerText = '待命中';
            btnSmsExec.title = '取消待命／返回規劃';
        } else {
            btnSmsExec.innerText = '交戰開始 ▶';
            btnSmsExec.title = '確認交戰並執行';
        }
    }

    // 🌟 每機獨立待命／AI 狀態按鈕（文案去掉 NPC: 前綴；寬度由席位 1/4 欄位限制）
    uiSeatIds().forEach((id) => {
        let btnEngage = document.getElementById(`btn-engage-${id}`);
        let t = teams[id];
        if (!btnEngage || !t || !uiIsSeatLive(id)) return;
        const faction = (GameContext.getFaction && GameContext.getFaction(id)) || id;
        const destroyed = !!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0));
        if (destroyed) {
            // All destroyed seats: death-cause label + red decision-tree status.
            const deadLabel = (t.aiLastAction && t.aiLastAction.statusText)
                || t.aiStatusText
                || '被擊墜';
            btnEngage.innerText = deadLabel;
            btnEngage.title = `${deadLabel}\n點擊打開／收合擊墜紀錄`;
            btnEngage.style.borderColor = '#ff3355';
            btnEngage.style.color = '#ff4455';
            btnEngage.style.boxShadow = '0 0 10px rgba(255,51,85,0.7), inset 0 0 5px rgba(255,51,85,0.35)';
            btnEngage.style.cursor = 'pointer';
        } else if (t.aiEnabled) {
            const action = t.aiLastAction;
            const detail = action ? ` | THR ${action.throttle || '-'} | ${action.weapon ? action.weapon.toUpperCase() : 'GUN'}` : '';
            const label = `${uiStripNpcStatusPrefix(t.aiStatusText || '待機中')}${detail}`;
            btnEngage.innerText = label;
            btnEngage.title = `${label}\n點擊打開／收合決策卷軸`;
            btnEngage.style.borderColor = '#ffbb00';
            btnEngage.style.color = '#ffbb00';
            btnEngage.style.boxShadow = '0 0 10px rgba(255,187,0,0.65), inset 0 0 5px rgba(255,187,0,0.35)';
            btnEngage.style.cursor = 'pointer';
        } else if (t.ready) {
            btnEngage.innerText = '待命中';
            let glowColor = faction === 'blue' ? '#00bcd4' : '#ff0055';
            btnEngage.style.borderColor = glowColor;
            btnEngage.style.color = glowColor;
            btnEngage.style.boxShadow = `0 0 10px ${glowColor}, inset 0 0 5px ${glowColor}`;
            btnEngage.style.cursor = 'pointer';
            btnEngage.title = '';
        } else {
            btnEngage.innerText = '規劃中';
            btnEngage.style.borderColor = '#aaa';
            btnEngage.style.color = '#fff';
            btnEngage.style.boxShadow = 'none';
            btnEngage.style.cursor = 'pointer';
            btnEngage.title = '';
        }
    });
    uiRefreshTeamModeButtons();
    uiRefreshSeatVitals();
    uiRefreshAIDebugPanel();
}

function showSMSAlert(text, color) {
    let elSmsContent = document.getElementById('sms-text-content');
    if (elSmsContent) {
        elSmsContent.innerText = text; elSmsContent.style.color = color || '#00ff88';
        // Temporary alerts should be readable even during radar-lock marquee.
        const wrap = document.getElementById('sms-text-wrap');
        if (wrap) wrap.classList.add('sms-alert-force');
        if(window.smsAlertTimeout) clearTimeout(window.smsAlertTimeout);
        window.smsAlertTimeout = setTimeout(() => { 
            let currentTeam = uiCurrentTeamId(); 
            let t = teams[currentTeam]; 
            if (wrap) wrap.classList.remove('sms-alert-force');
            if(t) { elSmsContent.style.color = '#ffeb3b'; updateDashboardUI(t); } 
        }, 1800);
    }
}

/**
 * True when a hostile SARH (FOX-1) illuminate gate currently paints this aircraft.
 * Used for SMS 「被鎖定」 warning — no aim-ring jitter.
 */
function uiEvalHostileSarhLock(selfTeam) {
    if (!selfTeam || selfTeam.isDestroyed || !selfTeam.wrapper || typeof computeSarhSupport !== 'function') {
        return { locked: false, by: null };
    }
    if (typeof THREE === 'undefined') return { locked: false, by: null };
    const selfId = selfTeam.id;
    const selfPos = selfTeam.wrapper.position;
    const hostiles = (typeof GameContext !== 'undefined' && GameContext.getHostileIds)
        ? GameContext.getHostileIds(selfId).map((id) => GameContext.getTeam(id)).filter(Boolean)
        : [];
    const typeOf = (p) => (typeof pylonWeaponType === 'function' ? pylonWeaponType(p) : (p && p.weaponType) || 'fox2');
    for (let i = 0; i < hostiles.length; i++) {
        const foe = hostiles[i];
        if (!foe || foe.isDestroyed || !foe.wrapper) continue;
        const hasFox1Missile = (foe.activeMissiles || []).some(
            (m) => m && m.missileType === 'fox1' && m.active && !m.exploded && Number(m.ap) > 0
        );
        const hasFox1Load = (foe.pylons || []).some((p) => p && p.state !== 'empty' && typeOf(p) === 'fox1');
        if (!hasFox1Missile && !hasFox1Load) continue;
        let losBlocked = false;
        if (typeof obstacles !== 'undefined' && obstacles && obstacles.length) {
            const dir = selfPos.clone().sub(foe.wrapper.position);
            const dist = dir.length();
            if (dist > 0.2) {
                const ray = new THREE.Raycaster(foe.wrapper.position, dir.normalize(), 0.1, dist);
                losBlocked = ray.intersectObjects(obstacles, true).length > 0;
            }
        }
        const chaffList = (typeof globalChaff !== 'undefined' && Array.isArray(globalChaff))
            ? globalChaff.map((c) => ({ pos: c.pos, ageSteps: c.ageSteps || c.age || 0 }))
            : [];
        const support = computeSarhSupport({
            shooterPos: foe.wrapper.position,
            shooterQuat: foe.wrapper.quaternion,
            targetPos: selfPos,
            chaffList,
            step: (typeof performance !== 'undefined' ? performance.now() * 0.06 : 0),
            shooterId: foe.id,
            targetId: selfId,
            losBlocked
        });
        if (support && support.supported) {
            return { locked: true, by: foe.id, support };
        }
    }
    return { locked: false, by: null };
}

function uiUpdateSmsRadarLockWarn(selfTeam) {
    const wrap = document.getElementById('sms-text-wrap');
    const warn = document.getElementById('sms-lock-warn');
    if (!wrap || !warn) return false;
    const evalLock = uiEvalHostileSarhLock(selfTeam);
    const locked = !!(evalLock && evalLock.locked) && !!(selfTeam && !selfTeam.aiEnabled);
    wrap.classList.toggle('is-radar-locked', locked);
    warn.hidden = !locked;
    warn.setAttribute('aria-hidden', locked ? 'false' : 'true');
    if (locked && evalLock.by) wrap.dataset.lockBy = String(evalLock.by);
    else delete wrap.dataset.lockBy;
    return locked;
}

/** Toggle or explicitly set rocket pod fuze ('vt' airburst | 'impact' surface). */
function uiToggleRocketFuze(teamId = null, explicitMode = null) {
    const currentTeam = teamId || uiCurrentTeamId();
    const t = teams[currentTeam];
    if (!t || t.aiEnabled || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed || t.ready) {
        return null;
    }
    const sm = GameContext.stateMachine;
    let next = null;
    if (explicitMode === 'vt' || explicitMode === 'impact') {
        next = (sm && typeof sm.setRocketFuze === 'function')
            ? sm.setRocketFuze(currentTeam, explicitMode)
            : (t.rocketFuze = explicitMode);
    } else {
        next = (sm && typeof sm.toggleRocketFuze === 'function')
            ? sm.toggleRocketFuze(currentTeam)
            : (t.rocketFuze = (t.rocketFuze === 'impact' ? 'vt' : 'impact'));
    }
    if (!next) return null;
    showSMSAlert(
        next === 'impact'
            ? '💥 火箭引信：IMPACT 撞擊對地（觸地／建築引爆，瞄準環鎖定落點中心）'
            : '🎯 火箭引信：VT 對空近發（空爆半徑套住預估框即命中）',
        next === 'impact' ? '#ff9966' : '#4dd0e1'
    );
    updateDashboardUI(t);
    uiRefreshPreview(t);
    if (window.AirArenaOpsRadial && typeof window.AirArenaOpsRadial.refresh === 'function') {
        try { window.AirArenaOpsRadial.refresh(t); } catch (_) { /* ignore */ }
    }
    return next;
}
window.uiToggleRocketFuze = uiToggleRocketFuze;

function uiRocketSalvoCap(team) {
    if (!team) return 0;
    if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.remainingFiringPodAmmo === 'function') {
        return AirArenaRocket.remainingFiringPodAmmo(team);
    }
    const pods = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.teamRocketPylons === 'function')
        ? AirArenaRocket.teamRocketPylons(team)
        : (team.pylons || []);
    const armed = pods.find((p) => p && p.state === 'armed' && (p.ammo || 0) > 0);
    return armed ? Number(armed.ammo) || 0 : 0;
}

function uiPaintSalvoStepper(root, effective, ammo, pickerMax) {
    if (!root) return;
    const maxPick = Math.max(1, pickerMax || 3);
    const cap = Math.max(1, Math.min(maxPick, ammo > 0 ? ammo : 1));
    const n = Math.max(1, Math.min(cap, effective || 1));
    const val = root.querySelector('.sms-salvo-val, .ops-salvo-val');
    if (val) val.textContent = String(n);
    const minus = root.querySelector('[data-salvo-delta="-1"]');
    const plus = root.querySelector('[data-salvo-delta="1"]');
    if (minus) {
        minus.disabled = n <= 1;
        minus.title = n <= 1 ? '最少 1 枚' : '少一枚';
    }
    if (plus) {
        const atCap = n >= cap || ammo <= 0;
        plus.disabled = atCap;
        plus.title = ammo <= 0
            ? '彈藥耗盡'
            : (n >= cap ? `最多 ${cap} 枚` : '多一枚');
    }
}

function uiSyncRocketSalvoPicker(teamObj) {
    const team = teamObj || (typeof teams !== 'undefined' && teams[uiCurrentTeamId()]);
    const sms = document.getElementById('sms-salvo-picker');
    const ops = document.getElementById('ops-wpn-salvo');
    const show = !!(team && team.weapon === 'rocket' && !team.aiEnabled);
    if (sms) sms.hidden = !show;
    const pickerMax = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.salvoPickerMax === 'function')
        ? AirArenaRocket.salvoPickerMax()
        : ((typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketSalvoPickerMax === 'function')
            ? CONFIG.getRocketSalvoPickerMax() : 3);
    const ammo = show ? uiRocketSalvoCap(team) : 0;
    const effective = show
        ? ((typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamSalvoCount === 'function')
            ? AirArenaRocket.getTeamSalvoCount(team, ammo > 0 ? ammo : 1)
            : Math.min(3, ammo || 3))
        : 0;
    if (show) uiPaintSalvoStepper(sms, effective, ammo, pickerMax);
    if (ops && !ops.hidden) uiPaintSalvoStepper(ops, effective, ammo, pickerMax);
    return effective;
}
window.uiSyncRocketSalvoPicker = uiSyncRocketSalvoPicker;

function uiSetRocketSalvoCount(teamId = null, n, opts) {
    const currentTeam = teamId || uiCurrentTeamId();
    const t = teams[currentTeam];
    if (!t || t.aiEnabled || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed || t.ready) {
        return null;
    }
    const sm = GameContext.stateMachine;
    const next = (sm && typeof sm.setRocketSalvoCount === 'function')
        ? sm.setRocketSalvoCount(currentTeam, n)
        : ((typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.setTeamSalvoCount === 'function')
            ? AirArenaRocket.setTeamSalvoCount(t, n)
            : (t.rocketSalvoCount = n));
    if (!next) return null;
    if (!(opts && opts.silent)) {
        showSMSAlert(`🚀 齊射發數：${next}（剩餘 ${uiRocketSalvoCap(t)} 枚）`, '#ff9966');
    }
    updateDashboardUI(t);
    uiRefreshPreview(t);
    if (window.AirArenaOpsRadial && typeof window.AirArenaOpsRadial.refresh === 'function') {
        try { window.AirArenaOpsRadial.refresh(t); } catch (_) { /* ignore */ }
    }
    return next;
}
window.uiSetRocketSalvoCount = uiSetRocketSalvoCount;

function uiNudgeRocketSalvo(teamId, delta) {
    const currentTeam = teamId || uiCurrentTeamId();
    const t = teams[currentTeam];
    if (!t) return null;
    const ammo = uiRocketSalvoCap(t);
    const cur = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamSalvoCount === 'function')
        ? AirArenaRocket.getTeamSalvoCount(t, ammo > 0 ? ammo : 1)
        : Math.min(3, ammo || 3);
    return uiSetRocketSalvoCount(currentTeam, cur + (Number(delta) || 0), { silent: true });
}
window.uiNudgeRocketSalvo = uiNudgeRocketSalvo;

let _lastRocketFuzeTooltipSig = '';
function uiSyncRocketFuzeTooltips() {
    if (typeof document === 'undefined') return null;
    const tips = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.formatRocketFuzeTooltips === 'function')
        ? CONFIG.formatRocketFuzeTooltips()
        : (() => {
            const vtR = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketVtRadius === 'function')
                ? CONFIG.getRocketVtRadius()
                : ((CONFIG && CONFIG.weapons && CONFIG.weapons.rocket && Number(CONFIG.weapons.rocket.vtRadius)) || 4.5);
            const blastR = (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getRocketBlastRadius === 'function')
                ? CONFIG.getRocketBlastRadius()
                : ((CONFIG && CONFIG.weapons && CONFIG.weapons.rocket && Number(CONFIG.weapons.rocket.blastRadius)) || 6);
            return {
                vtTitle: `對空近發引信（${vtR}m 感應空爆）`,
                impactTitle: `撞擊引信（觸地／建築引爆，${blastR}m 爆震半徑）`,
                smsTitle: `切換火箭引信（VT 對空 ${vtR}m 空爆／IMPACT 對地 ${blastR}m 爆震）`
            };
        })();
    const sig = `${tips.vtTitle}|${tips.impactTitle}|${tips.smsTitle}`;
    const smsBtn = document.getElementById('sms-fuze-btn');
    if (_lastRocketFuzeTooltipSig !== sig || (smsBtn && smsBtn.title !== tips.smsTitle)) {
        _lastRocketFuzeTooltipSig = sig;
        if (smsBtn) smsBtn.title = tips.smsTitle;
        if (typeof document.querySelectorAll === 'function') {
            document.querySelectorAll('.ops-fuze-btn').forEach((btn) => {
                const mode = btn.getAttribute('data-fuze');
                btn.title = mode === 'impact' ? tips.impactTitle : tips.vtTitle;
            });
        }
    }
    return tips;
}
window.uiSyncRocketFuzeTooltips = uiSyncRocketFuzeTooltips;

/** Toggle gun fire / missile launch queue for the active human seat (SMS ENT + LCOS double-tap). */
function uiToggleWeaponFireQueue(teamId = null) {
    const currentTeam = teamId || uiCurrentTeamId();
    const t = teams[currentTeam];
    if (!t || t.aiEnabled || GameContext.isAnimating() || GameContext.isReplayMode() || t.isDestroyed || t.ready) {
        return false;
    }

    if (t.weapon === 'gun') {
        const wasQueued = t.wpnQueued && t.queuedAction === 'gun';
        if (!wasQueued && GameContext.stateMachine.isGunOverheated(currentTeam)) {
            showSMSAlert('🔥 機砲過熱！停火冷卻', '#ff4400');
            updateDashboardUI(t);
            return false;
        }
        const ok = GameContext.stateMachine.toggleGunQueue(currentTeam);
        if (!ok && !wasQueued) {
            showSMSAlert('🔥 機砲過熱！停火冷卻', '#ff4400');
        } else {
            showSMSAlert(wasQueued ? '⚠️ 機砲保險已關閉' : '⚡ 機砲射擊線已通電', wasQueued ? '#aaa' : '#00ff88');
        }
    } else if (t.weapon === 'bomb') {
        const bombArmed = (typeof AirArenaBomb !== 'undefined')
            ? AirArenaBomb.teamBombPylons(t).filter((p) => p.state === 'armed').length
            : 0;
        const wasQueued = t.wpnQueued && t.queuedAction === 'bomb';
        const ok = GameContext.stateMachine.toggleBombQueue
            ? GameContext.stateMachine.toggleBombQueue(currentTeam)
            : false;
        if (!ok && !wasQueued) {
            showSMSAlert(bombArmed > 0 ? '🛑 炸彈無法排程' : '🛑 無炸彈就緒（點掛架或切炸彈模式）', '#ff0055');
        } else {
            showSMSAlert(
                wasQueued ? '⚠️ 炸彈投放已取消' : '💣 炸彈投放已排程 — 執行回合後落下',
                wasQueued ? '#aaa' : '#c8e06a'
            );
        }
    } else if (t.weapon === 'rocket') {
        const pods = (typeof AirArenaRocket !== 'undefined')
            ? AirArenaRocket.teamRocketPylons(t).filter((p) => p.state === 'armed' && AirArenaRocket.ensurePodAmmo(p) > 0)
            : [];
        const wasQueued = t.wpnQueued && t.queuedAction === 'rocket';
        const ok = GameContext.stateMachine.toggleRocketQueue
            ? GameContext.stateMachine.toggleRocketQueue(currentTeam)
            : false;
        const ammo = pods[0] ? AirArenaRocket.ensurePodAmmo(pods[0]) : 0;
        const salvo = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamSalvoCount === 'function')
            ? AirArenaRocket.getTeamSalvoCount(t, ammo)
            : Math.min(3, ammo || 3);
        const fuze = (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.getTeamFuzeMode === 'function')
            ? AirArenaRocket.getTeamFuzeMode(t)
            : (t.rocketFuze === 'impact' ? 'impact' : 'vt');
        const fuzeLabel = fuze === 'impact' ? 'IMPACT 對地' : 'VT 對空';
        if (!ok && !wasQueued) {
            showSMSAlert(pods.length ? '🛑 火箭無法排程' : '🛑 無火箭就緒／彈藥耗盡', '#ff0055');
        } else {
            showSMSAlert(
                wasQueued
                    ? '⚠️ 火箭齊射已取消'
                    : `🚀 火箭齊射已排程 ×${salvo}（${fuzeLabel} · ~1s 間隔）`,
                wasQueued ? '#aaa' : (fuze === 'impact' ? '#ff9966' : '#4dd0e1')
            );
        }
    } else {
        const isFoxPylon = (item) => {
            if (!item || item.state === 'empty') return false;
            const wt = typeof pylonWeaponType === 'function' ? pylonWeaponType(item) : item.weaponType;
            return wt !== 'bomb' && wt !== 'rocket';
        };
        const armedCount = t.pylons ? t.pylons.filter((item) => item.state === 'armed' && isFoxPylon(item)).length : 0;
        const poweringCount = t.pylons ? t.pylons.filter((item) => item.state === 'powering' && isFoxPylon(item)).length : 0;
        const foxTotal = t.pylons ? t.pylons.filter((item) => isFoxPylon(item)).length : 0;
        if (armedCount > 0) {
            const wasQueued = t.wpnQueued && t.queuedAction === 'missile';
            const liveType = typeof pylonWeaponType === 'function'
                ? pylonWeaponType(t.pylons.find((p) => p.state === 'armed' && isFoxPylon(p)))
                : 'fox2';
            const ok = GameContext.stateMachine.toggleMissileQueue(currentTeam);
            if (!wasQueued && !ok) {
                const enemyId = (GameContext.getTargetId && GameContext.getTargetId(currentTeam))
                    || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(currentTeam));
                const enemy = enemyId && teams[enemyId];
                const dist = (t.wrapper && enemy && enemy.wrapper && !enemy.isDestroyed)
                    ? t.wrapper.position.distanceTo(enemy.wrapper.position)
                    : NaN;
                const gate = (typeof describeMissileLaunchRange === 'function')
                    ? describeMissileLaunchRange({ missileType: liveType, distance: dist })
                    : { reason: 'tooFar' };
                const deny = (typeof missileLaunchRangeSms === 'function')
                    ? missileLaunchRangeSms(gate.reason)
                    : (gate.reason === 'tooClose' ? '少於最短射程' : '未進入射程');
                showSMSAlert(deny || '未進入射程', '#ff0055');
            } else {
                const label = liveType === 'fox1' ? 'FOX-1' : 'FOX-2';
                showSMSAlert(
                    wasQueued ? `⚠️ ${label} 發射排程已取消` : `⚡ ${label} 排程鎖定 (${armedCount} 枚)`,
                    wasQueued ? '#aaa' : '#00ffff'
                );
            }
        } else if (poweringCount > 0) {
            showSMSAlert('🛑 尋標頭開機中！', '#ffbb00');
        } else {
            const armedRockets = (typeof AirArenaRocket !== 'undefined')
                ? AirArenaRocket.teamRocketPylons(t).filter((p) => p.state === 'armed' && AirArenaRocket.ensurePodAmmo(p) > 0)
                : [];
            const armedBombs = (typeof AirArenaBomb !== 'undefined')
                ? AirArenaBomb.teamBombPylons(t).filter((p) => p.state === 'armed')
                : [];
            if (armedRockets.length > 0) {
                GameContext.stateMachine.setWeaponMode(currentTeam, 'rocket');
                return uiToggleWeaponFireQueue(currentTeam);
            }
            if (armedBombs.length > 0) {
                GameContext.stateMachine.setWeaponMode(currentTeam, 'bomb');
                return uiToggleWeaponFireQueue(currentTeam);
            }
            const hasA2g = (typeof AirArenaRocket !== 'undefined' && AirArenaRocket.teamRocketPylons(t).length > 0)
                || (typeof AirArenaBomb !== 'undefined' && AirArenaBomb.teamBombPylons(t).length > 0);
            GameContext.stateMachine.clearQueuedAction(currentTeam);
            showSMSAlert(
                (foxTotal === 0 && hasA2g) ? '🛑 請點掛架武裝火箭／炸彈' : '🛑 無掛架就緒',
                '#ff0055'
            );
        }
    }
    updateDashboardUI(t);
    uiRefreshPreview(t);
    return true;
}
window.uiToggleWeaponFireQueue = uiToggleWeaponFireQueue;

// ----------------------------------------------------------------------------
// Event Bus: EnginePhaseChanged (ui.js 結構整理：事件處理邏輯抽成函式)
// ----------------------------------------------------------------------------
function uiNetplayWaitingLine(status) {
    const net = window.AirArenaNetplay;
    if (!net || !net.isActive || !net.isActive() || !net.isEngaged || !net.isEngaged()) return '';
    const s = String(status || (net.getStatus && net.getStatus()) || '');
    if (/等待對手|等待房主|本機已 Ready|已送出指令/.test(s)) return '等對方按交戰開始';
    return '拖黃點轉向，兩邊按交戰開始才會飛';
}
function uiPaintNetplayPlanLine(status) {
    if (typeof GameContext !== 'undefined' && (GameContext.isAnimating() || GameContext.isReplayMode())) return;
    const line = uiNetplayWaitingLine(status);
    if (!line) return;
    const rep = document.getElementById('replay-status');
    if (!rep) return;
    rep.innerText = line;
    rep.style.color = '#ffeb3b';
}

function uiOnEnginePhaseChanged(e) {
    const data = e.detail;
    let dashboard = document.getElementById('ui-dashboard');
    let repStatus = document.getElementById('replay-status');
    let repSlider = document.getElementById('replay-slider');

    switch(data.phase) {
        case 'calculating':
            uiClearAutoAIBattleTimer();
            uiShowComputingOverlay(
                (document.getElementById('compute-lock-sub') && document.getElementById('compute-lock-sub').textContent) ||
                '戰術結算中…'
            );
            if(repStatus) { repStatus.innerText = "狀態: 運算中"; repStatus.style.color = "#ffcc66"; }
            break;
        case 'playing':
            uiClearAutoAIBattleTimer();
            uiHideComputingOverlay();
            // Playback: keep stick panel tucked away regardless of active seat.
            uiSetControlsVisible(false);
            if(repStatus) { repStatus.innerText = "狀態: 播放中"; repStatus.style.color = "#aaa"; }
            if(repSlider) { 
                repSlider.min = 1; 
                repSlider.max = data.maxLog + 0.99; 
                repSlider.step = 0.01; 
                repSlider.disabled = false; 
            }
            break;
        case 'planning':
            uiHideComputingOverlay();
            if (window.AirArenaRadioHud && AirArenaRadioHud.hide) AirArenaRadioHud.hide();
            if(dashboard) { dashboard.style.pointerEvents = 'auto'; dashboard.style.opacity = '1.0'; }
            if (data.wreckFall) {
                // Wreck auto-turn is owned by combat.scheduleWreckFallTurn — never also schedule AI.
                uiClearAutoAIBattleTimer();
                if(repStatus) { repStatus.innerText = "狀態: 殘骸墜落中"; repStatus.style.color = "#ff9800"; }
                uiShowPhaseBanner(`ROUND ${data.turn}<br><span style="font-size: 20px; color: #eee; letter-spacing: 4px; text-shadow: 2px 2px 4px #000;">殘骸墜落</span>`);
                if (typeof uiForceHumanControlView === 'function') uiForceHumanControlView();
                else uiSyncSelectionChrome(uiCurrentTeamId());
                break;
            }
            if(repStatus) { repStatus.innerText = "狀態: 戰術規劃中"; repStatus.style.color = "#aaa"; }
            const netPlan = uiNetplayWaitingLine();
            if (netPlan) {
                if (repStatus) {
                    repStatus.innerText = netPlan;
                    repStatus.style.color = '#ffeb3b';
                }
                uiShowPhaseBanner(`ROUND ${data.turn}<br><span style="font-size: 20px; color: #eee; letter-spacing: 4px; text-shadow: 2px 2px 4px #000;">${netPlan}</span>`);
            } else {
                uiShowPhaseBanner(`ROUND ${data.turn}<br><span style="font-size: 20px; color: #eee; letter-spacing: 4px; text-shadow: 2px 2px 4px #000;">戰術規劃階段</span>`);
            }
            if (typeof uiForceHumanControlView === 'function') uiForceHumanControlView();
            else uiSyncSelectionChrome(uiCurrentTeamId());
            if (uiAreBothTeamsAI()) {
                uiScheduleBothAITurn();
            } else {
                uiClearAutoAIBattleTimer();
            }
            break;
        case 'game_over':
            uiClearAutoAIBattleTimer();
            uiHideComputingOverlay();
            if (window.AirArenaCombatAudio && typeof window.AirArenaCombatAudio.stopAll === 'function') {
                window.AirArenaCombatAudio.stopAll();
            }
            if (window.AirArenaRadioHud && AirArenaRadioHud.hide) AirArenaRadioHud.hide();
            if (window.AirArenaMultiView && typeof window.AirArenaMultiView.collapseForHumanPlanning === 'function') {
                window.AirArenaMultiView.collapseForHumanPlanning();
            }
            if(dashboard) { dashboard.style.pointerEvents = 'auto'; dashboard.style.opacity = '1.0'; }
            if(repStatus) { repStatus.innerText = `狀態: 戰鬥結束 - ${data.winner || ''}`; repStatus.style.color = "#ffeb3b"; }
            if(repSlider) {
                repSlider.min = 1;
                repSlider.max = (typeof battleLog !== 'undefined' ? (battleLog.length + 0.99) : 1.99);
                repSlider.step = 0.01;
                repSlider.disabled = false;
            }
            const assetSub = (data.assetLoss && data.assetLoss.detailLine)
                ? `<br><span style="font-size: 15px; color: #cbd5e1; letter-spacing: 0.5px;">${data.assetLoss.detailLine}</span>`
                : '';
            uiShowPhaseBanner(`<span style="font-size: 40px; color: #ffeb3b; text-shadow: 2px 2px 10px #ff0000;">ENGAGEMENT OVER</span><br><span style="font-size: 24px; color: #fff;">${data.winner || 'RESULT UNKNOWN'}</span>${assetSub}`, true);
            showSMSAlert(`戰鬥結束：${data.winner || 'RESULT UNKNOWN'}`, '#ffeb3b');
            break;
    }
    uiRefreshAIDebugPanel();
}

window.addEventListener('EnginePhaseChanged', uiOnEnginePhaseChanged);

window.AirArenaAIDebug = {
    buildSnapshot(teamId) {
        return uiBuildAIDebugSnapshot(teamId || uiAIDebugExpandedTeam);
    },
    formatText(teamId) {
        return uiFormatAIDebugText(teamId || uiAIDebugExpandedTeam);
    },
    buildRoster() {
        return uiBuildAIRosterSnapshot();
    },
    formatRosterText() {
        return uiFormatAIRosterText();
    },
    exportAll() {
        return uiExportAllAIDebug();
    },
    copy(teamId) {
        if (teamId) uiAIDebugExpandedTeam = teamId;
        return uiCopyAIDebugSnapshot();
    },
    download(teamId) {
        if (teamId) uiAIDebugExpandedTeam = teamId;
        uiDownloadAIDebugSnapshot();
    },
    startRecording(teamId) {
        const t = uiGetAIDebugTeam(teamId || uiAIDebugExpandedTeam);
        if (!t) return false;
        t.aiDebugRecording = true;
        if (!Array.isArray(t.aiDebugTrace)) t.aiDebugTrace = [];
        uiRefreshAIDebugRecordControls();
        return true;
    },
    stopRecording(teamId) {
        const t = uiGetAIDebugTeam(teamId || uiAIDebugExpandedTeam);
        if (!t) return false;
        t.aiDebugRecording = false;
        uiRefreshAIDebugRecordControls();
        return true;
    },
    downloadTrace(teamId) {
        if (teamId) uiAIDebugExpandedTeam = teamId;
        uiDownloadAIDebugTrace();
    },
    getTrace(teamId) {
        const t = uiGetAIDebugTeam(teamId || uiAIDebugExpandedTeam);
        return t && Array.isArray(t.aiDebugTrace) ? t.aiDebugTrace.slice() : [];
    },
    getDecisionTrail(teamId) {
        return uiGetAIDecisionTrail(teamId || uiAIDebugExpandedTeam);
    },
    trailMax: AI_DECISION_TRAIL_MAX
};


// ============================================================================
// Base Flags (Capture-the-Flag) + Runway Landing Assist + Rearm Modal UI
// ============================================================================
(function initBaseFlagsUi() {
    let rearmTargetTeamId = null;
    const REARM_PRESETS = {
        standard: ['fox1', 'fox2', 'fox2', 'fox1'],
        'fox2-priority': ['fox2', 'fox2', 'fox2', 'fox2'],
        'fox1-priority': ['fox1', 'fox1', 'fox1', 'fox1'],
        'fox2-rocket': ['rocket', 'fox2', 'fox2', 'rocket'],
        strike: ['bomb', 'fox2', 'fox2', 'rocket']
    };

    function renderFlagPips(alive, total) {
        const n = Math.max(0, Number(total) || 3);
        const a = Math.max(0, Math.min(n, Number(alive) || 0));
        let html = '';
        for (let i = 0; i < n; i++) {
            html += `<span class="flag-pip${i < a ? '' : ' is-dead'}">⚑</span>`;
        }
        return html;
    }

    function updateBaseFlagsHud() {
        const hud = document.getElementById('base-flags-hud');
        const landBtn = document.getElementById('btn-land-takeoff');
        const rearmBtn = document.getElementById('btn-open-rearm');
        const isCtf = (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.isBaseFlagsMode && AirArenaBaseFlags.isBaseFlagsMode());
        if (hud) {
            hud.hidden = !isCtf;
            if (isCtf && typeof AirArenaGroundTargets !== 'undefined' && typeof AirArenaGroundTargets.list === 'function') {
                const counts = AirArenaBaseFlags.countFlagsByFaction(AirArenaGroundTargets.list({ includeDestroyed: true }));
                const rEl = document.getElementById('flags-red-pips');
                const bEl = document.getElementById('flags-blue-pips');
                const tEl = document.getElementById('flags-turn-cap');
                if (rEl) rEl.innerHTML = renderFlagPips(counts.redAlive, counts.redTotal || 3);
                if (bEl) bEl.innerHTML = renderFlagPips(counts.blueAlive, counts.blueTotal || 3);
                if (tEl) {
                    const turnNow = (typeof GameContext !== 'undefined' && GameContext.state && Number(GameContext.state.currentTurn)) || 1;
                    const maxT = AirArenaBaseFlags.BASE_FLAGS_MAX_TURNS || 300;
                    tEl.textContent = `T${turnNow}/${maxT}`;
                }
            }
        }

        const activeId = (typeof GameContext !== 'undefined' && GameContext.getActiveTeamId)
            ? GameContext.getActiveTeamId()
            : (typeof window.tAct !== 'undefined' ? window.tAct : 'red');
        const team = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(activeId) : null;
        if (!landBtn || !rearmBtn) return;

        if (!isCtf || !team || team.isDestroyed || team.aiEnabled || !team.wrapper) {
            landBtn.hidden = true;
            rearmBtn.hidden = true;
            return;
        }

        if (team.landed) {
            landBtn.hidden = false;
            landBtn.textContent = '🛫 準備起飛';
            landBtn.classList.remove('is-armed');
            rearmBtn.hidden = false;
            return;
        }

        rearmBtn.hidden = true;
        const gts = (typeof AirArenaGroundTargets !== 'undefined' && AirArenaGroundTargets.list) ? AirArenaGroundTargets.list() : [];
        const fac = AirArenaBaseFlags.teamFaction(activeId);
        const near = AirArenaBaseFlags.findNearestFriendlyCheckpoint(team.wrapper.position, fac, gts);
        const alt = Number(team.wrapper.position.y) || 0;
        const canOfferLanding = !!(near && near.distXZ <= AirArenaBaseFlags.LANDING_CONFIG.assistRange && alt <= AirArenaBaseFlags.LANDING_CONFIG.assistMaxAlt);
        landBtn.hidden = !canOfferLanding;
        if (canOfferLanding) {
            landBtn.textContent = team.landingArmed ? `🛬 降落進場中 (${Math.round(near.distXZ)}m)` : `🛬 降落輔助 (${Math.round(near.distXZ)}m)`;
            landBtn.classList.toggle('is-armed', !!team.landingArmed);
        }
    }

    function openRearmModal(teamId) {
        const modal = document.getElementById('rearm-modal');
        if (!modal) return;
        const team = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(teamId) : null;
        if (!team || team.isDestroyed) return;
        rearmTargetTeamId = teamId;

        const titleEl = document.getElementById('rearm-modal-title');
        if (titleEl) {
            titleEl.textContent = `🛬 ${String(teamId).toUpperCase()} 跑道檢查點補給`;
        }
        const pylons = Array.isArray(team.pylons) ? team.pylons : [];
        for (let i = 1; i <= 4; i++) {
            const sel = document.getElementById(`rearm-pylon-${i}`);
            if (!sel) continue;
            const wt = (pylons[i - 1] && pylons[i - 1].weaponType) || 'fox2';
            sel.value = (wt === 'fox1' || wt === 'fox2' || wt === 'rocket' || wt === 'bomb' || wt === 'empty') ? wt : 'fox2';
        }
        modal.hidden = false;
    }

    function closeRearmModal() {
        const modal = document.getElementById('rearm-modal');
        if (modal) modal.hidden = true;
        rearmTargetTeamId = null;
    }

    function applyRearmSelection(prepareTakeoff) {
        const id = rearmTargetTeamId || (GameContext && GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
        const team = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(id) : null;
        if (!team) { closeRearmModal(); return; }
        const chosen = [1, 2, 3, 4].map((i) => {
            const sel = document.getElementById(`rearm-pylon-${i}`);
            return sel ? sel.value : 'fox2';
        });
        if (typeof AirArenaBaseFlags !== 'undefined' && AirArenaBaseFlags.rearmTeamPylons) {
            AirArenaBaseFlags.rearmTeamPylons(team, chosen);
        }
        if (typeof rebuildAircraftPylons === 'function') {
            try { rebuildAircraftPylons(team); } catch (_) { /* ignore */ }
        }
        if (prepareTakeoff) {
            if (typeof GameContext !== 'undefined' && GameContext.stateMachine) {
                if (typeof GameContext.stateMachine.setThrottle === 'function') GameContext.stateMachine.setThrottle(id, 4);
                if (typeof GameContext.stateMachine.setJoystickInput === 'function') GameContext.stateMachine.setJoystickInput(id, 0, 0.28);
            } else {
                team.throttle = 4; team.joyX = 0; team.joyY = 0.28; team.roll = 0;
            }
        } else {
            if (typeof GameContext !== 'undefined' && GameContext.stateMachine) {
                if (typeof GameContext.stateMachine.setThrottle === 'function') GameContext.stateMachine.setThrottle(id, 1);
                if (typeof GameContext.stateMachine.setJoystickInput === 'function') GameContext.stateMachine.setJoystickInput(id, 0, 0);
            } else {
                team.throttle = 1; team.joyX = 0; team.joyY = 0; team.roll = 0;
            }
        }
        if (typeof uiRefreshPreview === 'function') {
            try { uiRefreshPreview(team); } catch (_) { /* ignore */ }
        }
        if (typeof updateHUD === 'function') {
            try { updateHUD(); } catch (_) { /* ignore */ }
        }
        if (typeof showSMSAlert === 'function') {
            showSMSAlert(
                prepareTakeoff
                    ? `🔧 ${String(id).toUpperCase()} 武裝補給完成 — 油門已推至 MIL，點擊「交戰開始」起飛！`
                    : `🔧 ${String(id).toUpperCase()} 武裝補給完成（留在跑道待機）`,
                '#4ade80'
            );
        }
        closeRearmModal();
        updateBaseFlagsHud();
    }

    function bindEvents() {
        document.querySelectorAll('.match-rule-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const rule = btn.getAttribute('data-game-rule') === 'base-flags' ? 'base-flags' : 'standard';
                document.querySelectorAll('.match-rule-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
                if (typeof uiMatchSetupState !== 'undefined') {
                    uiMatchSetupState.gameRule = rule;
                    if (rule === 'base-flags') uiMatchSetupState.mapId = 'nyc_theater';
                }
                const hint = document.getElementById('match-rule-hint');
                if (hint) {
                    hint.textContent = rule === 'base-flags'
                        ? '⚑ 搶旗攻防：限定紐約雙基地地圖，雙方在己方基地上空出生，跑道兩端與中段共 3 面旗幟；降落任一己方旗幟即可重選與補給武器，己方 3 旗全毀即戰敗！'
                        : '標準空戰：擊墜敵方全部戰機獲勝。切換「搶旗攻防」可在己方基地上空出生、降落跑道 3 檢查點重選補給武器，3 旗全毀則戰敗。';
                }
                if (typeof uiRefreshMapSelect === 'function') {
                    uiRefreshMapSelect();
                }
            });
        });

        const landBtn = document.getElementById('btn-land-takeoff');
        if (landBtn) {
            landBtn.addEventListener('click', () => {
                const id = (GameContext && GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || window.tAct || 'red';
                const team = GameContext && GameContext.getTeam && GameContext.getTeam(id);
                if (!team || team.isDestroyed || !team.wrapper) return;
                if (team.landed) {
                    if (GameContext.stateMachine && GameContext.stateMachine.setThrottle) {
                        GameContext.stateMachine.setThrottle(id, 4);
                        GameContext.stateMachine.setJoystickInput(id, 0, 0.28);
                    }
                    if (typeof uiRefreshPreview === 'function') uiRefreshPreview(team);
                    if (typeof showSMSAlert === 'function') showSMSAlert('🛫 已設定起飛油門與仰角，按「交戰開始」升空！', '#4ade80');
                    updateBaseFlagsHud();
                    return;
                }
                const gts = (typeof AirArenaGroundTargets !== 'undefined' && AirArenaGroundTargets.list) ? AirArenaGroundTargets.list() : [];
                const fac = AirArenaBaseFlags.teamFaction(id);
                const near = AirArenaBaseFlags.findNearestFriendlyCheckpoint(team.wrapper.position, fac, gts);
                if (!near) return;
                team.landingArmed = !team.landingArmed;
                if (team.landingArmed) {
                    const q = (team.wrapper.userData && team.wrapper.userData.logicalQuat) || team.wrapper.quaternion;
                    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
                    const stick = AirArenaBaseFlags.computeLandingAssistStick(team.wrapper.position, fwd, near.checkpoint);
                    if (stick && GameContext.stateMachine) {
                        if (typeof GameContext.stateMachine.setThrottle === 'function') GameContext.stateMachine.setThrottle(id, stick.throttle);
                        if (typeof GameContext.stateMachine.setJoystickInput === 'function') GameContext.stateMachine.setJoystickInput(id, stick.joyX, stick.joyY);
                    }
                    if (typeof uiRefreshPreview === 'function') uiRefreshPreview(team);
                    if (typeof showSMSAlert === 'function') {
                        showSMSAlert(`🛬 降落輔助已啟動 → 對準「${near.checkpoint.name}」進場`, '#38bdf8');
                    }
                }
                updateBaseFlagsHud();
            });
        }

        const openRearmBtn = document.getElementById('btn-open-rearm');
        if (openRearmBtn) {
            openRearmBtn.addEventListener('click', () => {
                const id = (GameContext && GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || window.tAct || 'red';
                openRearmModal(id);
            });
        }

        const closeBtn = document.getElementById('btn-rearm-close');
        if (closeBtn) closeBtn.addEventListener('click', closeRearmModal);

        document.querySelectorAll('.rearm-preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.getAttribute('data-rearm-preset');
                const arr = REARM_PRESETS[key];
                if (!arr) return;
                for (let i = 1; i <= 4; i++) {
                    const sel = document.getElementById(`rearm-pylon-${i}`);
                    if (sel) sel.value = arr[i - 1];
                }
            });
        });

        const takeoffBtn = document.getElementById('btn-rearm-takeoff');
        if (takeoffBtn) takeoffBtn.addEventListener('click', () => applyRearmSelection(true));
        const parkBtn = document.getElementById('btn-rearm-park');
        if (parkBtn) parkBtn.addEventListener('click', () => applyRearmSelection(false));

        window.addEventListener('EnginePhaseChanged', (ev) => {
            if (!ev || !ev.detail || ev.detail.phase === 'planning' || ev.detail.phase === 'game_over') {
                // Keep landing glide-slope active across planning turns until touchdown
                if (ev && ev.detail && ev.detail.phase === 'planning') {
                    setTimeout(() => {
                        if (typeof GameContext !== 'undefined' && GameContext.getActiveTeamId) {
                            const aid = GameContext.getActiveTeamId();
                            const at = GameContext.getTeam && GameContext.getTeam(aid);
                            if (at && at.landingArmed && !at.landed && !at.isDestroyed && !at.aiEnabled && at.wrapper && typeof AirArenaBaseFlags !== 'undefined') {
                                const gts = (typeof AirArenaGroundTargets !== 'undefined' && AirArenaGroundTargets.list) ? AirArenaGroundTargets.list() : [];
                                const near = AirArenaBaseFlags.findNearestFriendlyCheckpoint(at.wrapper.position, AirArenaBaseFlags.teamFaction(aid), gts);
                                if (near && near.distXZ <= AirArenaBaseFlags.LANDING_CONFIG.assistRange) {
                                    const q = (at.wrapper.userData && at.wrapper.userData.logicalQuat) || at.wrapper.quaternion;
                                    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
                                    const stick = AirArenaBaseFlags.computeLandingAssistStick(at.wrapper.position, fwd, near.checkpoint);
                                    if (stick && GameContext.stateMachine) {
                                        if (typeof GameContext.stateMachine.setThrottle === 'function') GameContext.stateMachine.setThrottle(aid, stick.throttle);
                                        if (typeof GameContext.stateMachine.setJoystickInput === 'function') GameContext.stateMachine.setJoystickInput(aid, stick.joyX, stick.joyY);
                                    }
                                    if (typeof uiRefreshPreview === 'function') uiRefreshPreview(at);
                                } else {
                                    at.landingArmed = false;
                                }
                            }
                        }
                        updateBaseFlagsHud();
                    }, 40);
                } else {
                    updateBaseFlagsHud();
                }
            }
        });
    }

    window.uiUpdateBaseFlagsHud = updateBaseFlagsHud;
    window.uiOpenRearmModal = openRearmModal;
    window.uiCloseRearmModal = closeRearmModal;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindEvents);
    } else {
        bindEvents();
    }
})();
