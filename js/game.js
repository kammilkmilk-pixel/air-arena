// ============================================================================
// game.js - UI 橋樑、模型載入、主迴圈與 ACMI 重播系統 (無塵乾淨版)
// ============================================================================

const loader = new THREE.GLTFLoader();

// ============================================================================
// 🌟 尾焰生成器與模型掛載
// ============================================================================
function createExhaust() {
    const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 512;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 128, 512);
    ctx.fillStyle = '#fff'; ctx.shadowBlur = 10; ctx.shadowColor = '#fff';
    for(let y=30; y<512; y+=80) { ctx.beginPath(); ctx.ellipse(64,y,64,15,0,0,Math.PI*2); ctx.fill(); }
    const machTex = new THREE.CanvasTexture(canvas); machTex.wrapS = machTex.wrapT = THREE.RepeatWrapping; 
    
    const canvas2 = document.createElement('canvas'); canvas2.width = 128; canvas2.height = 256;
    const ctx2 = canvas2.getContext('2d'); ctx2.fillStyle = '#000'; ctx2.fillRect(0, 0, 128, 256);
    ctx2.fillStyle = '#fff'; ctx2.shadowBlur = 5; ctx2.shadowColor = '#fff';
    for(let i=0; i<30; i++) ctx2.fillRect(Math.random()*128, 0, 2+Math.random()*3, 256);
    const outerTex = new THREE.CanvasTexture(canvas2); outerTex.wrapS = outerTex.wrapT = THREE.RepeatWrapping;

    const exhaustGroup = new THREE.Group(); 
    exhaustGroup.position.set(0, -0.08, -0.49);
    
    const innerMat = new THREE.MeshBasicMaterial({ map: machTex, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const outerMat = new THREE.MeshBasicMaterial({ map: outerTex, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    
    const flameLength = 2.0;
    const flameRadiusScale = (typeof CONFIG !== 'undefined' && CONFIG.visual
        && Number.isFinite(Number(CONFIG.visual.afterburnerRadiusScale)))
        ? Number(CONFIG.visual.afterburnerRadiusScale) : 0.5;
    const geoOuter = new THREE.CylinderGeometry(0.12 * flameRadiusScale, 0.05 * flameRadiusScale, flameLength, 16, 32, true);
    const geoInner = new THREE.CylinderGeometry(0.06 * flameRadiusScale, 0.02 * flameRadiusScale, flameLength, 16, 32, true);
    
    function applyFlameGradient(geo, length) {
        const count = geo.attributes.position.count; const colors = new Float32Array(count * 3); const pos = geo.attributes.position;
        const cY = new THREE.Color(1,1,0.6), cO = new THREE.Color(1,0.4,0), cB = new THREE.Color(0,0.3,1), cBlk = new THREE.Color(0,0,0);
        let tC = new THREE.Color();
        for(let i=0; i<count; i++) {
            let r = 1.0 - ((pos.getY(i) + length/2) / length);
            if(r<0.2) tC.lerpColors(cY,cO,r/0.2); else if(r<0.6) tC.lerpColors(cO,cB,(r-0.2)/0.4); else tC.lerpColors(cB,cBlk,(r-0.6)/0.4);
            colors[i*3]=tC.r; colors[i*3+1]=tC.g; colors[i*3+2]=tC.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    applyFlameGradient(geoOuter, flameLength); applyFlameGradient(geoInner, flameLength);
    [geoOuter, geoInner].forEach(g => { g.rotateX(Math.PI/2); g.translate(0, 0, -flameLength/2); });
    
    exhaustGroup.add(new THREE.Mesh(geoOuter, outerMat)); exhaustGroup.add(new THREE.Mesh(geoInner, innerMat));

    return { group: exhaustGroup, machTex: machTex, outerTex: outerTex };
}

// Plume is a straight spike on the tail axis. In a turn the white wake follows
// the flight path, so a long afterburner flame sticks out of that curve.
// Aim the plume back along the velocity (into the wake) and shorten it as the
// heading diverges, so the straight flame stays inside the ribbon.
const _plumeVel = new THREE.Vector3();
const _plumeLocal = new THREE.Vector3();
const _plumeAft = new THREE.Vector3(0, 0, -1);
const _plumeNose = new THREE.Vector3();
const _plumeTarget = new THREE.Quaternion();
const _plumeSwing = new THREE.Quaternion();
const _plumeInv = new THREE.Quaternion();

function plumeWakeScale(exhaust, wrapper, now) {
    const pivot = (wrapper.userData && wrapper.userData.modelPivot) || wrapper;
    if (!exhaust.prevPos) exhaust.prevPos = new THREE.Vector3().copy(wrapper.position);
    const prevMs = exhaust.prevPlumeMs || now;
    exhaust.prevPlumeMs = now;
    const dt = Math.max(0.008, Math.min(0.05, (now - prevMs) / 1000));
    _plumeVel.subVectors(wrapper.position, exhaust.prevPos);
    exhaust.prevPos.copy(wrapper.position);

    let ang = 0;
    _plumeTarget.identity();
    const speed = _plumeVel.length();
    if (speed > 0.05 && speed < 40) {
        _plumeNose.set(0, 0, 1).applyQuaternion(wrapper.quaternion);
        if (_plumeVel.dot(_plumeNose) > speed * 0.35) {
            pivot.updateWorldMatrix(true, false);
            pivot.getWorldQuaternion(_plumeInv).invert();
            _plumeLocal.copy(_plumeVel).applyQuaternion(_plumeInv).multiplyScalar(-1);
            if (_plumeLocal.lengthSq() > 1e-8) {
                _plumeLocal.normalize();
                const dot = Math.max(-1, Math.min(1, _plumeAft.dot(_plumeLocal)));
                if (dot > -0.95) {
                    ang = Math.acos(dot);
                    _plumeTarget.setFromUnitVectors(_plumeAft, _plumeLocal);
                    const maxBend = 0.52;
                    if (ang > maxBend) {
                        _plumeSwing.identity();
                        _plumeSwing.slerp(_plumeTarget, maxBend / ang);
                        _plumeTarget.copy(_plumeSwing);
                    }
                }
            }
        }
    }
    const k = 1 - Math.exp(-10 * dt);
    exhaust.group.quaternion.slerp(_plumeTarget, k);
    const shorten = ang <= 0.12 ? 1 : (1 - 0.58 * Math.max(0, Math.min(1, (ang - 0.12) / 0.58)));
    if (exhaust.wakeScale == null) exhaust.wakeScale = shorten;
    else exhaust.wakeScale += (shorten - exhaust.wakeScale) * k;
    return exhaust.wakeScale;
}

function setupModel(gltfOrScene, x, z, yRot) {
    const source = gltfOrScene.scene || gltfOrScene;
    const model = source.clone(true);

    // Pre-update display path: keep GLTF materials (MeshStandard + COLOR_0), only clone.
    // Do not replace with MeshBasic — that flattened Tinkercad paint.
    model.traverse(c => {
        if (c.isMesh && c.material) {
            c.castShadow = true;
            c.receiveShadow = true;
            c.material = c.material.clone();
            if (c.material.color) { c.userData.origColor = c.material.color.getHex(); }
        }
    });

    const box = new THREE.Box3().setFromObject(model); const scale = 1.2 / Math.max(box.getSize(new THREE.Vector3()).x, box.getSize(new THREE.Vector3()).y, box.getSize(new THREE.Vector3()).z); model.scale.set(scale, scale, scale); const center = box.getCenter(new THREE.Vector3()); model.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
    const modelPivot = new THREE.Group();
    modelPivot.name = 'aircraftModelPivot';
    modelPivot.add(model);
    const wrapper = new THREE.Group();
    wrapper.add(modelPivot);
    wrapper.userData.modelPivot = modelPivot;

    let exhaust = createExhaust();
    modelPivot.add(exhaust.group);
    wrapper.userData.exhaust = exhaust;

    wrapper.position.set(x, 45, z); wrapper.rotation.y = yRot; wrapper.userData.logicalQuat = wrapper.quaternion.clone(); scene.add(wrapper);
    return wrapper;
}

function loadModelAsync(url) {
    return new Promise((resolve, reject) => {
        loader.load(url, resolve, undefined, reject);
    });
}

async function loadModelWithFallback(url, fallbackColor) {
    try {
        return await loadModelAsync(url);
    } catch (error) {
        console.warn(`⚠ 模型缺失 (${url})，使用程序替代機型。`, error);
        return window.AssetFallbacks.createProceduralAircraftGltf(fallbackColor);
    }
}

/**
 * Normalize a store GLB into a pylon-ready base mesh using CONFIG.weapons[id].model.
 * Offsets are pylon/aircraft-local and uncapped:
 *   X = left/right, Y = up/down, Z = aft/forward (nose = +Z).
 */
function prepareStoreMeshBase(gltf, weaponId, fallbackScale, fallbackRotX) {
    if (!gltf || !gltf.scene) return null;
    const m = gltf.scene;
    const cfg = (CONFIG.weapons && CONFIG.weapons[weaponId] && CONFIG.weapons[weaponId].model) || {};
    const wantScale = Number.isFinite(Number(cfg.scale)) ? Number(cfg.scale) : fallbackScale;
    const rotX = Number.isFinite(Number(cfg.rotX)) ? Number(cfg.rotX) : fallbackRotX;
    const rotY = Number.isFinite(Number(cfg.rotY)) ? Number(cfg.rotY) : 0;
    const rotZ = Number.isFinite(Number(cfg.rotZ)) ? Number(cfg.rotZ) : 0;
    const ox = Number.isFinite(Number(cfg.offsetX)) ? Number(cfg.offsetX) : 0;
    const oy = Number.isFinite(Number(cfg.offsetY)) ? Number(cfg.offsetY) : 0;
    const oz = Number.isFinite(Number(cfg.offsetZ)) ? Number(cfg.offsetZ) : 0;
    // Store tint (aircraft paint path unchanged). Rocket = metal; bomb = olive.
    let tint = 0xdddddd;
    let metal = 0.15;
    let rough = 0.55;
    if (weaponId === 'rocket') {
        tint = 0x9aa3ad;
        metal = 0.85;
        rough = 0.28;
    } else if (weaponId === 'bomb') {
        tint = 0x556b2f; // olive drab
        metal = 0.08;
        rough = 0.72;
    } else if (weaponId === 'fox1' || weaponId === 'fox2') {
        tint = 0xc8c8c8;
        metal = 0.55;
        rough = 0.4;
    }
    m.traverse((c) => {
        if (!c.isMesh) return;
        c.material = new THREE.MeshStandardMaterial({
            color: tint,
            metalness: metal,
            roughness: rough,
            flatShading: false
        });
        if (c.geometry && !c.geometry.attributes.normal) {
            c.geometry.computeVertexNormals();
        }
    });
    // Unit-normalize → rotate → re-center → apply free XYZ nudge (no axis lock/clamp).
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
    m.scale.set(1, 1, 1);
    m.updateMatrixWorld(true);
    const b0 = new THREE.Box3().setFromObject(m);
    const size0 = b0.getSize(new THREE.Vector3());
    const unit = 1.0 / Math.max(size0.x, size0.y, size0.z, 1e-6);
    m.scale.set(unit * wantScale, unit * wantScale, unit * wantScale);
    m.rotation.set(rotX, rotY, rotZ);
    m.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(m);
    const c = b.getCenter(new THREE.Vector3());
    m.position.set(-c.x + ox, -c.y + oy, -c.z + oz);
    m.userData.storeOffsets = { x: ox, y: oy, z: oz };
    return m;
}

/**
 * In-flight weapon body scale: multiply prepared store scale (never overwrite with scale.set).
 * flightWorldUniformScale → target uniform world scale; flightBodyScale → relative multiply (rocket).
 */
function applyWeaponFlightVisualScale(body, weaponId) {
    if (!body || !body.scale) return;
    let cfg = {};
    if (typeof CONFIG !== 'undefined' && CONFIG.weapons) {
        if (weaponId === 'rocket' && CONFIG.weapons.rocket) cfg = CONFIG.weapons.rocket;
        else if ((weaponId === 'fox1' || weaponId === 'fox2') && typeof CONFIG.getMissileConfig === 'function') {
            cfg = CONFIG.getMissileConfig(weaponId);
        } else if (CONFIG.weapons[weaponId]) cfg = CONFIG.weapons[weaponId];
    }
    const uniformTarget = Number(cfg.flightWorldUniformScale);
    if (Number.isFinite(uniformTarget) && uniformTarget > 0) {
        const s0 = body.scale.x;
        if (s0 > 1e-9) body.scale.multiplyScalar(uniformTarget / s0);
        else body.scale.set(uniformTarget, uniformTarget, uniformTarget);
        return;
    }
    const mult = Number(cfg.flightBodyScale);
    if (Number.isFinite(mult) && mult > 0) body.scale.multiplyScalar(mult);
}
window.applyWeaponFlightVisualScale = applyWeaponFlightVisualScale;

function readVisualCameraCfg() {
    const v = (typeof CONFIG !== 'undefined' && CONFIG.visual) ? CONFIG.visual : {};
    return {
        openingDist: Number.isFinite(Number(v.openingChaseDist)) ? Number(v.openingChaseDist) : 4,
        openingFrameDown: Number.isFinite(Number(v.openingChaseFrameDown)) ? Number(v.openingChaseFrameDown) : 0.12,
        followDist: Number.isFinite(Number(v.combatChaseFollowDist)) ? Number(v.combatChaseFollowDist) : 8,
        followFrameDown: Number.isFinite(Number(v.combatChaseFollowFrameDown)) ? Number(v.combatChaseFollowFrameDown) : 0.10
    };
}

async function bootGame() {
    try {
        const modelPaths = CONFIG.assets.models;
        const [redGltf, blueGltf, foxGltf, bombGltf, rocketGltf] = await Promise.all([
            loadModelWithFallback(modelPaths.red, 0xff0055),
            loadModelWithFallback(modelPaths.blue, 0x00bcd4),
            loadModelAsync(modelPaths.fox2).catch(() => null),
            loadModelAsync(modelPaths.bomb).catch(() => null),
            loadModelAsync(modelPaths.rocket).catch(() => null)
        ]);
        await GameContext.vfxReadyPromise;

        GameContext.registerTeamWrapper('red', setupModel(redGltf, 10, -50, 0));
        GameContext.registerTeamWrapper('red2', setupModel(redGltf, 18, -54, 0));
        GameContext.registerTeamWrapper('red3', setupModel(redGltf, 28, -58, 0));
        GameContext.registerTeamWrapper('red4', setupModel(redGltf, 36, -62, 0));
        GameContext.registerTeamWrapper('blue', setupModel(blueGltf, 10, 50, Math.PI));
        GameContext.registerTeamWrapper('blue2', setupModel(blueGltf, 18, 54, Math.PI));
        GameContext.registerTeamWrapper('blue3', setupModel(blueGltf, 28, 58, Math.PI));
        GameContext.registerTeamWrapper('blue4', setupModel(blueGltf, 36, 62, Math.PI));
        // Wings stay invisible until Match Setup selects 2v2 / 3v3 / 4v4.
        ['red2', 'red3', 'red4', 'blue2', 'blue3', 'blue4'].forEach((id) => {
            const t = GameContext.getTeam(id);
            if (t) t.matchActive = false;
            if (t && t.wrapper) t.wrapper.visible = false;
        });
        // Guarantee mutual nose-on before planning (logicalQuat drives sim).
        if (GameContext.stateMachine && typeof GameContext.stateMachine.faceOpponent === 'function') {
            GameContext.stateMachine.faceOpponent('red');
            GameContext.stateMachine.faceOpponent('blue');
        }

        if (foxGltf) {
            // Same recenter + offsetY path as bomb/rocket so FOX hangs under new underwing stations.
            missileMeshBase = prepareStoreMeshBase(foxGltf, 'fox2', MISSILE_SCALE, MISSILE_ROT_X);
        } else {
            missileMeshBase = GameContext.callService('createProceduralMissileMesh');
            if (!missileMeshBase && typeof createProceduralMissileMesh === 'function') {
                missileMeshBase = createProceduralMissileMesh();
            }
            if (missileMeshBase) missileMeshBase.position.set(0, 0, 0);
        }

        bombMeshBase = prepareStoreMeshBase(bombGltf, 'bomb', 0.28, 0);
        rocketMeshBase = prepareStoreMeshBase(rocketGltf, 'rocket', MISSILE_SCALE, MISSILE_ROT_X);
        if (!bombMeshBase) console.warn('⚠ bomb.glb missing — ground-store preview skips bomb mesh');
        if (!rocketMeshBase) console.warn('⚠ ATAroocket.glb missing — rocket visual skips mesh');
        if (typeof refreshStorePylonMeshes === 'function') refreshStorePylonMeshes();

        checkInit();

    } catch (error) {
        console.error("💥 啟動失敗：", error);
        let startup = document.getElementById('startup-screen');
        if (startup) {
            startup.innerHTML = '<div id="startup-text" style="color:#ff3355;">BOOT FAILED<br><span style="font-size:16px;">請確認本地伺服器已啟動且資源路徑正確</span></div>';
        }
    }
}

bootGame();

function selectTeam(teamId) {
    if (GameContext.isReplayMode()) return;
    const t = GameContext.getTeam(teamId);
    if (!t || t.matchActive === false) return;
    GameContext.setActiveTeamId(teamId);
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.open === 'function') {
        // Selecting a seat always keeps its chase pane open.
        if (!(t.isDestroyed || (typeof t.hp === 'number' && t.hp <= 0))) {
            window.AirArenaMultiView.open(teamId);
        }
    }
    const active = GameContext.getActiveTeam();
    const faction = (GameContext.getFaction && GameContext.getFaction(teamId)) || teamId;
    document.body.className = `theme-${faction}`;
    zoomToAircraft(teamId);
    GameContext.state.cameraSoftFollow = true;
    GameContext.state.cameraZoomUntil = performance.now() + 520;
    GameContext.state.cameraFollowOverrideId = null;
    if (typeof window.uiSyncSelectionChrome === 'function') {
        window.uiSyncSelectionChrome(teamId);
    }
    // Avoid tactical preview reset while combat animation is playing.
    if (!GameContext.isAnimating()) {
        if (typeof updateDashboardUI === 'function') updateDashboardUI(active);
        GameContext.callService('updateTacticalPreview', active);
    } else if (typeof updateDashboardUI === 'function' && active && !active.aiEnabled) {
        updateDashboardUI(active);
    }
}

function zoomToAircraft(teamId) {
    const t = GameContext.getTeam(teamId) || GameContext.getActiveTeam();
    if (!t || !t.wrapper || GameContext.isReplayMode()) return;
    if (typeof camera === 'undefined' || typeof controls === 'undefined') return;
    const token = (GameContext.state.cameraZoomToken = (GameContext.state.cameraZoomToken || 0) + 1);
    const startTime = performance.now();
    const startCamPos = camera.position.clone();
    const startTarget = controls.target.clone();
    function doLerp(now) {
        if (token !== GameContext.state.cameraZoomToken) return;
        let elapsed = (now - startTime) / 500;
        if (elapsed > 1) elapsed = 1;
        // Re-read live position so combat-anim clicks track the moving jet.
        const live = GameContext.getTeam(teamId);
        if (!live || !live.wrapper) return;
        const look = resolveChaseLookTeam(live);
        const pose = getAircraftChaseCamPose(live, look, { opening: true });
        camera.position.lerpVectors(startCamPos, pose.camPos, elapsed);
        controls.target.lerpVectors(startTarget, pose.targetPos, elapsed);
        if (elapsed < 1) requestAnimationFrame(doLerp);
    }
    requestAnimationFrame(doLerp);
}

const _chaseAway = new THREE.Vector3();
const _chaseLosDir = new THREE.Vector3();
const _chaseFwd = new THREE.Vector3();
const _chaseTo = new THREE.Vector3();

function isChaseLosBlocked(fromPos, toPos) {
    if (typeof THREE === 'undefined' || !fromPos || !toPos) return false;
    if (typeof obstacles === 'undefined' || !obstacles || !obstacles.length) return false;
    if (typeof AirArenaObstacleBvh !== 'undefined' && AirArenaObstacleBvh && typeof AirArenaObstacleBvh.anyHitBetween === 'function') {
        return AirArenaObstacleBvh.anyHitBetween(fromPos, toPos, 0.1, obstacles);
    }
    _chaseLosDir.subVectors(toPos, fromPos);
    const dist = _chaseLosDir.length();
    if (dist < 0.2) return false;
    const ray = new THREE.Raycaster(fromPos, _chaseLosDir.normalize(), 0.1, dist);
    return ray.intersectObjects(obstacles, true).length > 0;
}

/** HUD fire-control lock (type 2): range + nose angle to current target, LOS clear. */
function isFireControlLocked(host, enemy) {
    if (!host || !enemy || !host.wrapper || !enemy.wrapper) return false;
    if (host.isDestroyed || enemy.isDestroyed) return false;
    const from = host.wrapper.position;
    const to = enemy.wrapper.position;
    if (isChaseLosBlocked(from, to)) return false;
    const distance = from.distanceTo(to);
    _chaseFwd.set(0, 0, 1).applyQuaternion(host.wrapper.quaternion).normalize();
    _chaseTo.subVectors(to, from);
    if (_chaseTo.lengthSq() < 1e-8) return false;
    const angle = _chaseFwd.angleTo(_chaseTo.normalize());
    const gunFireRange = (typeof GUN_RANGE !== 'undefined' && GUN_RANGE > 0) ? GUN_RANGE : 70;
    if (host.weapon === 'gun') {
        return distance <= gunFireRange && angle <= Math.PI / 8;
    }
    const liveMsl = (typeof teamLiveMissileType === 'function') ? teamLiveMissileType(host) : 'fox2';
    if (liveMsl === 'fox1') {
        const cfg = (typeof getMissileWeaponConfig === 'function') ? getMissileWeaponConfig('fox1') : {};
        const minR = Number(cfg.minArmingRange) || 50;
        const maxR = Number(cfg.seekerRange) || 200;
        const ang = Number(cfg.seekerAngle) || Math.PI / 14;
        return distance >= minR && distance <= maxR && angle <= ang;
    }
    const maxR = (typeof SEEKER_RANGE !== 'undefined' && SEEKER_RANGE > 0) ? SEEKER_RANGE : 120;
    const ang = (typeof SEEKER_ANGLE !== 'undefined' && SEEKER_ANGLE > 0) ? SEEKER_ANGLE : Math.PI / 12;
    return distance <= maxR && angle <= ang;
}

/** FOX-1 SARH illumination (type 3): stable nose gate, no look-jitter so chase pose does not flicker. */
function isFox1Illuminating(host, enemy) {
    if (!host || !enemy || !host.wrapper || !enemy.wrapper) return false;
    if (host.isDestroyed || enemy.isDestroyed) return false;
    const liveMsl = (typeof teamLiveMissileType === 'function') ? teamLiveMissileType(host) : null;
    const hasFox1Flight = !!(host.activeMissiles && host.activeMissiles.some(
        (m) => m && m.missileType === 'fox1' && !m.exploded && Number(m.ap) > 0 && m.active
    ));
    if (liveMsl !== 'fox1' && !hasFox1Flight) return false;
    if (host.weapon !== 'missile' && !hasFox1Flight) return false;
    const cfg = (typeof getMissileWeaponConfig === 'function') ? getMissileWeaponConfig('fox1') : {};
    const maxRange = Number(cfg.seekerRange) || 200;
    const minSupportRange = Number.isFinite(Number(cfg.supportMinRange)) ? Number(cfg.supportMinRange) : 8;
    const baseAngle = Number(cfg.supportBaseAngle) || (Math.PI / 18);
    const from = host.wrapper.position;
    const to = enemy.wrapper.position;
    const dist = from.distanceTo(to);
    if (dist < minSupportRange || dist > maxRange) return false;
    if (isChaseLosBlocked(from, to)) return false;
    _chaseFwd.set(0, 0, 1).applyQuaternion(host.wrapper.quaternion).normalize();
    _chaseTo.subVectors(to, from);
    if (_chaseTo.lengthSq() < 1e-8) return false;
    const toNorm = _chaseTo.normalize();
    if (_chaseFwd.dot(toNorm) <= 0.35) return false;
    return _chaseFwd.angleTo(toNorm) <= baseAngle;
}

function resolveCombatFireLookTeam(host) {
    if (!host || typeof GameContext === 'undefined') return null;
    if (!(GameContext.isAnimating && GameContext.isAnimating())) return null;
    const tgtId = (GameContext.getTargetId && GameContext.getTargetId(host.id))
        || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(host.id));
    if (!tgtId) return null;
    const enemy = GameContext.getTeam(tgtId);
    if (!enemy || !enemy.wrapper || enemy.isDestroyed || enemy.matchActive === false) return null;
    if (isFireControlLocked(host, enemy) || isFox1Illuminating(host, enemy)) return enemy;
    return null;
}

/** Prefer explicit camera override, else manual lock, else combat fire-control / FOX-1 illuminate. */
function resolveChaseLookTeam(host) {
    if (!host) return null;
    const overrideId = GameContext.state.cameraFollowOverrideId;
    if (overrideId) {
        const ov = GameContext.getTeam(overrideId);
        if (ov && ov.wrapper && !ov.isDestroyed && ov.matchActive !== false) return ov;
    }
    const lockId = host.lockedTargetId;
    if (lockId) {
        const lk = GameContext.getTeam(lockId);
        if (lk && lk.wrapper && !lk.isDestroyed && lk.matchActive !== false) return lk;
    }
    return resolveCombatFireLookTeam(host);
}

/**
 * Chase pose. Opening seat-select uses CHASE_CAM_DIST (4 m) and a small downward
 * frame offset. Combat / lock / multi-view keep CHASE_CAM_FOLLOW_DIST (8 m).
 * Replay cameras live in replay-director.js and do not call this.
 */
function getAircraftChaseCamPose(host, lookTeam, opts) {
    const opening = !!(opts && opts.opening);
    const camCfg = readVisualCameraCfg();
    const dist = opening ? camCfg.openingDist : camCfg.followDist;
    const hostPos = host.wrapper.position;
    const quat = host.wrapper.quaternion;
    let targetPos;
    if (lookTeam && lookTeam.wrapper) {
        targetPos = lookTeam.wrapper.position.clone();
        _chaseAway.subVectors(hostPos, targetPos);
        if (_chaseAway.lengthSq() < 1e-4) {
            _chaseAway.set(0, 0.2, -1).applyQuaternion(quat);
        }
    } else {
        // No lock: behind the nose, orbit pivot on the aircraft.
        _chaseAway.set(0, 0.22, -1).applyQuaternion(quat);
        targetPos = hostPos.clone();
    }
    _chaseAway.normalize();
    // Mild elevation, then re-normalize so distance stays exactly `dist`.
    _chaseAway.y += 0.16;
    if (_chaseAway.lengthSq() < 1e-6) _chaseAway.set(0, 0.35, -1).applyQuaternion(quat);
    _chaseAway.normalize();
    const camPos = hostPos.clone().addScaledVector(_chaseAway, dist);
    // Raise look-at so the jet sits lower on screen. Not a new camera angle.
    if (!lookTeam) {
        const frameDown = opening ? camCfg.openingFrameDown : camCfg.followFrameDown;
        const fovDeg = (typeof camera !== 'undefined' && Number.isFinite(camera.fov)) ? camera.fov : 60;
        const viewHalfH = dist * Math.tan((fovDeg * Math.PI / 180) * 0.5);
        targetPos.y += viewHalfH * 2 * frameDown;
    }
    const api = (typeof window !== 'undefined') ? window.AirArenaReplayDirector : null;
    if (api && typeof api.clampCameraPitchAboveFloor === 'function') {
        const floorY = (window.AIR_ARENA_CAMERA_POLAR && Number.isFinite(window.AIR_ARENA_CAMERA_POLAR.floorY))
            ? window.AIR_ARENA_CAMERA_POLAR.floorY
            : 0;
        api.clampCameraPitchAboveFloor(camPos, targetPos, floorY);
    }
    return { camPos, targetPos };
}

/** Keep chase-cam on host aircraft, but aim look-at toward another unit (e.g. locked enemy). */
function lookAtFromAircraft(hostId, lookAtId) {
    const host = GameContext.getTeam(hostId);
    const look = GameContext.getTeam(lookAtId);
    if (!host || !host.wrapper || !look || !look.wrapper || GameContext.isReplayMode()) return;
    if (typeof camera === 'undefined' || typeof controls === 'undefined') return;
    const token = (GameContext.state.cameraZoomToken = (GameContext.state.cameraZoomToken || 0) + 1);
    const startTime = performance.now();
    const startCamPos = camera.position.clone();
    const startTarget = controls.target.clone();
    function doLerp(now) {
        if (token !== GameContext.state.cameraZoomToken) return;
        let elapsed = (now - startTime) / 450;
        if (elapsed > 1) elapsed = 1;
        const h = GameContext.getTeam(hostId);
        const l = GameContext.getTeam(lookAtId);
        if (!h || !h.wrapper || !l || !l.wrapper) return;
        const pose = getAircraftChaseCamPose(h, l);
        camera.position.lerpVectors(startCamPos, pose.camPos, elapsed);
        controls.target.lerpVectors(startTarget, pose.targetPos, elapsed);
        if (elapsed < 1) requestAnimationFrame(doLerp);
    }
    requestAnimationFrame(doLerp);
}

function zoomToSelf() {
    zoomToAircraft(GameContext.getActiveTeamId());
}

function findHumanLockOwnerForHostile(hostileId) {
    const hostileFaction = GameContext.getFaction ? GameContext.getFaction(hostileId) : null;
    if (!hostileFaction) return null;
    const living = (GameContext.getLivingTeamIds && GameContext.getLivingTeamIds()) || [];
    const humans = living.filter((id) => {
        const t = teams[id];
        if (!t || t.aiEnabled || t.isDestroyed) return false;
        const f = GameContext.getFaction ? GameContext.getFaction(id) : id;
        return f && f !== hostileFaction;
    });
    if (!humans.length) return null;
    const activeId = GameContext.getActiveTeamId();
    if (humans.includes(activeId)) return activeId;
    return humans[0];
}

function lockHostileTarget(hostileId) {
    const ownerId = findHumanLockOwnerForHostile(hostileId);
    if (!ownerId) return false;
    if (!GameContext.setLockedTarget(ownerId, hostileId)) return false;
    // Keep human as active (controls stay). Chase-cam stays on own jet; look-at aims at enemy.
    GameContext.setActiveTeamId(ownerId);
    const owner = GameContext.getTeam(ownerId);
    const faction = (GameContext.getFaction && GameContext.getFaction(ownerId)) || ownerId;
    document.body.className = `theme-${faction}`;
    GameContext.state.cameraSoftFollow = true;
    GameContext.state.cameraZoomUntil = performance.now() + 480;
    GameContext.state.cameraFollowOverrideId = hostileId;
    lookAtFromAircraft(ownerId, hostileId);
    if (typeof window.uiSyncSelectionChrome === 'function') {
        window.uiSyncSelectionChrome(ownerId);
    }
    if (!GameContext.isAnimating()) {
        if (typeof updateDashboardUI === 'function') updateDashboardUI(owner);
        GameContext.callService('updateTacticalPreview', owner);
    }
    if (typeof showSMSAlert === 'function') {
        showSMSAlert(`鎖定 ${String(hostileId).toUpperCase()}`, '#00ff88');
    }
    return true;
}

function updateSoftCameraFollow() {
    if (!GameContext.state.cameraSoftFollow) return;
    if (GameContext.isReplayMode()) return;
    const lockFollow = !!GameContext.state.cameraFollowOverrideId;
    // Chase during combat playback, or while lock-aim mode is active in planning.
    const multi = window.AirArenaMultiView && window.AirArenaMultiView.getOpenIds
        ? window.AirArenaMultiView.getOpenIds().length > 1
        : false;
    if (!GameContext.isAnimating() && !lockFollow && !multi) return;
    if (typeof camera === 'undefined' || typeof controls === 'undefined') return;
    if (performance.now() < (GameContext.state.cameraZoomUntil || 0)) return;
    if (multi && window.AirArenaMultiView.updateCameras) {
        window.AirArenaMultiView.updateCameras();
        return;
    }
    const hostId = GameContext.getActiveTeamId();
    const host = GameContext.getTeam(hostId);
    if (!host || !host.wrapper) return;
    const look = resolveChaseLookTeam(host);
    const pose = getAircraftChaseCamPose(host, look);
    camera.position.lerp(pose.camPos, 0.16);
    controls.target.lerp(pose.targetPos, 0.2);
}

function initAircraftPickClick() {
    if (typeof renderer === 'undefined' || !renderer || !renderer.domElement) return;
    if (renderer.domElement.dataset.pickBound) return;
    renderer.domElement.dataset.pickBound = '1';
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let downOk = false;

    renderer.domElement.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        downX = e.clientX;
        downY = e.clientY;
        downOk = true;
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
        if (!downOk || e.button !== 0) return;
        downOk = false;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
        if (GameContext.isReplayMode()) return;

        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);

        const ids = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'blue'];
        const roots = [];
        ids.forEach((id) => {
            const t = teams[id];
            if (t && t.wrapper && t.wrapper.visible) roots.push(t.wrapper);
        });
        // Ghost / phantom preview is also selectable for the new ops radial HUD.
        let hitGhost = false;
        if (window.ghostWrapper && window.ghostWrapper.visible) {
            roots.push(window.ghostWrapper);
        }
        const hits = raycaster.intersectObjects(roots, true);
        if (!hits.length) return;

        let obj = hits[0].object;
        let teamId = null;
        let walk = obj;
        while (walk) {
            if (walk === window.ghostWrapper) hitGhost = true;
            walk = walk.parent;
        }
        if (hitGhost) {
            // Ghost always maps to the active planning seat.
            teamId = (typeof uiCurrentTeamId === 'function')
                ? uiCurrentTeamId()
                : (GameContext.state && GameContext.state.activeTeamId);
        } else {
            while (obj) {
                if (obj.userData && obj.userData.teamId) {
                    teamId = obj.userData.teamId;
                    break;
                }
                obj = obj.parent;
            }
        }
        if (!teamId) return;

        // Hostile click: switch fire/HUD lock for a living human, keep piloting that human.
        if (!hitGhost && findHumanLockOwnerForHostile(teamId)) {
            if (lockHostileTarget(teamId)) return;
        }
        GameContext.state.cameraFollowOverrideId = null;
        selectTeam(teamId);
        if (window.AirArenaOpsRadial && typeof window.AirArenaOpsRadial.onPick === 'function') {
            window.AirArenaOpsRadial.onPick(teamId, hitGhost ? 'ghost' : 'aircraft');
        }
    });
}

