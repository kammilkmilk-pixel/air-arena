// ============================================================================
// condensation-vfx.js — aft white wake ribbon + short wingtip wake ribbons + LE fog
// Forward planning ribbon keeps team red/cyan; flown wake behind aircraft is white.
// ============================================================================

(function initCondensationVfx(root) {
    const _tmpNose = new THREE.Vector3();
    const _tmpVel = new THREE.Vector3();
    const _tmpWing = new THREE.Vector3();
    const _tmpUp = new THREE.Vector3();
    const _tmpLocal = new THREE.Vector3();
    const _tmpCenter = new THREE.Vector3();
    const _tmpA = new THREE.Vector3();
    const _tmpB = new THREE.Vector3();

    let vaporTex = null;
    let wakeFadeTex = null;
    let ashFadeTex = null;
    let whiteRibbonMat = null;
    let fogMat = null;
    let lastNow = 0;

    function cfg() {
        const v = (typeof CONFIG !== 'undefined' && CONFIG.visuals && CONFIG.visuals.condensation)
            ? CONFIG.visuals.condensation
            : {};
        return {
            enabled: v.enabled !== false,
            onlyDuringFlightAnim: v.onlyDuringFlightAnim !== false,
            /** Opt-in: hide live MultiView wakes (default false — show 光帶 in split). */
            hideWakesInSplit: v.hideWakesInSplit === true,
            centerWakeTurns: Math.max(0.2, Math.min(16, Number(v.centerWakeTurns) || 12)),
            centerWakeWidth: Math.max(0.02, Number(v.centerWakeWidth) || 0.12),
            centerWakeOpacity: Math.max(0.05, Math.min(1, Number(v.centerWakeOpacity) || 0.68)),
            centerWakeHideMargin: Math.max(0, Number(v.centerWakeHideMargin) || 0.4),
            centerWakeFeatherDist: Math.max(1, Number(v.centerWakeFeatherDist) || 5),
            centerWakeTailFadeTurns: Math.max(0.2, Math.min(4, Number(v.centerWakeTailFadeTurns) || 1.2)),
            centerWakeSamplesPerTurn: Math.max(12, Math.min(48, Number(v.centerWakeSamplesPerTurn) || 32)),
            tipWakeTurns: Math.max(0.08, Math.min(2.5, Number(v.tipWakeTurns) || 0.55)),
            tipWakeWidth: Math.max(0.015, Number(v.tipWakeWidth) || 0.085),
            tipWakeOpacity: Math.max(0.05, Math.min(1, Number(v.tipWakeOpacity) || 0.78)),
            tipPullStartRad: Number.isFinite(Number(v.tipPullStartRad)) ? Number(v.tipPullStartRad) : 0.24,
            tipPullFullRad: Number.isFinite(Number(v.tipPullFullRad)) ? Number(v.tipPullFullRad) : 0.58,
            tipClimbStartDeg: Number.isFinite(Number(v.tipClimbStartDeg)) ? Number(v.tipClimbStartDeg) : 22,
            tipClimbFullDeg: Number.isFinite(Number(v.tipClimbFullDeg)) ? Number(v.tipClimbFullDeg) : 42,
            tipRollStartRad: Number.isFinite(Number(v.tipRollStartRad)) ? Number(v.tipRollStartRad) : 0.26,
            tipRollFullRad: Number.isFinite(Number(v.tipRollFullRad)) ? Number(v.tipRollFullRad) : 0.62,
            tipTurnStartRad: Number.isFinite(Number(v.tipTurnStartRad)) ? Number(v.tipTurnStartRad) : 0.34,
            tipTurnFullRad: Number.isFinite(Number(v.tipTurnFullRad)) ? Number(v.tipTurnFullRad) : 0.65,
            vortexPts: Math.max(24, Math.min(512, Number(v.vortexPts) || 400)),
            trailPersistMs: Math.max(800, Number(v.trailPersistMs) || 2800),
            aoaFogStart: Number(v.aoaFogStart) || 0.55,
            aoaFogFull: Number(v.aoaFogFull) || 1.8,
            leFogMaxOpacity: Number(v.leFogMaxOpacity) || 0.72,
            leFogScale: Number(v.leFogScale) || 0.28
        };
    }

    function isFlightAnimActive() {
        if (typeof GameContext !== 'undefined') {
            if (GameContext.isAnimating && GameContext.isAnimating()) return true;
            if (GameContext.isReplayMode && GameContext.isReplayMode()) return true;
        }
        return !!(typeof window !== 'undefined' && window.replayMode);
    }

    function aircraftVisuals(team) {
        const type = (team && team.type) || 'mig21';
        const ac = (typeof CONFIG !== 'undefined' && CONFIG.aircrafts && CONFIG.aircrafts[type])
            ? CONFIG.aircrafts[type]
            : null;
        const vis = (ac && ac.visuals) || {};
        return {
            engineOffsetY: Number.isFinite(Number(vis.engineOffsetY)) ? Number(vis.engineOffsetY) : -0.08,
            tailOffsetZ: Number.isFinite(Number(vis.tailOffsetZ)) ? Number(vis.tailOffsetZ) : -0.45,
            wingTipL: Array.isArray(vis.wingTipL) ? vis.wingTipL : [-0.38, -0.08, -0.15],
            wingTipR: Array.isArray(vis.wingTipR) ? vis.wingTipR : [0.38, -0.08, -0.15],
            wingLeL: Array.isArray(vis.wingLeL) ? vis.wingLeL : [[-0.14, 0.02, 0.16], [-0.26, 0.015, 0.12], [-0.36, 0.01, 0.06]],
            wingLeR: Array.isArray(vis.wingLeR) ? vis.wingLeR : [[0.14, 0.02, 0.16], [0.26, 0.015, 0.12], [0.36, 0.01, 0.06]]
        };
    }

    function ensureSharedMats() {
        if (!vaporTex) {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
            g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
            g.addColorStop(0.35, 'rgba(230,240,255,0.55)');
            g.addColorStop(0.7, 'rgba(200,220,240,0.18)');
            g.addColorStop(1.0, 'rgba(180,200,220,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 64, 64);
            vaporTex = new THREE.CanvasTexture(canvas);
            vaporTex.needsUpdate = true;
        }
        if (!wakeFadeTex) {
            // 1D vertical white → transparent alpha gradient (Three r128 safe; UV.y = age 0..1).
            const c2 = document.createElement('canvas');
            c2.width = 32;
            c2.height = 128;
            const gctx = c2.getContext('2d');
            // Crisp light-ribbon cross-section (solid bright white core + cool vapor edge so it
            // reads clearly over both dark terrain and bright white buildings) × smooth tail fade.
            const img = gctx.createImageData(32, 128);
            const data = img.data;
            for (let y = 0; y < 128; y++) {
                const v = y / 127; // 0 = canvas top / UV v=1 (full), 1 = canvas bottom / UV v=0 (transparent)
                // Linear V so buildHistoryRibbon can drive head-feather + tail-fade via vCoord.
                const tailAlpha = 1 - v;
                for (let x = 0; x < 32; x++) {
                    const u = Math.abs((x / 31) * 2 - 1); // 0 center .. 1 outer edge
                    // Keep 82% of ribbon width full-solid like drawTrajectoryLine, soften only outermost 18%
                    const edge = u < 0.82 ? 1.0 : Math.max(0, 1 - (u - 0.82) / 0.18);
                    const a = Math.round(255 * tailAlpha * edge);
                    // Pure white core (u < 0.65) with cool ice-blue vapor rim (u >= 0.65) for contrast on white roofs
                    const rim = u < 0.65 ? 0 : (u - 0.65) / 0.35;
                    const p = (y * 32 + x) * 4;
                    data[p] = Math.round(255 - rim * 95);
                    data[p + 1] = Math.round(255 - rim * 55);
                    data[p + 2] = 255;
                    data[p + 3] = a;
                }
            }
            gctx.putImageData(img, 0, 0);
            wakeFadeTex = new THREE.CanvasTexture(c2);
            wakeFadeTex.wrapS = THREE.ClampToEdgeWrapping;
            wakeFadeTex.wrapT = THREE.ClampToEdgeWrapping;
            wakeFadeTex.needsUpdate = true;
        }
        if (!ashFadeTex) {
            // Same alpha as the white ribbon, but charcoal RGB with no ice-blue rim.
            // material.color × this map is what the long heavy-damage streak must read as.
            const c3 = document.createElement('canvas');
            c3.width = 32;
            c3.height = 128;
            const actx = c3.getContext('2d');
            const aimg = actx.createImageData(32, 128);
            const adata = aimg.data;
            for (let y = 0; y < 128; y++) {
                const v = y / 127;
                const tailAlpha = 1 - v;
                for (let x = 0; x < 32; x++) {
                    const u = Math.abs((x / 31) * 2 - 1);
                    const edge = u < 0.82 ? 1.0 : Math.max(0, 1 - (u - 0.82) / 0.18);
                    const a = Math.round(255 * tailAlpha * edge);
                    const rim = u < 0.65 ? 0 : (u - 0.65) / 0.35;
                    const p = (y * 32 + x) * 4;
                    // Neutral gray rim (R=G=B). The white map's ice-blue rim is what
                    // made material.color 0x6f6a64 still photograph as white→cyan.
                    adata[p] = Math.round(255 - rim * 70);
                    adata[p + 1] = Math.round(255 - rim * 70);
                    adata[p + 2] = Math.round(255 - rim * 70);
                    adata[p + 3] = a;
                }
            }
            actx.putImageData(aimg, 0, 0);
            ashFadeTex = new THREE.CanvasTexture(c3);
            ashFadeTex.wrapS = THREE.ClampToEdgeWrapping;
            ashFadeTex.wrapT = THREE.ClampToEdgeWrapping;
            ashFadeTex.needsUpdate = true;
        }
        if (!whiteRibbonMat) {
            whiteRibbonMat = new THREE.MeshBasicMaterial({
                map: wakeFadeTex,
                color: 0xffffff,
                transparent: true,
                opacity: 0.72,
                blending: THREE.NormalBlending,
                depthWrite: false,
                side: THREE.DoubleSide
            });
        }
        if (!fogMat) {
            fogMat = new THREE.MeshBasicMaterial({
                map: vaporTex,
                color: 0xe8f2ff,
                transparent: true,
                opacity: 0,
                blending: THREE.NormalBlending,
                depthWrite: false,
                side: THREE.DoubleSide,
                fog: true
            });
        }
    }

    function makeWakeRibbon(maxPts, name) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxPts * 2 * 3), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(maxPts * 2 * 2), 2));
        const indices = [];
        for (let i = 0; i < maxPts - 1; i++) {
            indices.push(i * 2, i * 2 + 1, i * 2 + 2);
            indices.push(i * 2 + 2, i * 2 + 1, i * 2 + 3);
        }
        geo.setIndex(indices);
        geo.setDrawRange(0, 0);
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
        const mesh = new THREE.Mesh(geo, whiteRibbonMat.clone());
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        mesh.visible = false;
        mesh.name = name || 'condensationWakeRibbon';
        return mesh;
    }

    function makeFogSprite(scale) {
        const geo = new THREE.PlaneGeometry(1, 1);
        const mesh = new THREE.Mesh(geo, fogMat.clone());
        mesh.scale.setScalar(scale);
        mesh.renderOrder = 4;
        mesh.visible = false;
        mesh.name = 'condensationLeFog';
        return mesh;
    }

    function disposeMeshes(list) {
        (list || []).forEach((m) => {
            if (!m) return;
            if (m.parent) m.parent.remove(m);
            else if (typeof scene !== 'undefined' && scene) scene.remove(m);
            if (m.geometry) m.geometry.dispose();
            if (m.material) m.material.dispose();
        });
    }

    function ensureFx(team) {
        if (!team || !team.wrapper) return null;
        if (typeof scene === 'undefined' || !scene) return null;
        ensureSharedMats();
        const c = cfg();
        const vis = aircraftVisuals(team);
        let fx = team.wrapper.userData.condensation;

        if (fx && (fx.capPts !== c.vortexPts || !fx.center)) {
            disposeMeshes([fx.center, fx.left, fx.right]);
            fx.center = makeWakeRibbon(c.vortexPts, 'condensationCenterWake');
            fx.left = makeWakeRibbon(c.vortexPts, 'condensationTipWakeL');
            fx.right = makeWakeRibbon(c.vortexPts, 'condensationTipWakeR');
            scene.add(fx.center, fx.left, fx.right);
            fx.capPts = c.vortexPts;
        }

        if (fx) return fx;

        const center = makeWakeRibbon(c.vortexPts, 'condensationCenterWake');
        const left = makeWakeRibbon(c.vortexPts, 'condensationTipWakeL');
        const right = makeWakeRibbon(c.vortexPts, 'condensationTipWakeR');
        scene.add(center, left, right);

        const fogGroup = new THREE.Group();
        fogGroup.name = 'condensationLeFogGroup';
        fogGroup.userData.isCondensationVfx = true;
        const fogSprites = [];
        const places = [].concat(vis.wingLeL || [], vis.wingLeR || []);
        places.forEach((p, i) => {
            const spr = makeFogSprite(c.leFogScale * (0.85 + (i % 3) * 0.12));
            spr.position.set(Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0);
            spr.userData.isCondensationVfx = true;
            fogGroup.add(spr);
            fogSprites.push(spr);
        });
        team.wrapper.add(fogGroup);

        fx = {
            center,
            left,
            right,
            fogGroup,
            fogSprites,
            capPts: c.vortexPts,
            prevPos: null,
            prevQuat: null,
            prevVel: null,
            wasFlight: false,
            aoa: 0
        };
        team.wrapper.userData.condensation = fx;
        return fx;
    }

    function hideFog(fx) {
        if (!fx || !fx.fogSprites) return;
        fx.fogSprites.forEach((s) => {
            s.visible = false;
            if (s.material) s.material.opacity = 0;
        });
    }

    function hideAllMeshes(fx) {
        if (!fx) return;
        if (fx.center) fx.center.visible = false;
        if (fx.left) fx.left.visible = false;
        if (fx.right) fx.right.visible = false;
        hideFog(fx);
    }

    /**
     * Resolve continuous timeline cursor `u` in turn units:
     *   Turn 1 start = 0.0, Turn 1 end = 1.0, Turn 2 mid = 1.5, etc.
     */
    function currentTimelineCursor() {
        if (typeof battleLog === 'undefined' || !Array.isArray(battleLog) || battleLog.length === 0) {
            return null;
        }
        if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) {
            const val = Number(GameContext.state && GameContext.state.virtualReplayTime) || 1.0;
            const maxU = battleLog.length;
            // virtualReplayTime: 1.0 = start of battleLog[0], 1.99 = end of battleLog[0]
            return Math.max(0, Math.min(maxU, val - 1.0));
        }
        if (typeof GameContext !== 'undefined' && GameContext.isAnimating && GameContext.isAnimating()) {
            const prog = Math.max(0, Math.min(1, Number(GameContext.state && GameContext.state.animProgress) || 0));
            return (battleLog.length - 1) + prog;
        }
        // Planning between turns (Turn 2+): aircraft sits at end of last resolved turn.
        return battleLog.length;
    }

    /** Sample historical pose for `id` at timeline cursor `u` in [0, battleLog.length]. */
    function samplePoseAtU(id, u, outPos, outQuat) {
        if (u < 0 || !Array.isArray(battleLog) || !battleLog.length) return false;
        let tIdx = Math.floor(u);
        let frac = u - tIdx;
        if (tIdx >= battleLog.length) {
            tIdx = battleLog.length - 1;
            frac = 1.0;
        }
        const entry = battleLog[tIdx] && battleLog[tIdx][id];
        if (!entry || !entry.pts || entry.pts.length < 2 || !entry.quats || entry.quats.length < 2) {
            return false;
        }
        if (typeof evalFlightPathPosAcrossTurns === 'function') {
            evalFlightPathPosAcrossTurns(battleLog, u, 0.08, outPos, id);
            const q = (typeof getQuatAt === 'function')
                ? getQuatAt(frac, entry.quats)
                : entry.quats[Math.min(entry.quats.length - 1, Math.floor(frac * (entry.quats.length - 1)))];
            outQuat.copy(q);
            return true;
        }
        const p = (typeof getPosAt === 'function')
            ? getPosAt(frac, entry.pts, entry.quats)
            : entry.pts[Math.min(entry.pts.length - 1, Math.floor(frac * (entry.pts.length - 1)))];
        const q = (typeof getQuatAt === 'function')
            ? getQuatAt(frac, entry.quats)
            : entry.quats[Math.min(entry.quats.length - 1, Math.floor(frac * (entry.quats.length - 1)))];
        outPos.copy(p);
        outQuat.copy(q);
        return true;
    }

    const _samplePos = new THREE.Vector3();
    const _sampleQuat = new THREE.Quaternion();
    const _samplePosA = new THREE.Vector3();
    const _sampleQuatA = new THREE.Quaternion();
    const _samplePosB = new THREE.Vector3();
    const _sampleQuatB = new THREE.Quaternion();
    const _noseA = new THREE.Vector3();
    const _noseB = new THREE.Vector3();
    const _upA = new THREE.Vector3();
    const _wingA = new THREE.Vector3();
    const _wingB = new THREE.Vector3();
    const _prevCenter = new THREE.Vector3();
    const _tangent = new THREE.Vector3();
    const _toCam = new THREE.Vector3();
    const _camSide = new THREE.Vector3();

    function smooth01(e0, e1, x) {
        const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-4, e1 - e0)));
        return t * t * (3 - 2 * t);
    }

    /** Keep in sync with game.js createExhaust(): group z=-0.49, flameLength=2.0. */
    const EXHAUST_NOZZLE_Z = 0.49;
    const EXHAUST_FLAME_LENGTH = 2.0;

    /**
     * Opacity of the jet-facing ribbon tip: 0 through the afterburner gap, then
     * smoothstep over `featherDist` (羽化). Center-wake only — never the exhaust mesh.
     */
    function wakeHeadAlpha(pathDist, hideDist, featherDist) {
        const hide = Math.max(0, Number(hideDist) || 0);
        const feather = Math.max(1e-4, Number(featherDist) || 5);
        const d = Number(pathDist) || 0;
        if (d < hide) return 0;
        return smooth01(hide, hide + feather, d);
    }

    /**
     * Oldest-end fade. `age` 0 = newest (aircraft), 1 = oldest tail.
     * Full opacity until the last `tailFadeFrac` of the span, then pow falloff.
     */
    function wakeTailAlpha(age, tailFadeFrac) {
        const a = Math.max(0, Math.min(1, Number(age) || 0));
        const f = Math.max(0.02, Math.min(0.5, Number(tailFadeFrac) || 0.1));
        const remain = (1 - a) / f;
        if (remain <= 0) return 0;
        if (remain >= 1) return 1;
        return Math.pow(remain, 1.25);
    }

    /** World-unit gap from the current emitter so the ribbon does not overlap the plume. */
    function centerWakeHideDistance(team, c) {
        const k = c || cfg();
        let scaleZ = 1.0;
        const ex = team && team.wrapper && team.wrapper.userData && team.wrapper.userData.exhaust;
        if (ex && ex.group && ex.group.scale) {
            const z = Number(ex.group.scale.z);
            if (Number.isFinite(z)) scaleZ = Math.max(0.08, Math.min(2.2, z));
        }
        const nozzle = (ex && ex.group && Number.isFinite(Number(ex.group.position && ex.group.position.z)))
            ? Math.abs(Number(ex.group.position.z))
            : EXHAUST_NOZZLE_Z;
        return nozzle + EXHAUST_FLAME_LENGTH * scaleZ + k.centerWakeHideMargin;
    }

    /**
     * Evaluate aft center white wake intensity in [0, 1].
     * Smooth laminar contrail/wake requires attached forward airflow; during aerodynamic
     * stall or collapsed forward airspeed it breaks up and fades away.
     */
    function centerWakeIntensity(metrics) {
        const m = metrics || {};
        const stallFactor = Math.max(0, Math.min(1, Number(m.stallFactor) || 0));
        const stallGate = 1 - smooth01(0.18, 0.62, stallFactor);
        if (stallGate <= 1e-4) return 0;
        const fwdSpeed = Number.isFinite(Number(m.forwardSpeed))
            ? Number(m.forwardSpeed)
            : (Number.isFinite(Number(m.speed)) ? Number(m.speed) : 5.0);
        // Calibrated to real physics.js per-turn flight distances (ECO≈2.5–3.2, MIL≈3.7–8.2, AB≈11–18 u/turn).
        const speedGate = smooth01(1.4, 3.6, fwdSpeed);
        return Math.max(0, Math.min(1, stallGate * speedGate));
    }

    /**
     * Evaluate wingtip condensation intensity in [0, 1] from aerodynamic maneuver metrics.
     * Triggers on:
     *   - Positive-G pull-ups (high pitch-up rate)
     *   - Steep climb attitude (while maintaining climb, not hard push-over)
     *   - Rolling maneuvers (high roll rate around nose axis)
     *   - Hard banked turns (high turn rate combined with bank angle)
     * Suppressed during straight/level cruise, gentle maneuvers, or aerodynamic stall/low forward airspeed.
     */
    function tipCondensationIntensity(metrics, c) {
        const m = metrics || {};
        const k = c || cfg();
        const stallFactor = Math.max(0, Math.min(1, Number(m.stallFactor) || 0));
        const stallGate = 1 - smooth01(0.15, 0.52, stallFactor);
        if (stallGate <= 1e-4) return 0;

        const fwdSpeed = Number.isFinite(Number(m.forwardSpeed))
            ? Number(m.forwardSpeed)
            : Number(m.speed);
        const speedFactor = Number.isFinite(fwdSpeed) ? smooth01(3.8, 6.2, fwdSpeed) : 1.0;
        if (speedFactor <= 1e-4) return 0;

        const pullRate = Number(m.pullRate) || 0;      // rad/turn (+ = pull-up, - = push-over)
        const rollRate = Math.abs(Number(m.rollRate) || 0); // rad/turn
        const turnRate = Math.abs(Number(m.turnRate) || 0); // rad/turn
        const climbDeg = Number(m.climbDeg) || 0;      // deg (+ = nose above horizon)
        const bankDeg = Math.abs(Number(m.bankDeg) || 0);   // deg

        const pullScore = smooth01(k.tipPullStartRad, k.tipPullFullRad, pullRate);
        const climbGate = pullRate > -0.25 ? 1.0 : 0.35;
        const climbScore = smooth01(k.tipClimbStartDeg, k.tipClimbFullDeg, climbDeg) * climbGate;
        const rollScore = smooth01(k.tipRollStartRad, k.tipRollFullRad, rollRate);
        const bankTurnScore = smooth01(k.tipTurnStartRad, k.tipTurnFullRad, turnRate)
            * smooth01(15, 32, bankDeg);

        return Math.max(0, Math.min(1, Math.max(pullScore, climbScore, rollScore, bankTurnScore) * speedFactor * stallGate));
    }

    function sampleCenterIntensityAtU(id, u) {
        if (!Array.isArray(battleLog) || !battleLog.length) return 1.0;
        const stallApi = (typeof window !== 'undefined' && window.AirArenaStallVfx) ? window.AirArenaStallVfx : null;
        if (stallApi && typeof stallApi.sampleStallAtU === 'function') {
            const st = stallApi.sampleStallAtU(id, u);
            return centerWakeIntensity({ stallFactor: st.stallFactor, forwardSpeed: st.forwardSpeed });
        }
        return 1.0;
    }

    /** Sample local aerodynamic maneuver intensity at timeline cursor `u` from battleLog poses. */
    function sampleTipIntensityAtU(id, u, c) {
        if (!Array.isArray(battleLog) || !battleLog.length) return 0;
        const maxU = battleLog.length;
        const halfDu = 0.025;
        const u0 = Math.max(0, u - halfDu);
        const u1 = Math.min(maxU, u + halfDu);
        const du = u1 - u0;
        if (du < 1e-4) return 0;
        if (!samplePoseAtU(id, u0, _samplePosA, _sampleQuatA)) return 0;
        if (!samplePoseAtU(id, u1, _samplePosB, _sampleQuatB)) return 0;

        _noseA.set(0, 0, 1).applyQuaternion(_sampleQuatA).normalize();
        _noseB.set(0, 0, 1).applyQuaternion(_sampleQuatB).normalize();
        _upA.set(0, 1, 0).applyQuaternion(_sampleQuatA).normalize();
        _wingA.set(1, 0, 0).applyQuaternion(_sampleQuatA).normalize();
        _wingB.set(1, 0, 0).applyQuaternion(_sampleQuatB).normalize();

        const pullRate = Math.atan2(_noseB.dot(_upA), Math.max(1e-4, _noseB.dot(_noseA))) / du;
        const rollRate = Math.abs(Math.atan2(_wingB.dot(_upA), Math.max(1e-4, _wingB.dot(_wingA)))) / du;
        const turnRate = Math.abs(Math.atan2(_noseB.dot(_wingA), Math.max(1e-4, _noseB.dot(_noseA)))) / du;
        const climbDeg = Math.asin(Math.max(-1, Math.min(1, _noseB.y))) * (180 / Math.PI);
        const bankDeg = Math.abs(Math.asin(Math.max(-1, Math.min(1, _wingB.y)))) * (180 / Math.PI);
        _tmpVel.subVectors(_samplePosB, _samplePosA).divideScalar(du);
        const speed = _tmpVel.length();
        const forwardSpeed = _tmpVel.dot(_noseB);

        let stallFactor = 0;
        const stallApi = (typeof window !== 'undefined' && window.AirArenaStallVfx) ? window.AirArenaStallVfx : null;
        if (stallApi && typeof stallApi.sampleStallAtU === 'function') {
            stallFactor = stallApi.sampleStallAtU(id, u).stallFactor;
        }

        return tipCondensationIntensity({ pullRate, rollRate, turnRate, climbDeg, bankDeg, speed, forwardSpeed, stallFactor }, c);
    }

    /**
     * Per-turn baked wake cache on `battleLog[tIdx]._condWakeCache[id]`.
     * Historical turns (`0 .. N-2`) never change once resolved, so caching 32 samples/turn
     * of `(pos, quat, centerIntensity, tipIntensity)` in flat Float32Arrays eliminates
     * ~1,500 redundant cross-turn Bezier + stall + maneuver evaluations and ~14,000
     * temporary object allocations per frame across 12-turn wakes!
     */
    const _cachePos = new THREE.Vector3();
    const _cacheQuat = new THREE.Quaternion();

    function getTurnWakeCache(id, tIdx, c) {
        if (!Array.isArray(battleLog) || tIdx < 0 || tIdx >= battleLog.length) return null;
        const turnLog = battleLog[tIdx];
        const entry = turnLog && turnLog[id];
        if (!entry || !Array.isArray(entry.pts) || entry.pts.length < 2 || !Array.isArray(entry.quats) || entry.quats.length < 2) {
            return null;
        }
        const ptsLen = entry.pts.length;
        const lastPt = entry.pts[ptsLen - 1];
        const hasNext = (tIdx + 1 < battleLog.length && !!(battleLog[tIdx + 1] && battleLog[tIdx + 1][id])) ? 1 : 0;
        const samples = Math.max(16, Math.min(48, Number(c && c.centerWakeSamplesPerTurn) || 32));
        const endX = lastPt ? Number(lastPt.x) || 0 : 0;
        const endY = lastPt ? Number(lastPt.y) || 0 : 0;
        const endZ = lastPt ? Number(lastPt.z) || 0 : 0;

        if (!turnLog._condWakeCache) turnLog._condWakeCache = Object.create(null);
        let rec = turnLog._condWakeCache[id];
        if (rec
            && rec.samples === samples
            && rec.ptsRef === entry.pts
            && rec.ptsLen === ptsLen
            && rec.hasNext === hasNext
            && rec.endX === endX && rec.endY === endY && rec.endZ === endZ) {
            return rec;
        }

        const count = samples + 1;
        const posArr = (rec && rec.posArr && rec.posArr.length === count * 3) ? rec.posArr : new Float32Array(count * 3);
        const quatArr = (rec && rec.quatArr && rec.quatArr.length === count * 4) ? rec.quatArr : new Float32Array(count * 4);
        const centerInt = (rec && rec.centerInt && rec.centerInt.length === count) ? rec.centerInt : new Float32Array(count);
        const tipInt = (rec && rec.tipInt && rec.tipInt.length === count) ? rec.tipInt : new Float32Array(count);

        for (let k = 0; k < count; k++) {
            const frac = k / samples;
            // Clamp exact 1.0 inside turn `tIdx` when `tIdx < battleLog.length - 1` so `Math.floor(u)` stays `tIdx`
            const u = (k === samples && tIdx + 1 < battleLog.length) ? (tIdx + 0.999999) : (tIdx + frac);
            samplePoseAtU(id, u, _cachePos, _cacheQuat);
            const p3 = k * 3;
            posArr[p3] = _cachePos.x;
            posArr[p3 + 1] = _cachePos.y;
            posArr[p3 + 2] = _cachePos.z;
            const q4 = k * 4;
            quatArr[q4] = _cacheQuat.x;
            quatArr[q4 + 1] = _cacheQuat.y;
            quatArr[q4 + 2] = _cacheQuat.z;
            quatArr[q4 + 3] = _cacheQuat.w;
            centerInt[k] = sampleCenterIntensityAtU(id, u);
            tipInt[k] = sampleTipIntensityAtU(id, u, c);
        }

        rec = {
            samples,
            ptsRef: entry.pts,
            ptsLen,
            hasNext,
            endX,
            endY,
            endZ,
            posArr,
            quatArr,
            centerInt,
            tipInt
        };
        turnLog._condWakeCache[id] = rec;
        return rec;
    }

    function aircraftIdsOnTurn(turnLog) {
        if (!turnLog || typeof turnLog !== 'object') return [];
        const ids = [];
        const keys = Object.keys(turnLog);
        for (let i = 0; i < keys.length; i++) {
            const id = keys[i];
            if (id.charAt(0) === '_') continue;
            const entry = turnLog[id];
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
            if (!Array.isArray(entry.pts) || entry.pts.length < 2) continue;
            if (!Array.isArray(entry.quats) || entry.quats.length < 2) continue;
            ids.push(id);
        }
        return ids;
    }

    /**
     * Eagerly bake `_condWakeCache` for a turn (and previous turn when `hasNext` flips)
     * so the first anim / replay frame does not pay Bezier+intensity cost mid-frame.
     * Idempotent: cache hits return immediately.
     */
    function prebakeWakeCacheJobs(opts) {
        if (!Array.isArray(battleLog) || battleLog.length === 0) return { jobs: [], turns: [] };
        let tIdx = (opts && Number.isFinite(Number(opts.tIdx)))
            ? Math.floor(Number(opts.tIdx))
            : (battleLog.length - 1);
        tIdx = Math.max(0, Math.min(battleLog.length - 1, tIdx));
        const alsoPrev = !opts || opts.alsoPrev !== false;
        const turns = [tIdx];
        if (alsoPrev && tIdx > 0) turns.push(tIdx - 1);
        const jobs = [];
        for (let ti = 0; ti < turns.length; ti++) {
            const turnLog = battleLog[turns[ti]];
            const ids = aircraftIdsOnTurn(turnLog);
            for (let i = 0; i < ids.length; i++) {
                jobs.push({ id: ids[i], tIdx: turns[ti] });
            }
        }
        return { jobs, turns };
    }

    function prebakeWakeCaches(opts) {
        const c = cfg();
        const plan = prebakeWakeCacheJobs(opts);
        let baked = 0;
        for (let i = 0; i < plan.jobs.length; i++) {
            const j = plan.jobs[i];
            if (getTurnWakeCache(j.id, j.tIdx, c)) baked += 1;
        }
        return { baked, turns: plan.turns };
    }

    /**
     * Time-sliced wake prebake (e.g. when a new turn flips `hasNext` on the prior log).
     * Avoids a single-frame hitch at round boundaries before combat anim starts.
     */
    function prebakeWakeCachesAsync(opts, done) {
        const c = cfg();
        const plan = prebakeWakeCacheJobs(opts);
        if (!plan.jobs.length) {
            if (typeof done === 'function') done();
            return;
        }
        const budgetMs = 6;
        let i = 0;
        const tick = () => {
            const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            while (i < plan.jobs.length) {
                const j = plan.jobs[i];
                getTurnWakeCache(j.id, j.tIdx, c);
                i += 1;
                if (typeof performance !== 'undefined' && performance.now() - t0 >= budgetMs) break;
            }
            if (i < plan.jobs.length) {
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
                else setTimeout(tick, 0);
            } else if (typeof done === 'function') done();
        };
        tick();
    }

    /** Bake the newest N turns (default 12) — used when entering ACMI with a full log. */
    function prebakeRecentWakeCaches(windowTurns) {
        if (!Array.isArray(battleLog) || battleLog.length === 0) return { baked: 0 };
        const n = Math.max(1, Math.min(16, Number(windowTurns) || 12));
        const end = battleLog.length - 1;
        const start = Math.max(0, end - n + 1);
        let baked = 0;
        for (let ti = start; ti <= end; ti++) {
            baked += prebakeWakeCaches({ tIdx: ti, alsoPrev: false }).baked;
        }
        return { baked, from: start, to: end };
    }

    const _cachedSampleOut = { centerInt: 1, tipInt: 0 };
    function sampleCachedWakeAtU(id, u, c, outPos, outQuat) {
        if (u < 0 || !Array.isArray(battleLog) || !battleLog.length) return null;
        let tIdx = Math.floor(u);
        let frac = u - tIdx;
        if (tIdx >= battleLog.length) {
            tIdx = battleLog.length - 1;
            frac = 1.0;
        }
        const rec = getTurnWakeCache(id, tIdx, c);
        if (!rec) return null;

        const f = Math.max(0, Math.min(1, frac)) * rec.samples;
        const i0 = Math.min(rec.samples, Math.floor(f));
        const i1 = Math.min(rec.samples, i0 + 1);
        const t = f - i0;
        const invT = 1 - t;

        const p0 = i0 * 3, p1 = i1 * 3;
        outPos.set(
            rec.posArr[p0] * invT + rec.posArr[p1] * t,
            rec.posArr[p0 + 1] * invT + rec.posArr[p1 + 1] * t,
            rec.posArr[p0 + 2] * invT + rec.posArr[p1 + 2] * t
        );

        const q0 = i0 * 4, q1 = i1 * 4;
        const q0x = rec.quatArr[q0], q0y = rec.quatArr[q0 + 1], q0z = rec.quatArr[q0 + 2], q0w = rec.quatArr[q0 + 3];
        let q1x = rec.quatArr[q1], q1y = rec.quatArr[q1 + 1], q1z = rec.quatArr[q1 + 2], q1w = rec.quatArr[q1 + 3];
        if (q0x * q1x + q0y * q1y + q0z * q1z + q0w * q1w < 0) {
            q1x = -q1x; q1y = -q1y; q1z = -q1z; q1w = -q1w;
        }
        let qx = q0x * invT + q1x * t;
        let qy = q0y * invT + q1y * t;
        let qz = q0z * invT + q1z * t;
        let qw = q0w * invT + q1w * t;
        const qLen = Math.hypot(qx, qy, qz, qw) || 1;
        outQuat.set(qx / qLen, qy / qLen, qz / qLen, qw / qLen);

        _cachedSampleOut.centerInt = rec.centerInt[i0] * invT + rec.centerInt[i1] * t;
        _cachedSampleOut.tipInt = rec.tipInt[i0] * invT + rec.tipInt[i1] * t;
        return _cachedSampleOut;
    }

    // Reusable buffer of timeline `u` sample coordinates (max 512)
    const _uStepsBuf = new Float64Array(520);

    /**
     * Build a white vapor ribbon from `uNow` backward over `spanTurns`,
     * emitted at `localOffset` ([x, y, z] in wrapper-local coordinates).
     * Uses billboard-assisted width so ribbons stay visible from top-down AND edge-on bank angles.
     * Optional `intensityFn(u)` modulates per-segment visibility/width for maneuver-gated wingtip trails.
     * Optional `ribbonOpts`: { hideDist, featherDist, tailFadeTurns, samplesPerTurn, intensityKind, cfgRef, adaptiveFarSamplesPerTurn }
     *   hideDist/featherDist skip the afterburner overlap then smoothstep the jet-facing tip.
     */
    function buildHistoryRibbon(mesh, id, uNow, spanTurns, maxPts, localOffset, halfWidth, baseOpacity, fadePow, intensityFn, ribbonOpts) {
        if (!mesh || uNow <= 0.005 || spanTurns <= 0.01) {
            if (mesh) mesh.visible = false;
            return;
        }
        const uStart = Math.max(0, uNow - spanTurns);
        const actualSpan = uNow - uStart;
        if (actualSpan <= 0.005) {
            mesh.visible = false;
            return;
        }

        const opts = ribbonOpts || {};
        const hideDist = Math.max(0, Number(opts.hideDist) || 0);
        const featherDist = Math.max(0, Number(opts.featherDist) || 0);
        const tailFadeTurns = Math.max(0, Number(opts.tailFadeTurns) || 0);
        const samplesPerTurn = Math.max(8, Number(opts.samplesPerTurn) || 24);
        const farSpt = Number(opts.adaptiveFarSamplesPerTurn) || 0;
        const intensityKind = opts.intensityKind || '';
        const cfgRef = opts.cfgRef || null;

        let uCount = 0;
        if (farSpt > 0 && actualSpan > 2.5) {
            // High density (32/turn) over newest 2.5 turns for crisp head gap, feathering & tight turns;
            // coarser density (14/turn) across older turns 2.5..12 (~45% fewer vertices & buffer uploads).
            const nearSpan = Math.min(actualSpan, 2.5);
            const nearSegs = Math.max(8, Math.round(nearSpan * samplesPerTurn));
            const farSpan = actualSpan - nearSpan;
            const farSegs = Math.max(2, Math.round(farSpan * farSpt));
            const totalCap = Math.min(maxPts, _uStepsBuf.length);
            for (let i = 0; i <= nearSegs && uCount < totalCap; i++) {
                _uStepsBuf[uCount++] = uNow - (i / nearSegs) * nearSpan;
            }
            const uSplit = uNow - nearSpan;
            for (let j = 1; j <= farSegs && uCount < totalCap; j++) {
                _uStepsBuf[uCount++] = uSplit - (j / farSegs) * farSpan;
            }
        } else {
            const segs = Math.max(8, Math.min(maxPts - 1, Math.round(actualSpan * samplesPerTurn)));
            for (let i = 0; i <= segs; i++) {
                _uStepsBuf[uCount++] = uNow - (i / segs) * actualSpan;
            }
        }

        const posArr = mesh.geometry.attributes.position.array;
        const uvArr = mesh.geometry.attributes.uv.array;
        const cam = (typeof camera !== 'undefined') ? camera : null;
        let valid = 0;
        let maxIntensity = 0;
        let pathDist = 0;
        let havePrev = false;

        for (let i = 0; i < uCount; i++) {
            const u = _uStepsBuf[i];
            let intensity = 1.0;
            const cached = intensityKind ? sampleCachedWakeAtU(id, u, cfgRef, _samplePos, _sampleQuat) : null;
            if (cached) {
                intensity = intensityKind === 'center' ? cached.centerInt : cached.tipInt;
                intensity = Math.max(0, Math.min(1, intensity));
            } else {
                if (!samplePoseAtU(id, u, _samplePos, _sampleQuat)) break;
                intensity = intensityFn ? Math.max(0, Math.min(1, intensityFn(u))) : 1.0;
            }

            const age = Math.min(1, Math.max(0, (uNow - u) / spanTurns));
            if (intensity > maxIntensity) maxIntensity = intensity;

            _tmpLocal.set(Number(localOffset[0]) || 0, Number(localOffset[1]) || 0, Number(localOffset[2]) || 0);
            _tmpCenter.copy(_tmpLocal).applyQuaternion(_sampleQuat).add(_samplePos);

            if (havePrev) pathDist += _tmpCenter.distanceTo(_prevCenter);
            havePrev = true;

            // Wing-horizontal basis blended with camera-facing perpendicular so steep banks never collapse to 0px.
            _tmpWing.set(1, 0, 0).applyQuaternion(_sampleQuat).normalize();
            if (cam) {
                if (i === 0) {
                    _tangent.set(0, 0, 1).applyQuaternion(_sampleQuat).normalize();
                } else {
                    _tangent.subVectors(_prevCenter, _tmpCenter);
                    if (_tangent.lengthSq() < 1e-8) _tangent.set(0, 0, 1).applyQuaternion(_sampleQuat);
                    _tangent.normalize();
                }
                _toCam.subVectors(cam.position, _tmpCenter).normalize();
                _camSide.crossVectors(_tangent, _toCam);
                if (_camSide.lengthSq() > 1e-6) {
                    _camSide.normalize();
                    if (_camSide.dot(_tmpWing) < 0) _camSide.negate();
                    _tmpWing.lerp(_camSide, 0.65).normalize();
                }
            }
            _prevCenter.copy(_tmpCenter);

            const headAlpha = hideDist > 0
                ? wakeHeadAlpha(pathDist, hideDist, featherDist)
                : 1;
            // Keep the alpha-0 vertex at the gap so the mesh does not start as a hard opaque cut.
            if (hideDist > 0 && pathDist < hideDist - 1e-4) continue;

            const widthScale = intensityFn ? (0.35 + 0.65 * intensity) : 1.0;
            const featherWidth = hideDist > 0 ? (0.12 + 0.88 * headAlpha) : 1;
            const w = halfWidth * widthScale * (1.0 + age * 0.35) * featherWidth;
            _tmpWing.multiplyScalar(w);

            const idx = valid * 2;
            posArr[idx * 3 + 0] = _tmpCenter.x + _tmpWing.x;
            posArr[idx * 3 + 1] = _tmpCenter.y + _tmpWing.y;
            posArr[idx * 3 + 2] = _tmpCenter.z + _tmpWing.z;
            posArr[idx * 3 + 3] = _tmpCenter.x - _tmpWing.x;
            posArr[idx * 3 + 4] = _tmpCenter.y - _tmpWing.y;
            posArr[idx * 3 + 5] = _tmpCenter.z - _tmpWing.z;

            // CanvasTexture flipY=true in Three r128: UV v=1 samples canvas top (y=0, full alpha), v=0 samples bottom (y=127, transparent).
            const tailAlpha = tailFadeTurns > 0
                ? wakeTailAlpha(age, tailFadeTurns / Math.max(1e-3, spanTurns))
                : Math.pow(1 - age, fadePow);
            const vCoord = Math.max(0, Math.min(1, tailAlpha * headAlpha * intensity));
            uvArr[idx * 2 + 0] = 0;
            uvArr[idx * 2 + 1] = vCoord;
            uvArr[idx * 2 + 2] = 1;
            uvArr[idx * 2 + 3] = vCoord;
            valid++;
        }

        if (valid > 1 && maxIntensity > 0.03) {
            mesh.geometry.setDrawRange(0, (valid - 1) * 6);
            mesh.geometry.attributes.position.needsUpdate = true;
            mesh.geometry.attributes.uv.needsUpdate = true;
            if (mesh.material) mesh.material.opacity = baseOpacity;
            mesh.visible = true;
        } else {
            mesh.visible = false;
        }
    }

    function estimateFlightLoad(wrapper, fx, dtSec) {
        let speed = 0;
        if (fx.prevPos && dtSec > 1e-4) {
            _tmpVel.subVectors(wrapper.position, fx.prevPos).divideScalar(dtSec);
            speed = _tmpVel.length();
        }
        let pitchRate = 0;
        if (fx.prevQuat && dtSec > 1e-4) {
            _tmpNose.set(0, 0, 1).applyQuaternion(wrapper.quaternion);
            _tmpUp.set(0, 1, 0).applyQuaternion(wrapper.quaternion);
            _tmpA.set(0, 0, 1).applyQuaternion(fx.prevQuat);
            _tmpB.copy(_tmpNose).sub(_tmpA);
            pitchRate = Math.abs(_tmpB.dot(_tmpUp) / Math.max(dtSec, 1e-3));
        }
        let pathAoa = 0;
        if (fx.prevVel && speed > 0.08 && fx.prevVel.lengthSq() > 1e-4) {
            _tmpA.copy(fx.prevVel).normalize();
            _tmpB.copy(_tmpVel).normalize();
            const dot = Math.max(-1, Math.min(1, _tmpA.dot(_tmpB)));
            pathAoa = Math.acos(dot) / Math.max(dtSec, 1e-3) * 0.35;
        }
        return { aoa: Math.max(pitchRate, pathAoa), speed };
    }

    const _invWrapperQ = (typeof THREE !== 'undefined' && THREE.Quaternion) ? new THREE.Quaternion() : null;

    function updateLeFog(fx, aoa, c, now, wrapper) {
        const span = Math.max(1e-3, c.aoaFogFull - c.aoaFogStart);
        let t = (aoa - c.aoaFogStart) / span;
        t = Math.max(0, Math.min(1, t));
        t = t * t * (3 - 2 * t);
        const pulse = 0.92 + 0.08 * Math.sin(now * 0.009);
        const opacity = t * c.leFogMaxOpacity * pulse;
        const camQ = (typeof camera !== 'undefined' && camera) ? camera.quaternion : null;
        if (camQ && wrapper && wrapper.quaternion && _invWrapperQ) {
            _invWrapperQ.copy(wrapper.quaternion).invert().multiply(camQ);
        }

        fx.fogSprites.forEach((spr, i) => {
            if (opacity < 0.02) {
                spr.visible = false;
                if (spr.material) spr.material.opacity = 0;
                return;
            }
            spr.visible = true;
            if (spr.material) {
                spr.material.opacity = opacity * (0.75 + 0.25 * Math.sin(now * 0.011 + i));
            }
            const grow = c.leFogScale * (0.7 + 0.55 * t) * (0.9 + 0.15 * ((i % 3) / 2));
            spr.scale.setScalar(grow);
            if (camQ) {
                if (wrapper && wrapper.quaternion && _invWrapperQ) {
                    spr.quaternion.copy(_invWrapperQ);
                } else {
                    spr.quaternion.copy(camQ);
                }
            }
        });
    }

    function isAliveAtCursor(id, uNow) {
        if (uNow == null || typeof battleLog === 'undefined' || !Array.isArray(battleLog) || !battleLog.length) {
            return true;
        }
        const stepsPerTurn = (typeof CONFIG !== 'undefined' && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
        const turnIdx = Math.min(battleLog.length - 1, Math.max(0, Math.floor(uNow)));
        const frac = Math.max(0, Math.min(1, uNow - turnIdx));
        const stepIdx = Math.min(stepsPerTurn, Math.floor(frac * stepsPerTurn));
        const log = battleLog[turnIdx];
        if (!log || !log[id] || !Array.isArray(log[id].pts) || log[id].pts.length < 2) return false;
        if (log.hpTrack && Array.isArray(log.hpTrack[id]) && log.hpTrack[id].length > 0) {
            const hp = Number(log.hpTrack[id][Math.min(log.hpTrack[id].length - 1, stepIdx)]);
            if (Number.isFinite(hp) && hp <= 0) return false;
        }
        return true;
    }

    function activeIds() {
        if (typeof GameContext !== 'undefined' && GameContext.getActiveMatchIds) {
            return GameContext.getActiveMatchIds();
        }
        return ['red', 'blue'];
    }

    function updateCondensationVfx() {
        const c = cfg();
        if (!c.enabled || typeof teams === 'undefined') return;

        const now = performance.now();
        const dtSec = lastNow ? Math.min(0.05, Math.max(0.008, (now - lastNow) / 1000)) : 0.016;
        lastNow = now;

        const uNow = currentTimelineCursor();
        const inFlightAnim = isFlightAnimActive();
        const isReplay = (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode())
            || !!(typeof window !== 'undefined' && window.replayMode);
        // Live MultiView split: wakes stay visible by default (CONFIG.visuals.condensation.hideWakesInSplit).
        // ACMI replay draws a single director camera even if pane IDs are still open.
        const splitView = !!(typeof window !== 'undefined' && window.AirArenaMultiView && window.AirArenaMultiView.isSplit && window.AirArenaMultiView.isSplit());
        const hideWakesInSplitCfg = !!(c && c.hideWakesInSplit);
        const hideWakesForSplit = splitView && !isReplay && hideWakesInSplitCfg;

        ensureSharedMats();
        const ids = activeIds();
        ids.forEach((id) => {
            const team = teams[id];
            const aliveNow = isReplay ? isAliveAtCursor(id, uNow) : !(team && team.isDestroyed);
            if (!team || !team.wrapper || !aliveNow || team.matchActive === false || !team.wrapper.visible) {
                if (team && team.wrapper && team.wrapper.userData.condensation) {
                    hideAllMeshes(team.wrapper.userData.condensation);
                }
                return;
            }

            const fx = ensureFx(team);
            if (!fx) return;
            const vis = aircraftVisuals(team);

            // 1) White wake ribbons behind the aircraft (from battleLog history — never on planning ghost).
            if (uNow == null || uNow <= 0.005 || hideWakesForSplit) {
                if (fx.center) fx.center.visible = false;
                if (fx.left) fx.left.visible = false;
                if (fx.right) fx.right.visible = false;
                fx._lastWakeSig = '';
            } else {
                const centerEmitter = [0, vis.engineOffsetY, 0];
                const hideDist = centerWakeHideDistance(team, c);
                let hpNow = Number(team.hp);
                if (typeof window !== 'undefined' && window.AirArenaDamageVfx
                    && typeof window.AirArenaDamageVfx.visualHp === 'function') {
                    hpNow = window.AirArenaDamageVfx.visualHp(id, team);
                }
                const dmg = (typeof CONFIG !== 'undefined' && CONFIG.visuals && CONFIG.visuals.damage) || {};
                const heavyWake = (typeof window !== 'undefined' && window.AirArenaDamageVfx
                    && typeof window.AirArenaDamageVfx.band === 'function')
                    ? window.AirArenaDamageVfx.band(hpNow) === 'heavy'
                    : (hpNow > 0 && hpNow <= 30);
                const wakeWidthMul = heavyWake
                    ? (Number.isFinite(Number(dmg.wakeWidthMul)) ? Number(dmg.wakeWidthMul) : 2.6)
                    : 1;
                const hex = (typeof window !== 'undefined' && window.AirArenaDamageVfx
                    && typeof window.AirArenaDamageVfx.wakeHex === 'function')
                    ? window.AirArenaDamageVfx.wakeHex(hpNow)
                    : (heavyWake ? 0x6f6a64 : 0xffffff);

                // Dirty-skip during static planning idle when cursor, camera, exhaust gap, and damage band are unchanged.
                const cam = (typeof camera !== 'undefined' && camera) ? camera : null;
                let skipStaticRebuild = false;
                if (!inFlightAnim && !isReplay && cam) {
                    const cp = cam.position;
                    const wakeSig = `${uNow.toFixed(4)}|${Math.round(cp.x * 50)},${Math.round(cp.y * 50)},${Math.round(cp.z * 50)}|${hideDist.toFixed(2)}|${wakeWidthMul}|${hex}|${battleLog.length}`;
                    if (fx._lastWakeSig === wakeSig) {
                        skipStaticRebuild = true;
                    } else {
                        fx._lastWakeSig = wakeSig;
                    }
                } else {
                    fx._lastWakeSig = '';
                }

                if (!skipStaticRebuild) {
                    const centerIntensityFn = (u) => sampleCenterIntensityAtU(id, u);
                    const tipIntensityFn = (u) => sampleTipIntensityAtU(id, u, c);
                    buildHistoryRibbon(
                        fx.center, id, uNow,
                        c.centerWakeTurns, c.vortexPts,
                        centerEmitter, c.centerWakeWidth * 0.5 * wakeWidthMul,
                        c.centerWakeOpacity, 1.15, centerIntensityFn,
                        {
                            hideDist,
                            featherDist: c.centerWakeFeatherDist,
                            tailFadeTurns: c.centerWakeTailFadeTurns,
                            samplesPerTurn: c.centerWakeSamplesPerTurn,
                            adaptiveFarSamplesPerTurn: 14,
                            intensityKind: 'center',
                            cfgRef: c
                        }
                    );
                    buildHistoryRibbon(
                        fx.left, id, uNow,
                        c.tipWakeTurns, c.vortexPts,
                        vis.wingTipL, c.tipWakeWidth * 0.5, c.tipWakeOpacity, 0.95, tipIntensityFn,
                        { samplesPerTurn: 24, intensityKind: 'tip', cfgRef: c }
                    );
                    buildHistoryRibbon(
                        fx.right, id, uNow,
                        c.tipWakeTurns, c.vortexPts,
                        vis.wingTipR, c.tipWakeWidth * 0.5, c.tipWakeOpacity, 0.95, tipIntensityFn,
                        { samplesPerTurn: 24, intensityKind: 'tip', cfgRef: c }
                    );
                }
                if (fx.center && fx.center.material && fx.center.material.color) {
                    fx.center.material.color.setHex(hex);
                    if (hex !== 0xffffff) {
                        const ashOp = Number(dmg.wakeOpacity);
                        fx.center.material.opacity = Number.isFinite(ashOp) ? ashOp : 0.96;
                        if (ashFadeTex && fx.center.material.map !== ashFadeTex) {
                            fx.center.material.map = ashFadeTex;
                            fx.center.material.needsUpdate = true;
                        }
                    } else if (wakeFadeTex && fx.center.material.map !== wakeFadeTex) {
                        fx.center.material.map = wakeFadeTex;
                        fx.center.material.needsUpdate = true;
                    }
                }
            }

            // 2) High-AoA leading-edge fog — ONLY during high-speed combat animation / replay (suppressed in stall).
            if (!inFlightAnim && c.onlyDuringFlightAnim) {
                hideFog(fx);
                fx.wasFlight = false;
                fx.prevVel = null;
                return;
            }

            if (!fx.wasFlight) {
                fx.prevPos = team.wrapper.position.clone();
                fx.prevQuat = team.wrapper.quaternion.clone();
                fx.prevVel = null;
                fx.wasFlight = true;
                hideFog(fx);
                return;
            }

            const { aoa, speed } = estimateFlightLoad(team.wrapper, fx, dtSec);
            const stallApiNow = (typeof window !== 'undefined' && window.AirArenaStallVfx) ? window.AirArenaStallVfx : null;
            const stallNow = (stallApiNow && typeof stallApiNow.sampleStallAtU === 'function')
                ? stallApiNow.sampleStallAtU(id, uNow)
                : { stallFactor: team.stalled ? 1 : 0, forwardSpeed: speed };
            const fogGate = (1 - smooth01(0.18, 0.45, stallNow.stallFactor)) * smooth01(4.5, 9.5, stallNow.forwardSpeed);
            fx.aoa = aoa;
            updateLeFog(fx, (speed > 0.03 && fogGate > 0.05) ? aoa * fogGate : 0, c, now, team.wrapper);

            if (!fx.prevPos) fx.prevPos = team.wrapper.position.clone();
            else fx.prevPos.copy(team.wrapper.position);
            if (!fx.prevQuat) fx.prevQuat = team.wrapper.quaternion.clone();
            else fx.prevQuat.copy(team.wrapper.quaternion);
            if (!fx.prevVel) fx.prevVel = _tmpVel.clone();
            else fx.prevVel.copy(_tmpVel);
        });
    }

    function disposeTeamCondensation(team) {
        if (!team || !team.wrapper || !team.wrapper.userData.condensation) return;
        const fx = team.wrapper.userData.condensation;
        disposeMeshes([fx.center, fx.left, fx.right]);
        if (fx.fogGroup && fx.fogGroup.parent) fx.fogGroup.parent.remove(fx.fogGroup);
        fx.fogSprites.forEach((s) => {
            if (s.geometry) s.geometry.dispose();
            if (s.material) s.material.dispose();
        });
        delete team.wrapper.userData.condensation;
    }

    function warmup(teamsMap) {
        if (typeof THREE === 'undefined' || typeof document === 'undefined') return null;
        ensureSharedMats();
        const tMap = teamsMap || (typeof teams !== 'undefined' ? teams : null);
        const meshes = [];
        if (tMap) {
            const ids = Object.keys(tMap);
            for (let i = 0; i < ids.length; i++) {
                const team = tMap[ids[i]];
                if (!team || !team.wrapper) continue;
                const fx = ensureFx(team);
                if (fx && i === 0) {
                    if (fx.center) meshes.push(fx.center);
                    if (fx.fogSprites && fx.fogSprites[0]) meshes.push(fx.fogSprites[0]);
                }
                hideAllMeshes(fx);
            }
        }
        return {
            textures: [vaporTex, wakeFadeTex, ashFadeTex].filter(Boolean),
            meshes
        };
    }

    root.updateCondensationVfx = updateCondensationVfx;
    root.disposeTeamCondensation = disposeTeamCondensation;
    root.AirArenaCondensation = {
        estimateAoaFromNoseVel(noseDotVel) {
            const d = Math.max(-1, Math.min(1, Number(noseDotVel) || 0));
            return Math.acos(d);
        },
        fogAmount(aoa, start, full) {
            const s = Number(start) || 0.55;
            const f = Number(full) || 1.8;
            let t = (Number(aoa) - s) / Math.max(1e-3, f - s);
            t = Math.max(0, Math.min(1, t));
            return t * t * (3 - 2 * t);
        },
        tipCondensationIntensity,
        centerWakeIntensity,
        wakeHeadAlpha,
        wakeTailAlpha,
        centerWakeHideDistance,
        getTurnWakeCache,
        prebakeWakeCaches,
        prebakeWakeCachesAsync,
        prebakeRecentWakeCaches,
        warmup,
        cfg
    };
})(typeof window !== 'undefined' ? window : globalThis);
