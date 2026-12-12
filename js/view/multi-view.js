// ============================================================================
// multi-view.js - Team chase-cam panes (toggle via seat buttons; auto-close on crash)
// ============================================================================
(function initAirArenaMultiView(root) {
    const MAX_PANES = 4;
    const camerasByTeam = Object.create(null);

    /** Live split pane camera archetypes (not ACMI director). */
    const PANE_CAM_MODES = ['auto', 'chase', 'chase_cinematic', 'over_shoulder', 'flyby_hero'];
    const PANE_CAM_LABELS = {
        auto: '隨機',
        chase: '尾隨',
        chase_cinematic: '尾隨（電影）',
        over_shoulder: '越肩',
        flyby_hero: '機側'
    };
    const PANE_CAM_AUTO_POOL = ['chase_cinematic', 'over_shoulder', 'flyby_hero'];
    /** Random (auto) keeps one effective angle for this many combat turns. */
    const PANE_CAM_AUTO_HOLD_MIN = 4;
    const PANE_CAM_AUTO_HOLD_MAX = 7;

    const _paneFwd = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneRight = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneCam = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneTgt = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneAim = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneAxis = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _paneSide = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    /** Which pane's local cam menu is open (null = none). */
    let _openPaneCamId = null;
    let _camControlsBound = false;
    let _camControlsSig = '';

    function state() {
        return (typeof GameContext !== 'undefined' && GameContext.state) ? GameContext.state : null;
    }

    function ensureState() {
        const st = state();
        if (!st) return null;
        if (!Array.isArray(st.viewPaneIds)) st.viewPaneIds = [];
        if (!Array.isArray(st.viewPaneIdsSaved)) {
            st.viewPaneIdsSaved = st.viewPaneIds.slice();
        }
        if (!st.viewPaneCamModes || typeof st.viewPaneCamModes !== 'object') {
            st.viewPaneCamModes = Object.create(null);
        }
        if (!st.viewPaneCamAutoPick || typeof st.viewPaneCamAutoPick !== 'object') {
            st.viewPaneCamAutoPick = Object.create(null);
        }
        if (!st.viewPaneCamAutoHold || typeof st.viewPaneCamAutoHold !== 'object') {
            st.viewPaneCamAutoHold = Object.create(null);
        }
        return st;
    }

    function normalizePaneCamMode(mode) {
        const m = String(mode || 'chase');
        return PANE_CAM_MODES.indexOf(m) >= 0 ? m : 'chase';
    }

    function rollAutoHoldTurns() {
        const span = PANE_CAM_AUTO_HOLD_MAX - PANE_CAM_AUTO_HOLD_MIN + 1;
        return PANE_CAM_AUTO_HOLD_MIN + Math.floor(Math.random() * span);
    }

    function pickAutoPaneCam(prev) {
        if (PANE_CAM_AUTO_POOL.length <= 1) return PANE_CAM_AUTO_POOL[0] || 'chase_cinematic';
        let next = PANE_CAM_AUTO_POOL[Math.floor(Math.random() * PANE_CAM_AUTO_POOL.length)];
        // Prefer a different angle when rotating after a hold.
        if (prev && PANE_CAM_AUTO_POOL.indexOf(prev) >= 0 && PANE_CAM_AUTO_POOL.length > 1) {
            let guard = 0;
            while (next === prev && guard < 6) {
                next = PANE_CAM_AUTO_POOL[Math.floor(Math.random() * PANE_CAM_AUTO_POOL.length)];
                guard += 1;
            }
        }
        return next;
    }

    function getPaneCamMode(teamId) {
        const st = ensureState();
        if (!st || !teamId) return 'chase';
        return normalizePaneCamMode(st.viewPaneCamModes[teamId]);
    }

    function getPaneCamAutoHold(teamId) {
        const st = ensureState();
        if (!st || !teamId) return 0;
        const n = Number(st.viewPaneCamAutoHold[teamId]);
        return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    }

    function setPaneCamMode(teamId, mode) {
        const st = ensureState();
        if (!st || !teamId) return 'chase';
        const next = normalizePaneCamMode(mode);
        st.viewPaneCamModes[teamId] = next;
        if (next === 'auto') {
            st.viewPaneCamAutoPick[teamId] = pickAutoPaneCam(st.viewPaneCamAutoPick[teamId]);
            st.viewPaneCamAutoHold[teamId] = rollAutoHoldTurns();
        } else {
            delete st.viewPaneCamAutoHold[teamId];
        }
        syncOverlayLabels();
        syncCamControls(true);
        return next;
    }

    function cyclePaneCamMode(teamId) {
        const cur = getPaneCamMode(teamId);
        const idx = PANE_CAM_MODES.indexOf(cur);
        const next = PANE_CAM_MODES[(idx + 1) % PANE_CAM_MODES.length];
        return setPaneCamMode(teamId, next);
    }

    function resolveEffectivePaneCamMode(teamId) {
        const mode = getPaneCamMode(teamId);
        if (mode !== 'auto') return mode;
        const st = ensureState();
        if (!st) return 'chase_cinematic';
        let pick = st.viewPaneCamAutoPick[teamId];
        if (PANE_CAM_AUTO_POOL.indexOf(pick) < 0) {
            pick = pickAutoPaneCam(null);
            st.viewPaneCamAutoPick[teamId] = pick;
            if (!(Number(st.viewPaneCamAutoHold[teamId]) > 0)) {
                st.viewPaneCamAutoHold[teamId] = rollAutoHoldTurns();
            }
        }
        return pick;
    }

    /**
     * Tick auto (random) pane cameras once per combat turn.
     * Effective angle holds for 4–7 turns, then rotates.
     */
    function rerollAutoPaneCameras() {
        const st = ensureState();
        if (!st) return;
        const ids = getOpenIds();
        let changed = false;
        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            if (getPaneCamMode(id) !== 'auto') continue;
            let hold = Number(st.viewPaneCamAutoHold[id]);
            if (!Number.isFinite(hold) || hold <= 0) {
                // First tick or missing hold: seed without forcing a new angle yet.
                if (PANE_CAM_AUTO_POOL.indexOf(st.viewPaneCamAutoPick[id]) < 0) {
                    st.viewPaneCamAutoPick[id] = pickAutoPaneCam(null);
                    changed = true;
                }
                st.viewPaneCamAutoHold[id] = rollAutoHoldTurns();
                continue;
            }
            hold -= 1;
            if (hold <= 0) {
                const prev = st.viewPaneCamAutoPick[id];
                st.viewPaneCamAutoPick[id] = pickAutoPaneCam(prev);
                st.viewPaneCamAutoHold[id] = rollAutoHoldTurns();
                changed = true;
            } else {
                st.viewPaneCamAutoHold[id] = hold;
            }
        }
        if (changed) syncCamControls(true);
        else syncCamControls(false);
    }

    function paneCamLabel(mode) {
        const m = normalizePaneCamMode(mode);
        return PANE_CAM_LABELS[m] || m;
    }

    function paneCamBtnText(teamId) {
        const mode = getPaneCamMode(teamId);
        if (mode === 'auto') {
            return `鏡頭·${paneCamLabel(mode)}→${paneCamLabel(resolveEffectivePaneCamMode(teamId))}`;
        }
        return `鏡頭·${paneCamLabel(mode)}`;
    }

    function liveTeam(teamId) {
        if (typeof GameContext === 'undefined' || !GameContext.getTeam) return null;
        const t = GameContext.getTeam(teamId);
        if (!t || !t.wrapper || t.matchActive === false) return null;
        if (t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0)) return null;
        if (t.wreckPhase === 'falling' || t.wreckPhase === 'gone') return null;
        return t;
    }

    function hasHumanPlayer() {
        if (typeof GameContext === 'undefined' || !GameContext.getTeam) return false;
        const ids = (GameContext.getLivingTeamIds && GameContext.getLivingTeamIds())
            || (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds())
            || [];
        for (let i = 0; i < ids.length; i++) {
            const t = GameContext.getTeam(ids[i]);
            if (t && !t.aiEnabled && !t.isDestroyed && t.matchActive !== false) return true;
        }
        return false;
    }

    /** Human planning: live chase is single-seat; split only during combat anim / replay. */
    function shouldHoldSplitForHuman() {
        if (!hasHumanPlayer()) return false;
        if (typeof GameContext === 'undefined') return false;
        if (GameContext.isReplayMode && GameContext.isReplayMode()) return false;
        if (GameContext.isAnimating && GameContext.isAnimating()) return false;
        return true;
    }

    function getSavedIds() {
        const st = ensureState();
        if (!st) return [];
        return (st.viewPaneIdsSaved || []).filter((id) => !!liveTeam(id));
    }

    function maxAllowedPanes() {
        if (root.AirArenaLayeredClouds
            && typeof root.AirArenaLayeredClouds.shouldDisableSplit === 'function'
            && root.AirArenaLayeredClouds.shouldDisableSplit()) {
            return 1;
        }
        return MAX_PANES;
    }

    function setSavedIds(ids) {
        const st = ensureState();
        if (!st) return [];
        const cap = maxAllowedPanes();
        const next = [];
        const seen = Object.create(null);
        (ids || []).forEach((id) => {
            if (!id || seen[id] || !liveTeam(id)) return;
            if (next.length >= cap) return;
            seen[id] = 1;
            next.push(id);
        });
        st.viewPaneIdsSaved = next;
        return next;
    }

    function syncSavedFromLive() {
        const live = getOpenIds();
        if (live.length > 1) setSavedIds(live);
        else if (live.length === 1 && getSavedIds().length <= 1) setSavedIds(live);
        return getSavedIds();
    }

    function preferredPlayerId() {
        const active = GameContext.getActiveTeamId && GameContext.getActiveTeamId();
        if (active && liveTeam(active)) {
            const t = GameContext.getTeam(active);
            if (t && !t.aiEnabled) return active;
        }
        const ids = (GameContext.getLivingTeamIds && GameContext.getLivingTeamIds())
            || (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds())
            || [];
        for (let i = 0; i < ids.length; i++) {
            const t = GameContext.getTeam(ids[i]);
            if (t && !t.aiEnabled && liveTeam(ids[i])) return ids[i];
        }
        if (active && liveTeam(active)) return active;
        for (let i = 0; i < ids.length; i++) {
            if (liveTeam(ids[i])) return ids[i];
        }
        return 'red';
    }

    function getOpenIds() {
        const st = ensureState();
        if (!st) return [];
        return st.viewPaneIds.filter((id) => !!liveTeam(id));
    }

    /** Live split (2+ chase panes). Saved combat layout during human planning does not count. */
    function isSplit() {
        return getOpenIds().length > 1;
    }

    function hideSplitExclusiveScene() {
        if (window.ghostWrapper) window.ghostWrapper.visible = false;
        if (window.ghostBeam) window.ghostBeam.visible = false;
        if (typeof trajectoryMeshes !== 'undefined' && trajectoryMeshes) {
            Object.keys(trajectoryMeshes).forEach((id) => {
                if (trajectoryMeshes[id]) trajectoryMeshes[id].visible = false;
            });
        }
    }

    function hideSplitExclusiveDom() {
        const pipper = document.getElementById('lcos-pipper');
        if (pipper) pipper.style.display = 'none';
        const ghostHud = document.getElementById('ghost-hud');
        if (ghostHud) ghostHud.style.display = 'none';
        const ghostLabel = document.getElementById('alt-label-ghost');
        if (ghostLabel) ghostLabel.style.display = 'none';
        const shield = document.getElementById('lcos-drag-shield');
        if (shield) shield.style.display = 'none';
        const dynamicHud = document.getElementById('dynamic-hud');
        if (dynamicHud) dynamicHud.style.display = 'none';
        const fox1Ring = document.getElementById('fox1-hit-ring');
        if (fox1Ring) fox1Ring.style.display = 'none';
        const fox1Boxes = document.getElementById('fox1-missile-boxes');
        if (fox1Boxes) fox1Boxes.innerHTML = '';
        const lockLabel = document.getElementById('hud-tgt-lock');
        if (lockLabel) {
            lockLabel.classList.remove('is-on');
            lockLabel.hidden = true;
        }
        ((GameContext.getRosterIds && GameContext.getRosterIds()) || ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4']).forEach((id) => {
            const alt = document.getElementById(`alt-label-${id}`);
            if (alt) alt.style.display = 'none';
        });
        if (typeof updateMissileSeekerBrackets === 'function') {
            updateMissileSeekerBrackets({ visible: false });
        }
        if (typeof updateLcosGunHeatRing === 'function') {
            updateLcosGunHeatRing(null, 50, 50, 37.4, false);
        }
        window.isDraggingLcosRing = false;
    }

    let _wasSplit = false;
    function restorePlanningOverlays() {
        if (typeof GameContext === 'undefined') return;
        if (GameContext.isAnimating && GameContext.isAnimating()) return;
        if (GameContext.isReplayMode && GameContext.isReplayMode()) return;
        const id = GameContext.getActiveTeamId && GameContext.getActiveTeamId();
        const t = id && GameContext.getTeam && GameContext.getTeam(id);
        if (t && typeof window.updateTacticalPreview === 'function') {
            window.updateTacticalPreview(t);
        }
    }

    /** Hide aiming ring / ghost plane / planned path so every chase pane shows the same scene. */
    function applySplitOverlayPolicy() {
        const split = isSplit();
        if (document.body) document.body.classList.toggle('is-split-panes', split);
        if (split) {
            hideSplitExclusiveScene();
            hideSplitExclusiveDom();
        } else if (_wasSplit) {
            restorePlanningOverlays();
        }
        _wasSplit = split;
        return split;
    }

    function isOpen(teamId) {
        if (!liveTeam(teamId)) return false;
        // While human planning holds split, seat chrome reflects remembered combat layout.
        if (shouldHoldSplitForHuman()) {
            return getSavedIds().indexOf(teamId) >= 0;
        }
        const st = ensureState();
        return !!(st && st.viewPaneIds.indexOf(teamId) >= 0);
    }

    function getOrCreateCamera(teamId) {
        if (typeof THREE === 'undefined') return null;
        if (camerasByTeam[teamId]) return camerasByTeam[teamId];
        const farPlane = (root.AirArenaLayeredClouds
            && typeof root.AirArenaLayeredClouds.isEnabled === 'function'
            && root.AirArenaLayeredClouds.isEnabled()) ? 2500 : 1000;
        const cam = new THREE.PerspectiveCamera(60, 1, 0.1, farPlane);
        cam.position.set(10, 28.5, -40);
        camerasByTeam[teamId] = cam;
        return cam;
    }

    function setOpenIds(ids) {
        const st = ensureState();
        if (!st) return [];
        const cap = maxAllowedPanes();
        const next = [];
        const seen = Object.create(null);
        (ids || []).forEach((id) => {
            if (!id || seen[id] || !liveTeam(id)) return;
            if (next.length >= cap) return;
            seen[id] = 1;
            next.push(id);
        });
        st.viewPaneIds = next;
        return next;
    }

    function open(teamId) {
        if (!liveTeam(teamId)) return getOpenIds();
        if (maxAllowedPanes() <= 1) {
            setOpenIds([teamId]);
            setSavedIds([teamId]);
            applySplitOverlayPolicy();
            return getOpenIds();
        }
        // Human planning: selecting a seat focuses that chase only (split remembered separately).
        if (shouldHoldSplitForHuman()) {
            setOpenIds([teamId]);
            return getOpenIds();
        }
        const st = ensureState();
        if (!st) return [];
        if (st.viewPaneIds.indexOf(teamId) < 0) {
            if (st.viewPaneIds.length >= MAX_PANES) {
                // Drop oldest non-active pane when full.
                const active = GameContext.getActiveTeamId && GameContext.getActiveTeamId();
                const dropIdx = st.viewPaneIds.findIndex((id) => id !== active);
                if (dropIdx >= 0) st.viewPaneIds.splice(dropIdx, 1);
                else if (st.viewPaneIds.length) st.viewPaneIds.shift();
            }
            st.viewPaneIds.push(teamId);
        }
        syncSavedFromLive();
        applySplitOverlayPolicy();
        return getOpenIds();
    }

    function close(teamId) {
        const st = ensureState();
        if (!st) return [];
        st.viewPaneIds = st.viewPaneIds.filter((id) => id !== teamId);
        if (shouldHoldSplitForHuman()) {
            setSavedIds(getSavedIds().filter((id) => id !== teamId));
        } else {
            syncSavedFromLive();
        }
        applySplitOverlayPolicy();
        return getOpenIds();
    }

    function pruneDestroyed() {
        const st = ensureState();
        if (!st) return [];
        setSavedIds(st.viewPaneIdsSaved || []);
        const before = st.viewPaneIds.slice();
        const next = setOpenIds(before);
        if (next.length === 0) {
            const active = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
            if (liveTeam(active)) {
                if (shouldHoldSplitForHuman()) setOpenIds([active]);
                else open(active);
            } else {
                const ids = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || [];
                for (let i = 0; i < ids.length; i++) {
                    if (liveTeam(ids[i])) {
                        if (shouldHoldSplitForHuman()) setOpenIds([ids[i]]);
                        else open(ids[i]);
                        break;
                    }
                }
            }
        }
        // If active seat crashed, hand control to another open (or living) seat.
        const activeId = GameContext.getActiveTeamId && GameContext.getActiveTeamId();
        if (activeId && !liveTeam(activeId)) {
            const panes = shouldHoldSplitForHuman() ? getSavedIds() : getOpenIds();
            const fallback = panes[0] || ((GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || [])
                .find((id) => liveTeam(id));
            if (fallback && typeof selectTeam === 'function') selectTeam(fallback);
            else if (fallback) setOpenIds([fallback]);
        }
        return getOpenIds();
    }

    function resetTo(teamId) {
        const id = liveTeam(teamId) ? teamId : 'red';
        const ids = liveTeam(id) ? [id] : [];
        setOpenIds(ids);
        setSavedIds(ids);
        if (!getOpenIds().length) pruneDestroyed();
        applySplitOverlayPolicy();
        return getOpenIds();
    }

    /** Restore remembered split for combat playback (human matches only). */
    function restoreCombatSplit() {
        if (!hasHumanPlayer()) return getOpenIds();
        const saved = getSavedIds();
        if (saved.length > 1) {
            setOpenIds(saved);
        } else {
            const focus = preferredPlayerId();
            if (liveTeam(focus)) setOpenIds([focus]);
            else if (saved.length === 1) setOpenIds(saved);
        }
        if (typeof root.uiRefreshTeamModeButtons === 'function') root.uiRefreshTeamModeButtons();
        syncOverlayLabels();
        syncStallOverlays();
        applySplitOverlayPolicy();
        return getOpenIds();
    }

    /** After combat: remember split, collapse to selected / human seat. */
    function collapseForHumanPlanning(focusId) {
        if (!hasHumanPlayer()) return getOpenIds();
        const live = getOpenIds();
        if (live.length > 1) setSavedIds(live);
        else setSavedIds(getSavedIds());
        const focus = (focusId && liveTeam(focusId)) ? focusId : preferredPlayerId();
        setOpenIds(liveTeam(focus) ? [focus] : []);
        if (!getOpenIds().length) pruneDestroyed();
        if (typeof GameContext !== 'undefined' && GameContext.state) {
            GameContext.state.cameraSoftFollow = true;
            GameContext.state.cameraFollowOverrideId = null;
        }
        if (typeof root.uiRefreshTeamModeButtons === 'function') root.uiRefreshTeamModeButtons();
        syncOverlayLabels();
        syncStallOverlays();
        applySplitOverlayPolicy();
        return getOpenIds();
    }

    /**
     * Seat button: open view + select; if already open, focus first;
     * click again while focused closes (keep ≥1 pane).
     * Human planning edits remembered combat split; live chase stays single-seat.
     */
    function toggleFromSeatButton(teamId) {
        if (!liveTeam(teamId)) return { opened: false, ids: getOpenIds(), saved: getSavedIds() };
        if (maxAllowedPanes() <= 1) {
            setOpenIds([teamId]);
            setSavedIds([teamId]);
            if (typeof selectTeam === 'function') selectTeam(teamId);
            return { opened: true, ids: getOpenIds(), saved: getSavedIds(), splitDisabledByClouds: true };
        }
        const activeId = GameContext.getActiveTeamId && GameContext.getActiveTeamId();

        if (shouldHoldSplitForHuman()) {
            let saved = getSavedIds();
            const already = saved.indexOf(teamId) >= 0;
            if (!already) {
                if (saved.length >= MAX_PANES) {
                    const dropIdx = saved.findIndex((id) => id !== activeId && id !== teamId);
                    if (dropIdx >= 0) saved.splice(dropIdx, 1);
                    else if (saved.length) saved.shift();
                }
                saved.push(teamId);
                setSavedIds(saved);
                if (typeof selectTeam === 'function') selectTeam(teamId);
                else setOpenIds([teamId]);
                return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
            }
            if (activeId !== teamId) {
                if (typeof selectTeam === 'function') selectTeam(teamId);
                else setOpenIds([teamId]);
                return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
            }
            if (saved.length > 1) {
                saved = saved.filter((id) => id !== teamId);
                setSavedIds(saved);
                const next = saved[0];
                if (next && typeof selectTeam === 'function') selectTeam(next);
                else if (next) setOpenIds([next]);
                return { opened: false, ids: getOpenIds(), saved: getSavedIds() };
            }
            if (typeof selectTeam === 'function') selectTeam(teamId);
            return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
        }

        const st = ensureState();
        const already = st && st.viewPaneIds.indexOf(teamId) >= 0;
        if (!already) {
            open(teamId);
            if (typeof selectTeam === 'function') selectTeam(teamId);
            return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
        }
        // Open but not focused → focus only (do not close).
        if (activeId !== teamId) {
            if (typeof selectTeam === 'function') selectTeam(teamId);
            return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
        }
        // Focused + open: close if another pane remains.
        if (getOpenIds().length > 1) {
            close(teamId);
            const panes = getOpenIds();
            if (panes[0] && typeof selectTeam === 'function') selectTeam(panes[0]);
            return { opened: false, ids: panes, saved: getSavedIds() };
        }
        if (typeof selectTeam === 'function') selectTeam(teamId);
        return { opened: true, ids: getOpenIds(), saved: getSavedIds() };
    }

    /** Viewport rects in CSS pixels; y origin top-left (converted for GL later). */
    function layoutRects(count, width, height) {
        const n = Math.max(1, Math.min(MAX_PANES, count | 0));
        const w = Math.max(1, width | 0);
        const h = Math.max(1, height | 0);
        if (n === 1) return [{ x: 0, y: 0, width: w, height: h }];
        if (n === 2) {
            const hw = Math.floor(w / 2);
            return [
                { x: 0, y: 0, width: hw, height: h },
                { x: hw, y: 0, width: w - hw, height: h }
            ];
        }
        if (n === 3) {
            const hw = Math.floor(w / 2);
            const hh = Math.floor(h / 2);
            return [
                { x: 0, y: 0, width: hw, height: h },
                { x: hw, y: 0, width: w - hw, height: hh },
                { x: hw, y: hh, width: w - hw, height: h - hh }
            ];
        }
        const hw = Math.floor(w / 2);
        const hh = Math.floor(h / 2);
        return [
            { x: 0, y: 0, width: hw, height: hh },
            { x: hw, y: 0, width: w - hw, height: hh },
            { x: 0, y: hh, width: hw, height: h - hh },
            { x: hw, y: hh, width: w - hw, height: h - hh }
        ];
    }

    function factionOf(id) {
        if (typeof GameContext !== 'undefined' && GameContext.getFaction) {
            return GameContext.getFaction(id) || id;
        }
        return String(id || '').startsWith('blue') ? 'blue' : 'red';
    }

    function displayPaneIds() {
        const rank = { red: 0, red2: 1, red3: 2, red4: 3, blue: 4, blue2: 5, blue3: 6, blue4: 7 };
        return getOpenIds().slice().sort((a, b) => {
            const fa = factionOf(a) === 'blue' ? 1 : 0;
            const fb = factionOf(b) === 'blue' ? 1 : 0;
            if (fa !== fb) return fa - fb;
            return (rank[a] != null ? rank[a] : 50) - (rank[b] != null ? rank[b] : 50);
        });
    }

    function stackColumn(count, x, y, w, h) {
        const n = Math.max(1, count | 0);
        if (n === 1) return [{ x: x, y: y, width: w, height: h }];
        const rects = [];
        let y0 = y;
        const slice = Math.floor(h / n);
        for (let i = 0; i < n; i++) {
            const hh = (i === n - 1) ? (y + h - y0) : slice;
            rects.push({ x: x, y: y0, width: w, height: hh });
            y0 += hh;
        }
        return rects;
    }

    /** Red column on the left, blue column on the right when both factions are open. */
    function layoutRectsForIds(ids, width, height) {
        const list = ids || [];
        const n = Math.max(1, Math.min(MAX_PANES, list.length));
        const w = Math.max(1, width | 0);
        const h = Math.max(1, height | 0);
        if (n <= 1) return layoutRects(n, w, h);
        const shown = list.slice(0, n);
        const reds = shown.filter((id) => factionOf(id) !== 'blue');
        const blues = shown.filter((id) => factionOf(id) === 'blue');
        if (reds.length && blues.length) {
            const hw = Math.floor(w / 2);
            const left = stackColumn(reds.length, 0, 0, hw, h);
            const right = stackColumn(blues.length, hw, 0, w - hw, h);
            const byId = Object.create(null);
            reds.forEach((id, i) => { byId[id] = left[i]; });
            blues.forEach((id, i) => { byId[id] = right[i]; });
            return shown.map((id) => byId[id]);
        }
        return layoutRects(n, w, h);
    }

    function paneSeatLabel(id) {
        const map = {
            red: 'RED-1', red2: 'RED-2', red3: 'RED-3', red4: 'RED-4',
            blue: 'BLUE-1', blue2: 'BLUE-2', blue3: 'BLUE-3', blue4: 'BLUE-4'
        };
        return map[id] || String(id || 'RED-1').toUpperCase();
    }

    function paneCallsign(id) {
        const t = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(id) : null;
        if (t && t.callsign) return String(t.callsign);
        if (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.callsignForTeam) {
            return AirArenaPilotRoster.callsignForTeam(t || { id: id }) || '';
        }
        return '';
    }

    function paneBustColor(id, cue) {
        const t = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(id) : null;
        if (t && t.portraitColor) return t.portraitColor;
        if (typeof AirArenaPilotRoster !== 'undefined' && AirArenaPilotRoster.portraitColor) {
            return AirArenaPilotRoster.portraitColor(t || cue || { id: id }) || '#888';
        }
        return factionOf(id) === 'blue' ? '#66e0ef' : '#ff6688';
    }

    function escHtml(s) {
        return String(s || '').replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function canvasBounds() {
        const canvas = (typeof renderer !== 'undefined' && renderer && renderer.domElement)
            ? renderer.domElement
            : document.getElementById('canvas-container');
        return canvas && canvas.getBoundingClientRect
            ? canvas.getBoundingClientRect()
            : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    }

    /**
     * Live split pose for a pane mode. Returns { camPos, targetPos } (THREE.Vector3).
     * chase → existing getAircraftChaseCamPose; other modes mirror ACMI archetypes.
     */
    function computeLivePanePose(host, mode, lookTeam) {
        if (!host || !host.wrapper || !_paneFwd) return null;
        const effective = normalizePaneCamMode(mode === 'auto' ? 'chase_cinematic' : mode);
        if (effective === 'chase' && typeof getAircraftChaseCamPose === 'function') {
            return getAircraftChaseCamPose(host, lookTeam);
        }

        const pos = host.wrapper.position;
        const quat = host.wrapper.quaternion;
        _paneFwd.set(0, 0, 1).applyQuaternion(quat).normalize();
        _paneRight.set(1, 0, 0).applyQuaternion(quat).normalize();

        if (effective === 'over_shoulder') {
            let aimX; let aimY; let aimZ;
            if (lookTeam && lookTeam.wrapper) {
                aimX = lookTeam.wrapper.position.x;
                aimY = lookTeam.wrapper.position.y;
                aimZ = lookTeam.wrapper.position.z;
            } else {
                aimX = pos.x + _paneFwd.x * 40;
                aimY = pos.y + _paneFwd.y * 40;
                aimZ = pos.z + _paneFwd.z * 40;
            }
            _paneAim.set(aimX - pos.x, aimY - pos.y, aimZ - pos.z);
            if (_paneAim.lengthSq() < 1e-4) _paneAim.copy(_paneFwd);
            else _paneAim.normalize();
            _paneAxis.set(0, 1, 0);
            _paneSide.crossVectors(_paneAxis, _paneAim);
            if (_paneSide.lengthSq() < 1e-4) _paneSide.copy(_paneRight);
            else _paneSide.normalize();
            _paneCam.set(
                pos.x - _paneAim.x * 7.2 + _paneSide.x * 1.8,
                pos.y - _paneAim.y * 7.2 + 1.9,
                pos.z - _paneAim.z * 7.2 + _paneSide.z * 1.8
            );
            _paneTgt.set(
                pos.x * 0.35 + aimX * 0.65,
                pos.y * 0.35 + aimY * 0.65 - 0.55,
                pos.z * 0.35 + aimZ * 0.65
            );
            // Scratch vectors — caller must copy immediately (syncCameraToTeam does).
            return { camPos: _paneCam, targetPos: _paneTgt };
        }

        if (effective === 'flyby_hero') {
            if (host._paneCamSideSign !== 1 && host._paneCamSideSign !== -1) {
                host._paneCamSideSign = (Math.random() < 0.5) ? 1 : -1;
            }
            const sideSign = host._paneCamSideSign;
            const lead = 2.5;
            _paneCam.set(
                pos.x + _paneFwd.x * lead + _paneRight.x * (7.2 * sideSign),
                pos.y + _paneFwd.y * lead + 2.4,
                pos.z + _paneFwd.z * lead + _paneRight.z * (7.2 * sideSign)
            );
            _paneTgt.copy(pos);
            return { camPos: _paneCam, targetPos: _paneTgt };
        }

        // chase_cinematic (default / auto fallback): 3/4 tail chase
        const swing = 1.4;
        _paneCam.set(
            pos.x - _paneFwd.x * 8.6 + _paneRight.x * swing,
            pos.y - _paneFwd.y * 8.6 + 2.5,
            pos.z - _paneFwd.z * 8.6 + _paneRight.z * swing
        );
        _paneTgt.set(
            pos.x + _paneFwd.x * 3.5,
            pos.y + _paneFwd.y * 3.5 + 0.5,
            pos.z + _paneFwd.z * 3.5
        );
        return { camPos: _paneCam, targetPos: _paneTgt };
    }

    function syncCameraToTeam(cam, teamId) {
        if (!cam) return null;
        const host = liveTeam(teamId) || (GameContext.getTeam && GameContext.getTeam(teamId));
        if (!host || !host.wrapper) return null;
        const look = (typeof resolveChaseLookTeam === 'function') ? resolveChaseLookTeam(host) : null;
        const effective = resolveEffectivePaneCamMode(teamId);
        const pose = computeLivePanePose(host, effective, look);
        if (!pose) return null;
        const pitchApi = (typeof window !== 'undefined') ? window.AirArenaReplayDirector : null;
        if (pitchApi && typeof pitchApi.clampCameraPitchAboveFloor === 'function') {
            const floorY = (window.AIR_ARENA_CAMERA_POLAR && Number.isFinite(window.AIR_ARENA_CAMERA_POLAR.floorY))
                ? window.AIR_ARENA_CAMERA_POLAR.floorY
                : 0;
            pitchApi.clampCameraPitchAboveFloor(pose.camPos, pose.targetPos, floorY);
        }
        cam.position.copy(pose.camPos);
        cam.lookAt(pose.targetPos);
        cam.updateMatrixWorld();
        return pose;
    }

    function updateCameras() {
        const ids = getOpenIds();
        const activeId = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || null;
        // Single pane: keep OrbitControls ownership on global camera.
        if (ids.length <= 1) {
            const id = ids[0] || activeId;
            if (id && typeof camera !== 'undefined' && camera) {
                // During multi→single handoff, snap chase once if soft-follow idle.
                if (GameContext.isAnimating && GameContext.isAnimating()) {
                    const pose = syncCameraToTeam(camera, id);
                    if (pose && typeof controls !== 'undefined' && controls) {
                        controls.target.copy(pose.targetPos);
                    }
                }
            }
            return ids;
        }
        ids.forEach((id) => {
            const cam = getOrCreateCamera(id);
            const pose = syncCameraToTeam(cam, id);
            // Keep main camera aligned with active pane for HUD/billboards/picking.
            if (id === activeId && typeof camera !== 'undefined' && camera) {
                camera.position.copy(cam.position);
                camera.quaternion.copy(cam.quaternion);
                camera.aspect = cam.aspect;
                if (pose && typeof controls !== 'undefined' && controls) {
                    controls.target.copy(pose.targetPos);
                }
            }
        });
        return ids;
    }

    function render(scene, renderer) {
        if (!scene || !renderer) return false;
        pruneDestroyed();
        applySplitOverlayPolicy();
        const liveIds = getOpenIds();
        if (!liveIds.length) {
            if (typeof camera !== 'undefined' && camera) renderer.render(scene, camera);
            syncStallOverlays();
            return false;
        }
        const canvas = renderer.domElement;
        const width = canvas.clientWidth || canvas.width || 1;
        const height = canvas.clientHeight || canvas.height || 1;
        const activeId = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || liveIds[0];

        if (liveIds.length === 1) {
            renderer.setScissorTest(false);
            renderer.setViewport(0, 0, width, height);
            const only = liveIds[0];
            if (only !== activeId || !(typeof camera !== 'undefined' && camera)) {
                const cam = getOrCreateCamera(only);
                cam.aspect = width / Math.max(1, height);
                cam.updateProjectionMatrix();
                syncCameraToTeam(cam, only);
                applyCameraShake(cam, only);
                if (root.AirArenaLayeredClouds && typeof root.AirArenaLayeredClouds.onPaneRender === 'function') {
                    root.AirArenaLayeredClouds.onPaneRender(0, 1, cam);
                }
                renderer.render(scene, cam);
            } else {
                camera.aspect = width / Math.max(1, height);
                camera.updateProjectionMatrix();
                applyCameraShake(camera, only);
                if (root.AirArenaLayeredClouds && typeof root.AirArenaLayeredClouds.onPaneRender === 'function') {
                    root.AirArenaLayeredClouds.onPaneRender(0, 1, camera);
                }
                renderer.render(scene, camera);
            }
            syncStallOverlays();
            return true;
        }

        const ids = displayPaneIds();
        const rects = layoutRectsForIds(ids, width, height);
        updateCameras();
        const prevSceneAutoUpdate = scene.autoUpdate;
        const prevShadowAutoUpdate = renderer.shadowMap ? renderer.shadowMap.autoUpdate : true;
        renderer.setScissorTest(true);
        try {
            for (let i = 0; i < ids.length; i++) {
                const id = ids[i];
                const r = rects[i];
                // GL scissor/viewport: y from bottom.
                const gy = height - r.y - r.height;
                const cam = (id === activeId && typeof camera !== 'undefined' && camera)
                    ? camera
                    : getOrCreateCamera(id);
                cam.aspect = r.width / Math.max(1, r.height);
                cam.updateProjectionMatrix();
                applyCameraShake(cam, id);
                cam.updateMatrixWorld();
                if (i === 1) {
                    // Pane 0 already updated all scene world matrices and rendered the 2048x2048
                    // directional shadow map for this frame — skip repeating both on panes 1..N-1!
                    scene.autoUpdate = false;
                    if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
                }
                if (root.AirArenaLayeredClouds && typeof root.AirArenaLayeredClouds.onPaneRender === 'function') {
                    root.AirArenaLayeredClouds.onPaneRender(i, ids.length, cam);
                }
                renderer.setViewport(r.x, gy, r.width, r.height);
                renderer.setScissor(r.x, gy, r.width, r.height);
                renderer.render(scene, cam);
            }
        } finally {
            if (root.AirArenaLayeredClouds && typeof root.AirArenaLayeredClouds.onPaneRenderEnd === 'function') {
                root.AirArenaLayeredClouds.onPaneRenderEnd();
            }
            scene.autoUpdate = prevSceneAutoUpdate;
            if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
            renderer.setScissorTest(false);
            renderer.setViewport(0, 0, width, height);
        }
        syncStallOverlays();
        return true;
    }

    /** Camera and pane rect under a CSS pixel, so hover raycasts match split screens. */
    function cameraForClient(clientX, clientY) {
        if (typeof renderer === 'undefined' || !renderer || !renderer.domElement) return null;
        const bounds = canvasBounds();
        const x = clientX - bounds.left;
        const y = clientY - bounds.top;
        if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) return null;
        const replay = typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode();
        const ids = displayPaneIds();
        let rect = { x: 0, y: 0, width: bounds.width, height: bounds.height };
        let cam = (typeof camera !== 'undefined') ? camera : null;
        if (!replay && ids.length > 1) {
            const rects = layoutRectsForIds(ids, bounds.width, bounds.height);
            const activeId = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || ids[0];
            for (let i = 0; i < ids.length; i++) {
                const r = rects[i];
                if (!r) continue;
                if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) {
                    rect = r;
                    const id = ids[i];
                    cam = (id === activeId && typeof camera !== 'undefined' && camera)
                        ? camera
                        : getOrCreateCamera(id);
                    break;
                }
            }
        }
        if (!cam) return null;
        return { camera: cam, rect: rect, left: bounds.left, top: bounds.top };
    }

    function setSplitRadioHud(split) {
        const radioHud = document.getElementById('radio-hud');
        if (radioHud) radioHud.classList.toggle('is-split-paned', !!split);
    }

    function ensureCamControlsRoot() {
        let rootEl = document.getElementById('multi-view-cam-controls');
        if (!rootEl) {
            rootEl = document.createElement('div');
            rootEl.id = 'multi-view-cam-controls';
            rootEl.className = 'multi-view-cam-controls';
            document.body.appendChild(rootEl);
        }
        if (!_camControlsBound) {
            _camControlsBound = true;
            rootEl.addEventListener('click', (ev) => {
                const t = ev.target;
                if (!t || !t.closest) return;
                const toggle = t.closest('[data-pane-cam-toggle]');
                if (toggle) {
                    const id = toggle.getAttribute('data-pane-cam-toggle');
                    _openPaneCamId = (_openPaneCamId === id) ? null : id;
                    syncCamControls(true);
                    ev.preventDefault();
                    ev.stopPropagation();
                    return;
                }
                const modeBtn = t.closest('[data-pane-cam-set]');
                if (modeBtn) {
                    const id = modeBtn.getAttribute('data-pane-id');
                    const mode = modeBtn.getAttribute('data-pane-cam-set');
                    if (id && mode) {
                        _openPaneCamId = id;
                        setPaneCamMode(id, mode);
                    }
                    ev.preventDefault();
                    ev.stopPropagation();
                }
            });
            // Close open pane menu on outside click (capture so HUD clicks still work).
            document.addEventListener('mousedown', (ev) => {
                if (!_openPaneCamId) return;
                const root = document.getElementById('multi-view-cam-controls');
                if (root && root.contains(ev.target)) return;
                _openPaneCamId = null;
                syncCamControls(true);
            }, true);
        }
        return rootEl;
    }

    function buildPaneCamMenuHtml(teamId) {
        const mode = getPaneCamMode(teamId);
        const chips = PANE_CAM_MODES.map((m) => {
            const active = mode === m ? ' is-active' : '';
            return `<button type="button" class="multi-view-cam-chip${active}" data-pane-id="${escHtml(teamId)}" data-pane-cam-set="${m}">${escHtml(paneCamLabel(m))}</button>`;
        }).join('');
        return [
            `<div class="multi-view-cam-pane-menu" data-pane-cam-menu="${escHtml(teamId)}">`,
            `<div class="multi-view-cam-pane-menu-title">顯示／選擇</div>`,
            `<div class="multi-view-cam-chips">${chips}</div>`,
            `</div>`
        ].join('');
    }

    /**
     * Per-pane BR camera button + local popover.
     * Structure only rebuilds when pane set / open menu changes — never every frame —
     * so chip clicks are not destroyed by the animate loop.
     */
    function syncCamControls(forceRebuild) {
        const rootEl = ensureCamControlsRoot();
        const ids = displayPaneIds();
        const replay = typeof GameContext !== 'undefined'
            && GameContext.isReplayMode
            && GameContext.isReplayMode();
        // Live-split picker only — hide during ACMI replay (director owns the angle).
        if (replay || ids.length <= 1) {
            _openPaneCamId = null;
            _camControlsSig = '';
            rootEl.style.display = 'none';
            rootEl.innerHTML = '';
            return;
        }
        if (_openPaneCamId && ids.indexOf(_openPaneCamId) < 0) _openPaneCamId = null;
        rootEl.style.display = 'block';
        const bounds = canvasBounds();
        const rects = layoutRectsForIds(ids, bounds.width, bounds.height);
        const sig = ids.join('|') + '::' + (_openPaneCamId || '');
        if (forceRebuild || sig !== _camControlsSig) {
            _camControlsSig = sig;
            rootEl.innerHTML = ids.map((id, i) => {
                const r = rects[i];
                if (!r) return '';
                const faction = factionOf(id);
                const open = _openPaneCamId === id;
                const left = Math.round(bounds.left + r.x + r.width - 8);
                const top = Math.round(bounds.top + r.y + r.height - 8);
                const menu = open ? buildPaneCamMenuHtml(id) : '';
                return [
                    `<div class="multi-view-cam-pane faction-${faction}${open ? ' is-open' : ''}" data-pane-cam-wrap="${escHtml(id)}" style="left:${left}px;top:${top}px">`,
                    menu,
                    `<button type="button" class="multi-view-cam-pane-btn" data-pane-cam-toggle="${escHtml(id)}"`,
                    ` title="顯示／選擇此分屏鏡頭" aria-expanded="${open ? 'true' : 'false'}">${escHtml(paneCamBtnText(id))}</button>`,
                    `</div>`
                ].join('');
            }).join('');
            return;
        }
        // Soft update: positions + labels + chip active state (no DOM destroy).
        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const r = rects[i];
            if (!r) continue;
            const wrap = rootEl.querySelector(`[data-pane-cam-wrap="${id}"]`);
            if (!wrap) continue;
            wrap.style.left = Math.round(bounds.left + r.x + r.width - 8) + 'px';
            wrap.style.top = Math.round(bounds.top + r.y + r.height - 8) + 'px';
            const btn = wrap.querySelector('.multi-view-cam-pane-btn');
            if (btn) {
                const nextText = paneCamBtnText(id);
                if (btn.textContent !== nextText) btn.textContent = nextText;
            }
            const mode = getPaneCamMode(id);
            const chips = wrap.querySelectorAll('[data-pane-cam-set]');
            for (let c = 0; c < chips.length; c++) {
                const chip = chips[c];
                const m = chip.getAttribute('data-pane-cam-set');
                chip.classList.toggle('is-active', m === mode);
            }
        }
    }

    function syncOverlayLabels() {
        let rootEl = document.getElementById('multi-view-labels');
        if (!rootEl) {
            rootEl = document.createElement('div');
            rootEl.id = 'multi-view-labels';
            rootEl.setAttribute('aria-hidden', 'true');
            document.body.appendChild(rootEl);
        }
        const ids = displayPaneIds();
        setSplitRadioHud(ids.length > 1);
        syncCamControls(false);
        if (ids.length <= 1) {
            rootEl.innerHTML = '';
            rootEl.style.display = 'none';
            return;
        }
        const bounds = canvasBounds();
        const rects = layoutRectsForIds(ids, bounds.width, bounds.height);
        rootEl.style.display = 'block';
        rootEl.innerHTML = ids.map((id, i) => {
            const r = rects[i];
            if (!r) return '';
            const faction = factionOf(id);
            const active = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) === id;
            const cs = paneCallsign(id);
            const cue = (window.AirArenaRadioHud && typeof window.AirArenaRadioHud.cueForSeat === 'function')
                ? window.AirArenaRadioHud.cueForSeat(id)
                : null;
            const line = cue && typeof AirArenaRadioCues !== 'undefined' && AirArenaRadioCues.formatCue
                ? AirArenaRadioCues.formatCue(cue)
                : '';
            const left = Math.round(bounds.left + r.x + 8);
            const top = Math.round(bounds.top + r.y + r.height - 10);
            const tag = cs ? `${paneSeatLabel(id)}  ${cs}` : paneSeatLabel(id);
            const bustName = (cue && cue.callsign) || cs || paneSeatLabel(id);
            const bust = `<div class="multi-view-bust" style="background:${escHtml(paneBustColor(id, cue))}">${escHtml(String(bustName).slice(0, 2))}</div>`;
            const sub = line
                ? `<div class="multi-view-sub is-live">${escHtml(line)}</div>`
                : '';
            return `<div class="multi-view-pane-chrome faction-${faction}${active ? ' is-active' : ''}${line ? ' is-live' : ''}" style="left:${left}px;top:${top}px"><div class="multi-view-radio">${bust}${sub}</div><div class="multi-view-label">${escHtml(tag)}</div></div>`;
        }).join('');
    }

    /** Stall red flash only on panes whose aircraft is stalled (not full-screen bleed). */
    function syncStallOverlays() {
        let rootEl = document.getElementById('multi-view-stalls');
        if (!rootEl) {
            rootEl = document.createElement('div');
            rootEl.id = 'multi-view-stalls';
            rootEl.setAttribute('aria-hidden', 'true');
            document.body.appendChild(rootEl);
        }
        const globalStall = document.getElementById('stall-screen');
        const ids = displayPaneIds();
        const bounds = canvasBounds();

        const stalledOpen = ids.filter((id) => {
            const t = (typeof GameContext !== 'undefined' && GameContext.getTeam) ? GameContext.getTeam(id) : null;
            return !!(t && t.stalled && !t.isDestroyed && t.matchActive !== false);
        });

        if (ids.length <= 1) {
            rootEl.innerHTML = '';
            rootEl.style.display = 'none';
            const only = ids[0] || ((typeof GameContext !== 'undefined' && GameContext.getActiveTeamId)
                ? GameContext.getActiveTeamId()
                : null);
            const t = only && GameContext.getTeam ? GameContext.getTeam(only) : null;
            if (globalStall) {
                globalStall.style.display = (t && t.stalled && !t.isDestroyed) ? 'flex' : 'none';
                globalStall.style.left = '';
                globalStall.style.top = '';
                globalStall.style.width = '';
                globalStall.style.height = '';
            }
            return;
        }

        if (globalStall) globalStall.style.display = 'none';
        if (!stalledOpen.length) {
            rootEl.innerHTML = '';
            rootEl.style.display = 'none';
            return;
        }
        const rects = layoutRectsForIds(ids, bounds.width, bounds.height);
        rootEl.style.display = 'block';
        rootEl.innerHTML = ids.map((id, i) => {
            const t = GameContext.getTeam ? GameContext.getTeam(id) : null;
            if (!(t && t.stalled && !t.isDestroyed)) return '';
            const r = rects[i];
            return `<div class="pane-stall-overlay" style="left:${Math.round(bounds.left + r.x)}px;top:${Math.round(bounds.top + r.y)}px;width:${Math.round(r.width)}px;height:${Math.round(r.height)}px"><div class="pane-stall-text">⚠ STALL ⚠<br><span>失速臨界</span></div></div>`;
        }).join('');
    }

    function applyCameraShake(cam, teamId) {
        if (!cam || !teamId || typeof GameContext === 'undefined' || !GameContext.state) return;
        const map = GameContext.state.cameraShakeByTeam || {};
        const sh = map[teamId];
        if (!sh) return;
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (now >= Number(sh.until || 0)) {
            delete map[teamId];
            return;
        }
        const left = Math.max(0, Number(sh.until) - now);
        const amp = Number(sh.amp) || 0.12;
        const dur = Math.max(80, Number(sh.dur) || 220);
        const fall = Math.min(1, left / dur);
        const mag = amp * fall;
        cam.position.x += (Math.random() - 0.5) * mag * 1.05;
        cam.position.y += (Math.random() - 0.5) * mag * 0.75;
        cam.position.z += (Math.random() - 0.5) * mag * 1.05;
    }

    function triggerViewCameraShake(teamId, amp = 0.22, durMs) {
        if (!teamId || typeof GameContext === 'undefined' || !GameContext.state) return;
        const open = getOpenIds();
        const active = GameContext.getActiveTeamId && GameContext.getActiveTeamId();
        const viewing = open.indexOf(teamId) >= 0 || active === teamId;
        if (!viewing) return;
        if (!GameContext.state.cameraShakeByTeam) GameContext.state.cameraShakeByTeam = {};
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const prev = GameContext.state.cameraShakeByTeam[teamId];
        const dur = Math.max(80, Number(durMs) || 260);
        GameContext.state.cameraShakeByTeam[teamId] = {
            until: Math.max(Number(prev && prev.until) || 0, now + dur),
            dur: Math.max(Number(prev && prev.dur) || 0, dur),
            amp: Math.max(Number(prev && prev.amp) || 0, Math.min(0.45, Number(amp) || 0.22))
        };
    }

    root.triggerViewCameraShake = triggerViewCameraShake;

    root.AirArenaMultiView = {
        maxAllowedPanes,
        getOpenIds,
        getSavedIds,
        isSplit,
        applySplitOverlayPolicy,
        isOpen,
        open,
        close,
        pruneDestroyed,
        resetTo,
        toggleFromSeatButton,
        hasHumanPlayer,
        shouldHoldSplitForHuman,
        restoreCombatSplit,
        collapseForHumanPlanning,
        updateCameras,
        render,
        syncOverlayLabels,
        syncStallOverlays,
        applyCameraShake,
        triggerViewCameraShake,
        layoutRects,
        cameraForClient,
        getPaneCamMode,
        setPaneCamMode,
        cyclePaneCamMode,
        resolveEffectivePaneCamMode,
        getPaneCamAutoHold,
        rerollAutoPaneCameras,
        paneCamModes: PANE_CAM_MODES.slice(),
        paneCamAutoHoldMin: PANE_CAM_AUTO_HOLD_MIN,
        paneCamAutoHoldMax: PANE_CAM_AUTO_HOLD_MAX,
        paneCamLabel,
        syncCamControls
    };
})(window);