function checkInit() { 
    if(teams.red.wrapper && teams.blue.wrapper && missileMeshBase) { 
        try {
            const bootIds = (GameContext.getRosterIds && GameContext.getRosterIds()) || ['red', 'blue'];
            bootIds.forEach((id) => {
                const t = teams[id];
                if (!t || !t.wrapper) return;
                if (initialPositions[id]) {
                    initialPositions[id].pos.copy(t.wrapper.position);
                    initialPositions[id].quat.copy(t.wrapper.quaternion);
                }
                t.startPos = t.wrapper.position.clone();
                t.startQuat = t.wrapper.quaternion.clone();
            });
            if (typeof tryAttachAllPylons === 'function') tryAttachAllPylons(); 
            if (typeof window.warmupCombatVfxAndShaders === 'function') {
                window.warmupCombatVfxAndShaders();
            }

            bootIds.forEach(id => {
                let t = teams[id];
                if (!t || !t.wrapper) return;
                t.ap = (CONFIG.aircrafts[t.type || 'mig21'] && CONFIG.aircrafts[t.type || 'mig21'].baseAp) || 165;   
                t.heat = (typeof getEngineHeatIdle === 'function') ? getEngineHeatIdle() : 150;
                t.gunHeat = 0;
                t.hp = 100;  
                t.chain = [{yaw:0, pitch:0, roll:0, throttle:t.throttle, fire:'none'}];
                let res = simulateFlight(t, t.chain); t.pathPoints = res.points; t.pathQuats = res.quats;
            });

            // Apply after default init so scenario spawn/AI/AP are not overwritten.
            // Match Setup holds the startup screen until ENGAGE (unless scenario/skipSetup).
            selectTeam('red');
            if (window.AirArenaMultiView && typeof window.AirArenaMultiView.resetTo === 'function') {
                window.AirArenaMultiView.resetTo('red');
            }
            if (typeof initAircraftPickClick === 'function') initAircraftPickClick();
            if (typeof window.uiSyncSelectionChrome === 'function') {
                window.uiSyncSelectionChrome('red');
            }
            if (typeof window.uiBeginMatchOrShowSetup === 'function') {
                window.uiBeginMatchOrShowSetup();
            } else {
                setTimeout(() => {
                    let startup = document.getElementById('startup-screen');
                    if (startup) { startup.style.opacity = '0'; setTimeout(() => startup.style.display = 'none', 1200); }
                }, 1500);
            }
        } catch (error) {
            console.error("開機運算發生錯誤：", error);
        }
    } 
}

// ============================================================================
// 🎯 戰術預覽大腦 (完全解耦版)
// ============================================================================
window.updateTacticalPreview = function(teamObj) {
    if(!teamObj || !teamObj.wrapper || teamObj.isDestroyed) return;
    
    if (GameContext.isReplayMode()) { 
        if(window.ghostWrapper) window.ghostWrapper.visible = false; 
        if(typeof threatEnvGroup !== 'undefined' && threatEnvGroup) threatEnvGroup.visible = false; 
        return; 
    }

    // 將場上戰機重置到當前回合的起點，準備進行軌跡預演
    const previewIds = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'blue'];
    previewIds.forEach(id => {
        let t = teams[id];
        if (!t || !t.wrapper) return;
        if (t.startPos && t.startQuat) { 
            t.wrapper.position.copy(t.startPos); 
            t.wrapper.quaternion.copy(t.startQuat); 
            t.wrapper.userData.logicalQuat.copy(t.startQuat); 
        }
    });

    if (!GameContext.isAnimating() && !GameContext.isReplayMode()) {
        GameContext.callService('drawStaticFlares');
        GameContext.callService('drawStaticChaff');

        previewIds.forEach(id => {
            if (teams[id].pylons) {
                teams[id].pylons.forEach(p => {
                    let activeM = teams[id].activeMissiles ? teams[id].activeMissiles.find(m => m.pylonId === p.id) : null;
                    if (activeM && activeM.active && !activeM.exploded) {
                        if (p.flyingMesh) { 
                            let offset = GameContext.state.mslVisOffset.clone().applyQuaternion(activeM.quat);
                            p.flyingMesh.position.copy(activeM.pos).add(offset);
                            p.flyingMesh.quaternion.copy(activeM.quat);
                            p.flyingMesh.visible = true; 
                        }
                    } else { 
                        if (p.flyingMesh) p.flyingMesh.visible = false; 
                    }
                    if (p.boomMesh) p.boomMesh.visible = false;
                });
            }
        });
    }
    
    const acConfig = CONFIG.aircrafts[teamObj.type || 'mig21']; 
    let stats = (typeof getThrottleStats === 'function')
        ? getThrottleStats(teamObj.throttle, teamObj.type || 'mig21')
        : (acConfig.throttleStats[Math.round(teamObj.throttle)] || { heat: 0 });
    
    // Stall warning: only on that aircraft’s chase view (multi-pane safe).
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.syncStallOverlays === 'function') {
        window.AirArenaMultiView.syncStallOverlays();
    } else {
        const stallScreen = document.getElementById('stall-screen');
        if (stallScreen) stallScreen.style.display = teamObj.stalled ? 'flex' : 'none';
    }

    // Outside / deep-warn: force inward bank (skip if facade close ahead).
    if (typeof blendForcedInwardJoystick === 'function' && teamObj.wrapper) {
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(
            teamObj.wrapper.userData.logicalQuat || teamObj.wrapper.quaternion
        );
        const blended = blendForcedInwardJoystick(
            teamObj.wrapper.position,
            fwd,
            teamObj.joyX,
            teamObj.joyY,
            { allowBuildingDefer: true }
        );
        if (blended && blended.forced) {
            teamObj.joyX = blended.joyX;
            teamObj.joyY = blended.joyY;
            teamObj.roll = blended.joyX * (Math.PI / 4);
            teamObj.pendingYaw = 0;
            teamObj.pendingPitch = 0;
            teamObj.airspaceForcedInward = true;
        } else if (blended && blended.deferredBuilding) {
            teamObj.airspaceForcedInward = false;
            teamObj.airspaceInwardDeferredBuilding = true;
        } else {
            teamObj.airspaceForcedInward = false;
        }
    }

    // 讀取 UI 輸入
    let currentYaw = teamObj.pendingYaw !== 0 ? teamObj.pendingYaw : (teamObj.joyX !== undefined ? -(teamObj.joyX * acConfig.maxYaw) : 0);
    let currentPitch = teamObj.pendingPitch !== 0 ? teamObj.pendingPitch : (teamObj.joyY !== undefined ? -(teamObj.joyY * acConfig.maxPitch) : 0);
    let currentRoll = teamObj.pendingRoll !== 0 ? teamObj.pendingRoll : (teamObj.roll !== undefined ? teamObj.roll : 0);

    if (teamObj.stalled) {
        const stallAlt = teamObj.wrapper ? teamObj.wrapper.position.y : 999;
        const wantsPullUp = currentPitch < -0.12 || (teamObj.joyY !== undefined && teamObj.joyY > 0.3);
        if (stallAlt < 40 && wantsPullUp) {
            // Low-altitude stall recovery: honor pull-up intent instead of forcing nose-down.
            currentYaw *= 0.4;
            currentRoll *= 0.4;
            currentPitch = Math.max(-acConfig.maxPitch, Math.min(-acConfig.maxPitch * 0.88, currentPitch));
            const recoveryThrottle = stallAlt < 18 ? Math.min(teamObj.throttle || 4, 3) : Math.min(teamObj.throttle || 4, 4);
            const recoveryStats = (typeof getThrottleStats === 'function')
                ? getThrottleStats(recoveryThrottle, teamObj.type || 'mig21')
                : (acConfig.throttleStats[Math.round(recoveryThrottle)] || { heat: 0 });
            let fireAct = teamObj.queuedAction || 'none';
            if (fireAct === 'gun' && GameContext.stateMachine.isGunOverheated(teamObj.id)) fireAct = 'none';
            teamObj.chain = [{ yaw: currentYaw, pitch: currentPitch, roll: currentRoll, throttle: recoveryThrottle, heatDelta: recoveryStats.heat, fire: fireAct }];
        } else {
            // 失速物理反饋：操縱靈敏度剩餘 15%，機頭自動下垂
            currentYaw *= 0.15; currentRoll *= 0.15;
            currentPitch = (currentPitch * 0.15) + (Math.PI / 12);
            teamObj.chain = [{ yaw: currentYaw, pitch: currentPitch, roll: currentRoll, throttle: 4, heatDelta: -2, fire: 'none' }];
        }
    } else {
        if (teamObj.gLimiterOn) { 
            currentYaw = Math.max(-acConfig.maxYaw, Math.min(acConfig.maxYaw, currentYaw)); 
            currentPitch = Math.max(-acConfig.maxPitch, Math.min(acConfig.maxPitch, currentPitch)); 
            currentRoll = Math.max(-acConfig.maxRoll, Math.min(acConfig.maxRoll, currentRoll)); 
        }
        let fireAct = teamObj.queuedAction || 'none';
        if (fireAct === 'gun' && GameContext.stateMachine.isGunOverheated(teamObj.id)) fireAct = 'none';
        teamObj.chain = [{ yaw: currentYaw, pitch: currentPitch, roll: currentRoll, throttle: teamObj.throttle, heatDelta: stats.heat, fire: fireAct }];
    }   
       
    // 呼叫物理引擎
    let res = simulateFlight(teamObj, teamObj.chain); 
    teamObj.pathPoints = res.points; teamObj.pathQuats = res.quats; 
    
    // 記錄預覽結算的消耗，供 UI 儀表板顯示
    if (teamObj.chain && teamObj.chain.length > 0) { 
        teamObj.chain[0].resultingAP = res.finalAP; 
        teamObj.previewCostAp = teamObj.ap - res.finalAP; 
        teamObj.previewAccumHeat = teamObj.chain[0].heatDelta; 
    }
    
    // 呼叫繪圖引擎
    if (typeof drawTrajectoryLine === 'function') drawTrajectoryLine(teamObj);
    
    // 🕷️ 敵軍預測蜘蛛網與包絡線更新
    const enemyId = (GameContext.getTargetId && GameContext.getTargetId(teamObj.id))
        || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(teamObj.id))
        || (String(teamObj.id).startsWith('red') ? 'blue' : 'red');
    if (typeof trajectoryMeshes !== 'undefined' && trajectoryMeshes[enemyId]) {
        const enmMesh = trajectoryMeshes[enemyId];
        if (enmMesh) {
            if (enmMesh.parent) enmMesh.parent.remove(enmMesh);
            else if (typeof scene !== 'undefined' && scene) scene.remove(enmMesh);
            // Keep geometry/material alive — drawTrajectoryLine will reuse the same mesh later.
        }
        trajectoryMeshes[enemyId] = null;
    }
    
    const enemyObj = teams[enemyId];
    if (enemyObj && enemyObj.wrapper && !enemyObj.isDestroyed && typeof threatEnvGroup !== 'undefined') {
        const showEnv = !!(enemyObj.userData && enemyObj.userData.showEnvelope);
        threatEnvGroup.visible = showEnv;
        if (showEnv) {
            if (!window._threatEnvMats) {
                window._threatEnvMats = {
                    t1: new THREE.LineBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending }),
                    t2: new THREE.LineBasicMaterial({ color: 0x00aa55, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending }),
                    t3: new THREE.LineBasicMaterial({ color: 0x006633, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending }),
                    center: new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
                };
            }
            if (!window._threatEnvPool) {
                window._threatEnvPool = { lines: [], lastSig: '' };
            }
            const ep = enemyObj.wrapper.position;
            const eq = enemyObj.wrapper.userData && enemyObj.wrapper.userData.logicalQuat
                ? enemyObj.wrapper.userData.logicalQuat
                : enemyObj.wrapper.quaternion;
            const threatSig = [
                enemyId,
                Number(enemyObj.throttle || 0).toFixed(2),
                Number(enemyObj.ap || 0).toFixed(1),
                Number(enemyObj.heat || 0).toFixed(1),
                ep.x.toFixed(2), ep.y.toFixed(2), ep.z.toFixed(2),
                eq.x.toFixed(3), eq.y.toFixed(3), eq.z.toFixed(3), eq.w.toFixed(3),
                !!(enemyObj.stalled), !!(enemyObj.flameout)
            ].join('|');

            // Dirty-flag: pointer-move that only changes own joyX/joyY must not rebuild
            // the enemy envelope (49× simulateFlight + fresh BufferGeometry per frame).
            if (window._threatEnvPool.lastSig !== threatSig) {
                const { t1: matT1, t2: matT2, t3: matT3, center: matCenter } = window._threatEnvMats;
                const pool = window._threatEnvPool;
                let poolIdx = 0;

                function acquireLine(mat) {
                    let line = pool.lines[poolIdx];
                    if (!line) {
                        const geo = new THREE.BufferGeometry();
                        line = new THREE.Line(geo, mat);
                        line.frustumCulled = false;
                        pool.lines[poolIdx] = line;
                    } else {
                        line.material = mat;
                    }
                    poolIdx++;
                    return line;
                }

                function setLinePoints(line, pts) {
                    const n = pts.length;
                    const need = Math.max(n * 3, 16);
                    let posAttr = line.geometry.getAttribute('position');
                    if (!posAttr || posAttr.array.length < need) {
                        const arr = new Float32Array(Math.max(need, (posAttr && posAttr.array.length) || 0, 64));
                        line.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
                        posAttr = line.geometry.getAttribute('position');
                    }
                    const arr = posAttr.array;
                    for (let i = 0; i < n; i++) {
                        const p = pts[i];
                        const b = i * 3;
                        arr[b] = p.x; arr[b + 1] = p.y; arr[b + 2] = p.z;
                    }
                    posAttr.needsUpdate = true;
                    line.geometry.setDrawRange(0, n);
                    line.visible = n >= 2;
                }

                function createEnvelopeNet(testThrottle, lineMat) {
                    const segments = 16;
                    const pathSets = [];
                    for (let i = 0; i < segments; i++) {
                        const angle = (i / segments) * Math.PI * 2;
                        const tYaw = -Math.cos(angle) * (Math.PI / 4);
                        const tPitch = Math.sin(angle) * (Math.PI / 3);
                        const r = simulateFlight(enemyObj, [{ yaw: tYaw, pitch: tPitch, roll: 0, throttle: testThrottle }]);
                        pathSets.push(r.points);
                    }
                    for (let i = 0; i < segments; i += 2) {
                        const line = acquireLine(lineMat);
                        setLinePoints(line, pathSets[i]);
                        if (!line.parent) threatEnvGroup.add(line);
                    }
                    [15, 30].forEach((frame) => {
                        const ringPts = [];
                        for (let i = 0; i < segments; i++) ringPts.push(pathSets[i][frame]);
                        ringPts.push(pathSets[0][frame]);
                        const line = acquireLine(lineMat);
                        setLinePoints(line, ringPts);
                        if (!line.parent) threatEnvGroup.add(line);
                    });
                }

                threatEnvGroup.position.set(0, 0, 0);
                threatEnvGroup.quaternion.identity();
                createEnvelopeNet(1, matT1);
                createEnvelopeNet(2, matT2);
                createEnvelopeNet(3, matT3);
                const centerRes = simulateFlight(enemyObj, [{ yaw: 0, pitch: 0, roll: 0, throttle: enemyObj.throttle }]);
                const centerLine = acquireLine(matCenter);
                setLinePoints(centerLine, centerRes.points);
                if (!centerLine.parent) threatEnvGroup.add(centerLine);

                for (let i = poolIdx; i < pool.lines.length; i++) {
                    pool.lines[i].visible = false;
                }
                pool.lastSig = threatSig;
            }
        } else if (window._threatEnvPool) {
            window._threatEnvPool.lastSig = '';
        }
    }

    if (typeof updateTargetingLock === 'function') updateTargetingLock(teamObj); 
    if (typeof updateMissilePreview === 'function') updateMissilePreview(teamObj); 
    if (typeof updateGunPreview === 'function') updateGunPreview(teamObj);
    if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.updateCcipPreview === 'function') {
        AirArenaBomb.updateCcipPreview(teamObj);
    } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
        GameContext.callService('updateBombCcipPreview', teamObj);
    }
    if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.updateRocketAimPreview === 'function') {
        AirArenaRocket.updateRocketAimPreview(teamObj);
    } else if (typeof GameContext !== 'undefined' && GameContext.callService) {
        GameContext.callService('updateRocketAimPreview', teamObj);
    }
    if (typeof updateDashboardUI === 'function') updateDashboardUI(teamObj);
    if (typeof updateDynamicHUD === 'function') updateDynamicHUD(); 
};

GameContext.registerService('updateTacticalPreview', window.updateTacticalPreview);

function updateTargetingLock(teamObj) {
    const enemyId = (GameContext.getTargetId && GameContext.getTargetId(teamObj.id))
        || (GameContext.getNearestHostileId && GameContext.getNearestHostileId(teamObj.id))
        || (String(teamObj.id).startsWith('red') ? 'blue' : 'red');
    const enemyObj = teams[enemyId]; 
    const btnFireWpn = document.getElementById('btn-fire-wpn');
    if(!btnFireWpn || !teamObj.wrapper || !enemyObj || !enemyObj.wrapper || enemyObj.isDestroyed) return;
    
    if (teamObj.flaresArmed) { 
        if(!teamObj.wpnQueued) { 
            btnFireWpn.innerText = `🔆 放棄開火 (拋灑誘餌)`; 
            btnFireWpn.style.borderColor = '#ff9800'; 
            btnFireWpn.style.color = '#ff9800'; 
        } 
        return; 
    }
    
    const distance = teamObj.wrapper.position.distanceTo(enemyObj.wrapper.position); 
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(teamObj.wrapper.quaternion).normalize(); 
    const angle = forward.angleTo(new THREE.Vector3().subVectors(enemyObj.wrapper.position, teamObj.wrapper.position).normalize());
    
    let isLocked = false; 
    if (teamObj.weapon === 'gun') { 
        let stats = (typeof getThrottleStats === 'function')
            ? getThrottleStats(teamObj.throttle, teamObj.type || 'mig21')
            : (CONFIG.aircrafts[teamObj.type || 'mig21'].throttleStats[Math.round(teamObj.throttle)] || { gunAngleMult: 1.0, gunRangeMult: 1.0 });
        let dRange = GUN_RANGE * stats.gunRangeMult;
        let dAngle = GUN_ANGLE * stats.gunAngleMult;
        
        let vecToEnemy = new THREE.Vector3().subVectors(enemyObj.wrapper.position, teamObj.wrapper.position);
        let forwardDist = vecToEnemy.dot(forward);
        
        if (forwardDist > 0 && forwardDist <= dRange) {
            let timeSinceSpawn = forwardDist / (dRange * 2.0);
            let gravDrop = 0.5 * 9.8 * (timeSinceSpawn * 2) * (timeSinceSpawn * 2) * 0.5;
            let expectedBulletPos = teamObj.wrapper.position.clone().add(forward.clone().multiplyScalar(forwardDist));
            expectedBulletPos.y -= gravDrop;
            
            let coneRadius = typeof gunHitRadiusAt === 'function'
                ? gunHitRadiusAt(forwardDist, dAngle, CONFIG.weapons.gun || {})
                : Math.min(1.20, Math.max(0.90, 1.05));
            isLocked = (expectedBulletPos.distanceTo(enemyObj.wrapper.position) <= coneRadius);
        }
    } else { 
        btnFireWpn.innerText = `⛔ 取消排程 [${teamObj.weapon === 'gun' ? '機砲' : 'FOX-2'}]`; 
        btnFireWpn.style.borderColor = '#ff0055'; 
        btnFireWpn.style.color = '#fff'; 
    }
}

// ==========================================
// 🌟 戰鬥動畫啟動入口 (安全鎖)
// ==========================================
function beginCombatAnimationScene() {
    GameContext.setAnimating(true);
    // Human matches: restore remembered multi-view only while combat plays.
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.restoreCombatSplit === 'function') {
        window.AirArenaMultiView.restoreCombatSplit();
    }
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.rerollAutoPaneCameras === 'function') {
        window.AirArenaMultiView.rerollAutoPaneCameras();
    }

    let btnExit = document.getElementById('btn-rep-exit');
    if (btnExit) btnExit.style.display = 'none';
    
    let tagR = document.getElementById('replay-tag-red');
    let tagB = document.getElementById('replay-tag-blue');
    if (tagR) tagR.style.display = 'none';
    if (tagB) tagB.style.display = 'none';

    ((GameContext.getRosterIds && GameContext.getRosterIds()) || ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4']).forEach(id => {
        if (typeof trajectoryMeshes !== 'undefined' && trajectoryMeshes[id]) trajectoryMeshes[id].visible = false;
        if (teams[id] && teams[id].userData && teams[id].userData.gunPreview) teams[id].userData.gunPreview.visible = false;
        if (teams[id] && teams[id].pylons) teams[id].pylons.forEach(p => { if (p.lineMesh) p.lineMesh.visible = false; });
    });
    if (window.ghostWrapper) window.ghostWrapper.visible = false;
    if (typeof threatEnvGroup !== 'undefined' && threatEnvGroup) threatEnvGroup.visible = false;
}

window.startCombatAnimation = function() {
    GameContext.setReplayMode(false);
    isReplayingAuto = false;
    GameContext.state.animProgress = 0.0;
    GameContext.state._awaitingRadio = false;
    GameContext.state._shakeFiredSteps = Object.create(null);
    const C = window.AirArenaCondensation;
    if (C && typeof C.prebakeWakeCachesAsync === 'function') {
        C.prebakeWakeCachesAsync({ alsoPrev: true }, beginCombatAnimationScene);
        return;
    }
    if (C && typeof C.prebakeWakeCaches === 'function') {
        try { C.prebakeWakeCaches({ alsoPrev: true }); } catch (e) { /* ignore */ }
    }
    beginCombatAnimationScene();
};

GameContext.registerService('startCombatAnimation', window.startCombatAnimation);

function animate() {
    requestAnimationFrame(animate); 
    if (typeof controls === 'undefined' || !controls || typeof renderer === 'undefined' || !renderer) return;

    if (typeof applyFloorPolarClamp === 'function') applyFloorPolarClamp();
    controls.update(); 
    camera.updateMatrixWorld();
    if (typeof updateSoftCameraFollow === 'function') updateSoftCameraFollow();
    if (typeof applyFloorPolarClamp === 'function') applyFloorPolarClamp();
    if (typeof window.uiUpdateWingmanHud === 'function') window.uiUpdateWingmanHud();

    // ==========================================
    // 🌟 全天候 Billboard 鏡頭對齊系統（確保特效面向攝影機）
    // ==========================================
    if (typeof explosionPool !== 'undefined') {
        [explosionPool, flashPool, puffPool].forEach(pool => {
            pool.forEach(mesh => {
                if (mesh.visible) {
                    mesh.quaternion.copy(camera.quaternion); 
                    if (mesh.userData.zRot !== undefined) {
                        const qZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), mesh.userData.zRot);
                        mesh.quaternion.multiply(qZ);
                    }
                }
            });
        });
    }

    if (typeof window.updateAircraftDebris === 'function') window.updateAircraftDebris();
    
    let now = performance.now();

    // ==========================================
    // 🌟 統一的尾焰物理動畫
    // ==========================================
    const exhaustIds = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'blue'];
    const stallVfxApi = (typeof window !== 'undefined' && window.AirArenaStallVfx) ? window.AirArenaStallVfx : null;
    const isReplayNow = GameContext.isReplayMode();
    let replayExhaustLog = null;
    let replayExhaustStep = 0;
    if (isReplayNow && Array.isArray(battleLog) && battleLog.length > 0) {
        const stepsPerTurn = (CONFIG && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
        const val = GameContext.state.virtualReplayTime || 1.0;
        const maxTime = battleLog.length + 0.99;
        let tIdx = Math.max(0, Math.min(battleLog.length - 1, Math.floor(val) - 1));
        let prog = val - Math.floor(val);
        if (prog >= 0.99 || val >= maxTime) {
            prog = 1.0;
            tIdx = Math.max(0, Math.min(battleLog.length - 1, Math.floor(val - 0.01) - 1));
        }
        replayExhaustLog = battleLog[tIdx] || null;
        replayExhaustStep = Math.min(stepsPerTurn, Math.floor(prog * stepsPerTurn));
    }
    exhaustIds.forEach(id => {
        let t = teams[id];
        if (!t || !t.wrapper || !t.wrapper.userData || !t.wrapper.userData.exhaust) return;
        let exhaust = t.wrapper.userData.exhaust;
        if (isReplayNow) {
            if (!t.wrapper.visible || !replayExhaustLog) return;
            const hpArr = replayExhaustLog.hpTrack && replayExhaustLog.hpTrack[id];
            if (Array.isArray(hpArr) && hpArr.length > 0) {
                const hpAt = Number(hpArr[Math.min(hpArr.length - 1, replayExhaustStep)]);
                if (Number.isFinite(hpAt) && hpAt <= 0) return;
            }
        } else if (t.isDestroyed) {
            return;
        }
        const repThrottle = (isReplayNow && replayExhaustLog && replayExhaustLog[id]
            && Array.isArray(replayExhaustLog[id].chain) && replayExhaustLog[id].chain[0]
            && replayExhaustLog[id].chain[0].throttle != null)
            ? Number(replayExhaustLog[id].chain[0].throttle)
            : null;
        let throttle = Number.isFinite(repThrottle) ? repThrottle : (t.throttle || 2);
        const stallMod = (stallVfxApi && typeof stallVfxApi.getExhaustMod === 'function')
            ? stallVfxApi.getExhaustMod(id, throttle, now)
            : { scaleZMult: 1, scaleXYMult: 1, opacityMult: 1, surgePop: 0 };

        exhaust.machTex.offset.y -= 0.02 * throttle;
        exhaust.outerTex.offset.y -= 0.03 * throttle;
        let flicker = Math.sin(now * 0.05) * 0.02 * throttle;

        let scaleX = 0.5 * (0.8 + throttle * 0.1) * stallMod.scaleXYMult;
        let scaleY = 0.5 * (0.8 + throttle * 0.1) * stallMod.scaleXYMult;
        let scaleZ = Math.max(0.08, (0.5 * (throttle * 0.45) + flicker) * stallMod.scaleZMult);
        scaleZ *= plumeWakeScale(exhaust, t.wrapper, now);
        if (typeof window !== 'undefined' && window.AirArenaDamageVfx) {
            const hpNow = (typeof window.AirArenaDamageVfx.visualHp === 'function')
                ? window.AirArenaDamageVfx.visualHp(id, t)
                : Number(t.hp);
            if (window.AirArenaDamageVfx.band && window.AirArenaDamageVfx.band(hpNow) === 'heavy') {
                const dmg = (typeof CONFIG !== 'undefined' && CONFIG.visuals && CONFIG.visuals.damage) || {};
                const abMul = Number(dmg.abScaleMul);
                scaleZ *= Number.isFinite(abMul) ? abMul : 0.28;
            }
        }

        exhaust.group.scale.set(scaleX, scaleY, scaleZ);

        let targetOpacity = (0.05 + (throttle * 0.30)) * stallMod.opacityMult;
        if (exhaust.group.children[0] && exhaust.group.children[0].material) {
            exhaust.group.children[0].material.opacity = targetOpacity;
            if (exhaust.group.children[0].material.color) {
                exhaust.group.children[0].material.color.setHex(stallMod.surgePop > 0.25 ? 0xffaa44 : 0xffffff);
            }
        }
        if (exhaust.group.children[1] && exhaust.group.children[1].material) {
            exhaust.group.children[1].material.opacity = Math.min(1.0, targetOpacity * 1.2);
            if (exhaust.group.children[1].material.color) {
                exhaust.group.children[1].material.color.setHex(stallMod.surgePop > 0.25 ? 0xff7722 : 0xffffff);
            }
        }
    });

    if (window.AirArenaEngineAudio && typeof window.AirArenaEngineAudio.tick === 'function') {
        window.AirArenaEngineAudio.tick({
            replayLog: replayExhaustLog,
            replayStep: replayExhaustStep
        });
    }

    if (typeof updateSpatialHelpers === 'function') updateSpatialHelpers();
    if (typeof updateDynamicHUD === 'function') updateDynamicHUD();
    if (typeof window.updateCombatAirspaceVfx === 'function') window.updateCombatAirspaceVfx();
    // Condensation runs AFTER renderCombatFrame (see below) so wingtip samples match live pose.

    // ==========================================
    // 1. ACMI 重播模式
    // ==========================================
    if (GameContext.isReplayMode()) { 
        syncReplayFullFrame();
        const frameDt = Math.max(4, Math.min(80, now - (GameContext.state.lastReplayFrameMs || now)));
        GameContext.state.lastReplayFrameMs = now;

        if (isReplayingAuto) {
            let dt = now - (GameContext.state.lastReplayTime || now);
            GameContext.state.lastReplayTime = now;
            
            if (GameContext.state.virtualReplayTime === undefined) GameContext.state.virtualReplayTime = 1.0;
            let maxTime = battleLog.length + 0.99;
            
            GameContext.state.virtualReplayTime += (dt / 1500);

            if (GameContext.state.virtualReplayTime >= maxTime) {
                GameContext.state.virtualReplayTime = maxTime;
                isReplayingAuto = false;
                let btnPlay = document.getElementById('btn-rep-play');
                if (btnPlay) btnPlay.innerText = "▶ 播放"; 
            }
            
            let sld = document.getElementById('replay-slider');
            if (sld) sld.value = GameContext.state.virtualReplayTime;
        }

        try {
            let val = GameContext.state.virtualReplayTime || 1.0;
            let maxTime = battleLog.length + 0.99;
            let turnIdx = Math.max(0, Math.min(battleLog.length - 1, Math.floor(val) - 1)); 
            let progress = val - Math.floor(val);
            if (progress >= 0.99 || val >= maxTime) { 
                progress = 1.0; 
                turnIdx = Math.max(0, Math.min(battleLog.length - 1, Math.floor(val - 0.01) - 1)); 
            }
            
            if (battleLog[turnIdx]) {
                if (window.AirArenaReplayDirector && typeof window.AirArenaReplayDirector.updateReplayCamera === 'function') {
                    window.AirArenaReplayDirector.updateReplayCamera(battleLog, turnIdx, progress, frameDt);
                }
                if (typeof renderCombatFrame === 'function') renderCombatFrame(battleLog[turnIdx], progress);
                if (typeof updateReplayTags === 'function') updateReplayTags(battleLog[turnIdx], progress);
                if (typeof explosionPool !== 'undefined') {
                    [explosionPool, flashPool, puffPool].forEach(pool => {
                        pool.forEach(mesh => {
                            if (mesh.visible) {
                                mesh.quaternion.copy(camera.quaternion);
                                if (mesh.userData.zRot !== undefined) {
                                    const qZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), mesh.userData.zRot);
                                    mesh.quaternion.multiply(qZ);
                                }
                            }
                        });
                    });
                }
            }
        } catch (e) { 
            console.error("重播渲染遭遇亂流，已由裝甲攔截:", e); 
        }

        if (typeof window.updateCondensationVfx === 'function') window.updateCondensationVfx();
        if (typeof window.updateStallVfx === 'function') window.updateStallVfx();
        if (typeof window.updateDamageVfx === 'function') window.updateDamageVfx();
        if (typeof window.updateMissileHitVfx === 'function') window.updateMissileHitVfx();
        if (window.AirArenaLayeredClouds && typeof window.AirArenaLayeredClouds.update === 'function') {
            window.AirArenaLayeredClouds.update(now, camera);
        }
        if (typeof window.uiRefreshSeatVitals === 'function') window.uiRefreshSeatVitals();
        if (window.AirArenaMultiView && typeof AirArenaMultiView.applyCameraShake === 'function' && camera) {
            const sid = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
            AirArenaMultiView.applyCameraShake(camera, sid);
        }
        renderer.render(scene, camera);
        return;
    }

    // ==========================================
    // 2. 正常戰鬥播放模式
    // ==========================================
    if (GameContext.isAnimating() && Array.isArray(battleLog) && battleLog.length > 0) {
        try {
            if (!GameContext.state._awaitingRadio) {
                const step = (window.AirArenaBatchRun && typeof AirArenaBatchRun.animStep === 'function')
                    ? AirArenaBatchRun.animStep()
                    : 0.012;
                GameContext.state.animProgress += (Number(step) > 0 ? Number(step) : 0.012);
                if (GameContext.state.animProgress > 1.0) GameContext.state.animProgress = 1.0;
            }
            let currentLog = battleLog.length > 0 ? battleLog[battleLog.length - 1] : null; 
            if (currentLog && typeof renderCombatFrame === 'function') renderCombatFrame(currentLog, GameContext.state.animProgress);
            if (typeof updateReplayTags === 'function') updateReplayTags(currentLog, GameContext.state.animProgress);
            
            const stepsPerTurnAnim = (CONFIG && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
            let trackIdx = Math.min(stepsPerTurnAnim, Math.floor(GameContext.state.animProgress * stepsPerTurnAnim));
            const animIds = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'blue'];
            animIds.forEach(id => {
                let t = teams[id]; 
                if (!t || t.isDestroyed) return; 
                if (t.pylons && currentLog) {
                    t.pylons.forEach(p => {
                        let explodeFrame = currentLog[`${id}ExplodedAt`] ? currentLog[`${id}ExplodedAt`][p.id] : undefined;
                        if (explodeFrame !== undefined && trackIdx >= explodeFrame && !p.hasBoomedThisTurn) {
                            let isSelfDestruct = currentLog[`${id}MslIsSelfDestruct`] ? currentLog[`${id}MslIsSelfDestruct`][p.id] : false;
                            if (isSelfDestruct && !GameContext.isReplayMode() && typeof window.uiShowPhaseBanner === 'function') {
                                window.uiShowPhaseBanner(`<span style="font-size:24px; color:#ff5500; font-weight:bold; text-shadow: 2px 2px 4px #000;">💥 飛彈達最大航程自毀</span>`);
                            }
                            p.hasBoomedThisTurn = true; 
                        }
                    });
                }
            });
            // Hit camera shake when playback crosses recorded damage steps (viewing that aircraft).
            if (currentLog && typeof window.triggerViewCameraShake === 'function') {
                if (!GameContext.state._shakeFiredSteps) GameContext.state._shakeFiredSteps = Object.create(null);
                const turnKey = String(battleLog.length);
                animIds.forEach((id) => {
                    const steps = currentLog[id] && currentLog[id].damageSteps;
                    if (!Array.isArray(steps) || !steps.length) return;
                    const key = turnKey + ':' + id;
                    let fired = GameContext.state._shakeFiredSteps[key];
                    if (!fired) fired = GameContext.state._shakeFiredSteps[key] = Object.create(null);
                    for (let i = 0; i < steps.length; i++) {
                        const s = Number(steps[i]);
                        if (!Number.isFinite(s) || trackIdx < s) continue;
                        const mark = s + ':' + i;
                        if (fired[mark]) continue;
                        fired[mark] = 1;
                        const mslHit = currentLog.vfxTriggers && currentLog.vfxTriggers.some((tr) =>
                            tr && tr.type === 'missile_hit' && tr.victimId === id && Number(tr.step) === s
                        );
                        if (mslHit) continue;
                        window.triggerViewCameraShake(id, 0.26);
                    }
                });
            }

            if (GameContext.state.animProgress >= 1.0 && typeof finishTurnSimultaneously === 'function') {
                if (!GameContext.state._awaitingRadio) {
                    GameContext.state._awaitingRadio = true;
                    const proceed = () => {
                        if (!GameContext.isAnimating()) return;
                        GameContext.state._awaitingRadio = false;
                        let tagR = document.getElementById('replay-tag-red');
                        let tagB = document.getElementById('replay-tag-blue');
                        if (tagR) tagR.style.display = 'none';
                        if (tagB) tagB.style.display = 'none';
                        finishTurnSimultaneously();
                    };
                    if (window.AirArenaBatchRun && typeof AirArenaBatchRun.skipVoiceWait === 'function' && AirArenaBatchRun.skipVoiceWait()) {
                        proceed();
                    } else if (window.AirArenaAudio && typeof AirArenaAudio.waitForVoiceIdle === 'function') {
                        AirArenaAudio.waitForVoiceIdle(proceed, 12000);
                    } else {
                        proceed();
                    }
                }
            }
        } catch (err) { 
            console.error("戰鬥播放崩潰，已強制跳轉:", err); 
            GameContext.state._awaitingRadio = false;
            if(typeof finishTurnSimultaneously === 'function') finishTurnSimultaneously(); 
        }
    } else if (!GameContext.isReplayMode()) {
        // Keep chaff sparkles flickering while planning between turns
        GameContext.callService('drawStaticChaff');
        if (window.AirArenaGroundExplosionVfx && typeof window.AirArenaGroundExplosionVfx.syncPlanningCraters === 'function') {
            window.AirArenaGroundExplosionVfx.syncPlanningCraters(battleLog);
        }
        if (window.AirArenaAutocannonVfx && typeof window.AirArenaAutocannonVfx.hideAll === 'function') {
            window.AirArenaAutocannonVfx.hideAll();
        }
        if (window.AirArenaMinigunAudio && typeof window.AirArenaMinigunAudio.stop === 'function') {
            window.AirArenaMinigunAudio.stop();
        }
        if (typeof window.hideCombatVfxPools === 'function') window.hideCombatVfxPools();
    }
    // After combat pose update (or planning idle): refresh / hide condensation & stall VFX.
    if (typeof window.updateCondensationVfx === 'function') window.updateCondensationVfx();
    if (typeof window.updateStallVfx === 'function') window.updateStallVfx();
    if (typeof window.updateDamageVfx === 'function') window.updateDamageVfx();
    if (typeof window.updateMissileHitVfx === 'function') window.updateMissileHitVfx();
    if (window.AirArenaLayeredClouds && typeof window.AirArenaLayeredClouds.update === 'function') {
        window.AirArenaLayeredClouds.update(now, camera);
    }
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.render === 'function') {
        window.AirArenaMultiView.pruneDestroyed();
        window.AirArenaMultiView.render(scene, renderer);
        if (typeof window.AirArenaMultiView.syncOverlayLabels === 'function') {
            window.AirArenaMultiView.syncOverlayLabels();
        }
    } else {
        if (window.AirArenaMultiView && typeof AirArenaMultiView.applyCameraShake === 'function' && camera) {
            const sid = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
            AirArenaMultiView.applyCameraShake(camera, sid);
        }
        renderer.render(scene, camera);
    }
}

// ============================================================================
// 👇 ACMI 戰術重播系統大腦
// ============================================================================

let replayInterval = null;
let isReplayingAuto = false;

function resolveReplayCursor(val) {
    const count = Array.isArray(battleLog) ? battleLog.length : 0;
    if (!count) return null;
    const maxTime = count + 0.99;
    let turnIdx = Math.max(0, Math.min(count - 1, Math.floor(val) - 1));
    let progress = val - Math.floor(val);
    if (progress >= 0.99 || val >= maxTime) {
        progress = 1.0;
        turnIdx = Math.max(0, Math.min(count - 1, Math.floor(val - 0.01) - 1));
    }
    return { turnIdx, progress };
}

/** Replay draws the full canvas. Split chase leaves camera.aspect on a pane, which stretches this frame. */
function syncReplayFullFrame() {
    if (typeof renderer === 'undefined' || !renderer || typeof camera === 'undefined' || !camera) return;
    const canvas = renderer.domElement;
    const width = Math.max(1, canvas.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight || 1);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    const aspect = width / height;
    if (Math.abs((camera.aspect || 0) - aspect) > 0.002) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
    }
}

function refreshReplayDirectorFrame(opts) {
    if (!GameContext.isReplayMode() || !Array.isArray(battleLog) || !battleLog.length) return;
    syncReplayFullFrame();
    const val = GameContext.state.virtualReplayTime || 1.0;
    const cur = resolveReplayCursor(val);
    if (!cur || !battleLog[cur.turnIdx]) return;
    if (window.AirArenaReplayDirector && typeof window.AirArenaReplayDirector.updateReplayCamera === 'function') {
        window.AirArenaReplayDirector.updateReplayCamera(battleLog, cur.turnIdx, cur.progress, 16.6, opts || { snap: true });
    }
    if (typeof renderCombatFrame === 'function') renderCombatFrame(battleLog[cur.turnIdx], cur.progress);
    if (typeof updateReplayTags === 'function') updateReplayTags(battleLog[cur.turnIdx], cur.progress);
    if (typeof window.updateCondensationVfx === 'function') window.updateCondensationVfx();
    if (typeof window.updateStallVfx === 'function') window.updateStallVfx();
    if (typeof window.updateDamageVfx === 'function') window.updateDamageVfx();
    if (typeof window.updateMissileHitVfx === 'function') window.updateMissileHitVfx();
    if (window.AirArenaLayeredClouds && typeof window.AirArenaLayeredClouds.update === 'function') {
        window.AirArenaLayeredClouds.update(performance.now(), camera);
    }
    if (typeof renderer !== 'undefined' && renderer && typeof scene !== 'undefined' && typeof camera !== 'undefined') {
        if (window.AirArenaMultiView && typeof AirArenaMultiView.applyCameraShake === 'function') {
            const sid = (GameContext.getActiveTeamId && GameContext.getActiveTeamId()) || 'red';
            AirArenaMultiView.applyCameraShake(camera, sid);
        }
        renderer.render(scene, camera);
    }
    if (typeof window.uiRefreshSeatVitals === 'function') window.uiRefreshSeatVitals();
}
window.refreshReplayDirectorFrame = refreshReplayDirectorFrame;

function enterReplayMode() {
    if (!GameContext.isReplayMode()) {
        GameContext.setReplayMode(true);
        
        let btnExit = document.getElementById('btn-rep-exit');
        if (btnExit) btnExit.style.display = 'inline-block';
        
        let rs = document.getElementById('replay-status');
        if (rs) { rs.innerText = "🔴 歷史回放中"; rs.style.color = "#ff3355"; }
        
        ((GameContext.getRosterIds && GameContext.getRosterIds()) || ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4']).forEach(id => {
            if (typeof trajectoryMeshes !== 'undefined' && trajectoryMeshes[id]) trajectoryMeshes[id].visible = false;
            if (teams[id] && teams[id].userData && teams[id].userData.gunPreview) teams[id].userData.gunPreview.visible = false;
            if (teams[id] && teams[id].pylons) teams[id].pylons.forEach(p => { if (p.lineMesh) p.lineMesh.visible = false; });
        });
        if (window.ghostWrapper) window.ghostWrapper.visible = false;
        if (typeof threatEnvGroup !== 'undefined' && threatEnvGroup) threatEnvGroup.visible = false;
        if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.hideCcipPreview === 'function') {
            AirArenaBomb.hideCcipPreview();
        }
        if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.hideRocketAimPreview === 'function') {
            AirArenaRocket.hideRocketAimPreview();
        }
        const labels = document.getElementById('multi-view-labels');
        if (labels) {
            labels.innerHTML = '';
            labels.style.display = 'none';
        }
        // Replay animate path returns before MultiView.syncOverlayLabels — clear cam picker here.
        if (window.AirArenaMultiView && typeof window.AirArenaMultiView.syncCamControls === 'function') {
            try { window.AirArenaMultiView.syncCamControls(true); } catch (e) { /* ignore */ }
        } else {
            const camCtl = document.getElementById('multi-view-cam-controls');
            if (camCtl) {
                camCtl.innerHTML = '';
                camCtl.style.display = 'none';
            }
        }
        if (Array.isArray(battleLog)) {
            battleLog.forEach((lg) => {
                if (!lg || !Array.isArray(lg.vfxTriggers)) return;
                lg.vfxTriggers.forEach((tr) => { if (tr && tr._replaySpawned) tr._replaySpawned = false; });
            });
        }
        if (window.AirArenaReplayDirector && typeof window.AirArenaReplayDirector.onEnterReplay === 'function') {
            window.AirArenaReplayDirector.onEnterReplay(
                typeof camera !== 'undefined' ? camera : null,
                typeof controls !== 'undefined' ? controls : null
            );
        }
        // Prebake up to 12-turn wake window so first ACMI frame is not a bake spike.
        if (window.AirArenaCondensation && typeof window.AirArenaCondensation.prebakeRecentWakeCaches === 'function') {
            try { window.AirArenaCondensation.prebakeRecentWakeCaches(12); } catch (e) { /* ignore */ }
        }
        if (typeof window.uiHidePhaseBanner === 'function') window.uiHidePhaseBanner();
        if (typeof window.uiRefreshSeatVitals === 'function') window.uiRefreshSeatVitals();
    }
}

function exitReplayMode() {
    GameContext.setReplayMode(false);
    isReplayingAuto = false;
    if (replayInterval) cancelAnimationFrame(replayInterval);
    
    let btnPlay = document.getElementById('btn-rep-play');
    if (btnPlay) btnPlay.innerText = "▶ 播放";
    
    let btnExit = document.getElementById('btn-rep-exit');
    if (btnExit) btnExit.style.display = 'none';
    
    let rs = document.getElementById('replay-status');
    if (rs) { rs.innerText = "狀態: 戰術規劃中"; rs.style.color = "#aaa"; }
    
    let tagR = document.getElementById('replay-tag-red');
    let tagB = document.getElementById('replay-tag-blue');
    if (tagR) tagR.style.display = 'none';
    if (tagB) tagB.style.display = 'none';

    let sld = document.getElementById('replay-slider');
    if (sld) sld.value = sld.max; 
    ((GameContext.getRosterIds && GameContext.getRosterIds()) || ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4']).forEach(id => {
        const tm = (typeof trajectoryMeshes !== 'undefined') ? trajectoryMeshes[id] : null;
        if (tm && tm.geometry) {
            const total = Number(tm.userData && tm.userData.totalSteps) || 0;
            if (total > 0) tm.geometry.setDrawRange(0, total * 6);
        }
    }); 

    // Restore live poses & visibility for ALL seats (even if the active seat is destroyed).
    const restoreIds = (GameContext.getActiveMatchIds && GameContext.getActiveMatchIds()) || ['red', 'red2', 'red3', 'red4', 'blue', 'blue2', 'blue3', 'blue4'];
    restoreIds.forEach((id) => {
        const t = teams[id];
        if (!t || !t.wrapper) return;
        if (t.matchActive === false) {
            t.wrapper.visible = false;
            return;
        }
        if (t.startPos && t.startQuat) {
            t.wrapper.position.copy(t.startPos);
            t.wrapper.quaternion.copy(t.startQuat);
            if (t.wrapper.userData && t.wrapper.userData.logicalQuat) {
                t.wrapper.userData.logicalQuat.copy(t.startQuat);
            }
        }
        const gone = t.isDestroyed && t.wreckPhase !== 'falling';
        t.wrapper.visible = !gone;
        if (t.wrapper.userData.exhaust) {
            t.wrapper.userData.exhaust.group.visible = !t.isDestroyed;
        }
    });

    if (window.AirArenaStallVfx && typeof window.AirArenaStallVfx.hideAll === 'function') {
        window.AirArenaStallVfx.hideAll();
    }

    // ACMI may leave flare pool meshes visible; restore planning-view static flares only.
    if (typeof window.hideVisualFlares === 'function') window.hideVisualFlares();
    else GameContext.callService('hideVisualFlares');
    GameContext.callService('drawStaticFlares');
    if (typeof AirArenaBomb !== 'undefined' && typeof AirArenaBomb.clearBombVisuals === 'function') {
        AirArenaBomb.clearBombVisuals({ dispose: false });
    }
    if (typeof AirArenaRocket !== 'undefined' && typeof AirArenaRocket.clearRocketVisuals === 'function') {
        AirArenaRocket.clearRocketVisuals({ dispose: false });
    }
    if (window.AirArenaAutocannonVfx && typeof window.AirArenaAutocannonVfx.hideAll === 'function') {
        window.AirArenaAutocannonVfx.hideAll();
    }
    if (window.AirArenaReplayDirector && typeof window.AirArenaReplayDirector.onExitReplay === 'function') {
        window.AirArenaReplayDirector.onExitReplay(
            typeof camera !== 'undefined' ? camera : null,
            typeof controls !== 'undefined' ? controls : null
        );
    }
    if (window.AirArenaMultiView && typeof window.AirArenaMultiView.syncOverlayLabels === 'function') {
        try { window.AirArenaMultiView.syncOverlayLabels(); } catch (e) { /* ignore */ }
    }
    
    const currentTeam = GameContext.getActiveTeamId();
    if (GameContext.getTeam(currentTeam)) GameContext.callService('updateTacticalPreview', GameContext.getTeam(currentTeam));
    if (typeof window.uiRefreshSeatVitals === 'function') window.uiRefreshSeatVitals();
    if (GameContext.state && GameContext.state.phase === 'game_over' && typeof window.uiShowPhaseBanner === 'function') {
        const logs = (typeof battleLog !== 'undefined' && battleLog.length) ? battleLog : [];
        const last = logs[logs.length - 1];
        const winner = (last && last.winner) || 'RESULT UNKNOWN';
        window.uiShowPhaseBanner(
            `<span style="font-size: 40px; color: #ffeb3b; text-shadow: 2px 2px 10px #ff0000;">ENGAGEMENT OVER</span><br><span style="font-size: 24px; color: #fff;">${winner}</span>`,
            true
        );
    }
}

function toggleReplayPlay() {
    let sld = document.getElementById('replay-slider');
    if (!sld || battleLog.length === 0) return;
    
    let btnPlay = document.getElementById('btn-rep-play');
    
    if (isReplayingAuto) {
        isReplayingAuto = false;
        if (btnPlay) btnPlay.innerText = "▶ 播放";
    } else {
        enterReplayMode();
        isReplayingAuto = true;
        
        GameContext.state.lastReplayTime = performance.now();
        
        if (btnPlay) btnPlay.innerText = "⏸ 暫停";
        if (parseFloat(sld.value) >= parseFloat(sld.max)) {
            sld.value = sld.min;
            GameContext.state.virtualReplayTime = parseFloat(sld.min) || 1.0;
        } else {
            GameContext.state.virtualReplayTime = parseFloat(sld.value) || 1.0;
        }
        refreshReplayDirectorFrame({ snap: true });
    }
}

document.addEventListener("DOMContentLoaded", () => {
    let sld = document.getElementById('replay-slider');
    if (sld) {
        sld.addEventListener('input', (e) => {
            if (!e.isTrusted) return;
            enterReplayMode();
            if (window.AirArenaAudio && AirArenaAudio.stopVoice) AirArenaAudio.stopVoice(); 
            
            if (e.isTrusted && isReplayingAuto) {
                isReplayingAuto = false;
                let btnPlay = document.getElementById('btn-rep-play');
                if (btnPlay) btnPlay.innerText = "▶ 播放";
            }
            
            let val = parseFloat(e.target.value); 
            if (Array.isArray(battleLog) && val < (GameContext.state.virtualReplayTime || 0)) {
                battleLog.forEach((lg) => {
                    if (!lg || !Array.isArray(lg.vfxTriggers)) return;
                    lg.vfxTriggers.forEach((tr) => { if (tr && tr._replaySpawned) tr._replaySpawned = false; });
                });
            }
            GameContext.state.virtualReplayTime = val; 
            refreshReplayDirectorFrame({ snap: true });
        });
    }

    let btnPlay = document.getElementById('btn-rep-play');
    if (btnPlay) btnPlay.addEventListener('click', toggleReplayPlay);

    let btnDirector = document.getElementById('btn-rep-director');
    if (btnDirector) {
        btnDirector.addEventListener('click', () => {
            if (!window.AirArenaReplayDirector) return;
            const on = window.AirArenaReplayDirector.toggleEnabled();
            if (on) refreshReplayDirectorFrame({ snap: true });
        });
    }

    let btnAngle = document.getElementById('btn-rep-angle');
    if (btnAngle) {
        btnAngle.addEventListener('click', () => {
            if (!window.AirArenaReplayDirector) return;
            window.AirArenaReplayDirector.cycleAngleOverride();
            refreshReplayDirectorFrame({ snap: true });
        });
    }

    let btnExit = document.getElementById('btn-rep-exit');
    if (btnExit) btnExit.addEventListener('click', exitReplayMode);
});

window.onresize = () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); };

animate();