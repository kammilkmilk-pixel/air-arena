// ============================================================================
// scene.js - Three.js viewport: terrain heightfield, instanced trees,
// Bezier roads + gizmos, brush cursor, GLB buildings, guides, AI-map bake
// ============================================================================

window.MapEditorScene = (function () {
    const meshById = new Map();
    const targetMeshById = new Map();
    const gltfCache = new Map();
    const gltfPending = new Map();
    let renderer, scene, camera, controls, groundMesh, gridHelper;
    let terrainGroup = null;
    let terrainMesh = null;
    let treesGroup = null;
    let roadsGroup = null;
    let roadGizmoGroup = null;
    let brushCursorMesh = null;
    let hemiLight, ambientLight, dirLight, sunVisual;
    let canvas, raycaster, pointer;
    let selectionHelper = null;
    let refOverlayGroup = null;
    let migRefSceneCache = null;
    let guidesVisible = true;
    let animId = 0;
    const skyDomeHolder = { mesh: null };
    const battlefieldCenter = new THREE.Vector3(10, 0, 20);

    function MF() {
        return window.AirArenaMapFeatures || null;
    }

    function colorHex(n) {
        const c = new THREE.Color();
        c.setHex(Number(n) >>> 0);
        return c;
    }

    function disposeObject3D(obj) {
        if (!obj) return;
        obj.traverse((child) => {
            if (child.geometry) child.geometry.dispose();
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach((m) => {
                    if (!m) return;
                    if (m.map) m.map.dispose();
                    m.dispose();
                });
            }
        });
    }

    function createRingLine(radius, y, color, segments = 96) {
        const pts = [];
        for (let i = 0; i <= segments; i++) {
            const a = (i / segments) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8, fog: false });
        return new THREE.Line(geo, mat);
    }

    // ---- LIVE BRUSH CURSOR (Terrain Sculpt & Tree Scatter) ----
    function ensureBrushCursor() {
        if (brushCursorMesh) return brushCursorMesh;
        const pts = [];
        const segs = 48;
        for (let i = 0; i <= segs; i++) {
            const a = (i / segs) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({ color: 0x4de6a8, transparent: true, opacity: 0.95, depthTest: false, fog: false });
        brushCursorMesh = new THREE.Line(geo, mat);
        brushCursorMesh.renderOrder = 999;
        brushCursorMesh.visible = false;
        scene.add(brushCursorMesh);
        return brushCursorMesh;
    }

    function updateBrushCursor(visible, x, z, radius, color) {
        const cur = ensureBrushCursor();
        cur.visible = !!visible;
        if (!visible) return;
        const y = window.MapDocument.sampleTerrainY(x, z);
        cur.position.set(x, y + 0.45, z);
        cur.scale.set(radius, 1, radius);
        if (color != null && cur.material && cur.material.color) {
            cur.material.color.setHex(color >>> 0);
        }
    }

    // ---- TERRAIN HEIGHTFIELD ----
    function rebuildTerrain(doc) {
        if (terrainGroup) {
            scene.remove(terrainGroup);
            disposeObject3D(terrainGroup);
            terrainGroup = null;
            terrainMesh = null;
        }
        const mf = MF();
        const t = doc && doc.terrain;
        if (mf && t && t.enabled) {
            terrainGroup = mf.buildTerrainGroup(t, doc.ground);
            if (terrainGroup) {
                scene.add(terrainGroup);
                terrainMesh = terrainGroup.userData.terrainMesh || null;
                if (groundMesh) groundMesh.visible = false;
                if (gridHelper) gridHelper.visible = false;
                return;
            }
        }
        if (groundMesh) groundMesh.visible = true;
        if (gridHelper) gridHelper.visible = true;
    }

    function updateTerrainLive(doc) {
        const mf = MF();
        if (!mf || !doc || !doc.terrain || !doc.terrain.enabled) return;
        if (!terrainMesh) {
            rebuildTerrain(doc);
            return;
        }
        mf.updateTerrainGeometry(terrainMesh, doc.terrain, doc.ground);
    }

    // ---- INSTANCED PROCEDURAL TREES ----
    function rebuildTrees(doc) {
        if (treesGroup) {
            scene.remove(treesGroup);
            disposeObject3D(treesGroup);
            treesGroup = null;
        }
        const mf = MF();
        if (!mf || !doc || !Array.isArray(doc.trees) || !doc.trees.length) return;
        treesGroup = mf.buildTreesGroup(doc.trees, doc.terrain, doc.ground);
        if (treesGroup) {
            // Trees shouldn't intercept building/terrain raycast
            treesGroup.traverse((c) => {
                if (c.isMesh) c.raycast = () => {};
            });
            scene.add(treesGroup);
        }
    }

    // ---- BEZIER ROADS + INTERACTIVE HANDLES ----
    function rebuildRoadGizmos(doc) {
        if (roadGizmoGroup) {
            scene.remove(roadGizmoGroup);
            disposeObject3D(roadGizmoGroup);
            roadGizmoGroup = null;
        }
        const selId = window.MapDocument.selectedRoadId;
        if (!selId) return;
        const road = window.MapDocument.getRoad(selId);
        if (!road || !Array.isArray(road.points) || !road.points.length) return;

        const g = new THREE.Group();
        g.name = 'EDITOR_ROAD_GIZMOS';
        const nodeGeo = new THREE.SphereGeometry(2.1, 14, 10);
        const handleGeo = new THREE.SphereGeometry(1.35, 10, 8);
        const nodeMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, depthTest: false, fog: false });
        const lastNodeMat = new THREE.MeshBasicMaterial({ color: 0x55ff88, depthTest: false, fog: false });
        const handleMat = new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, fog: false });
        const lineMat = new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.85, depthTest: false, fog: false });

        const wl = doc.terrain && doc.terrain.enabled && doc.terrain.waterEnabled
            ? Number(doc.terrain.waterLevel) || -1.5
            : -999;

        road.points.forEach((p, idx) => {
            const gy = window.MapDocument.sampleTerrainY(p.x, p.z);
            const deckY = road.bridge
                ? Math.max(gy + 1.0, (wl > -900 ? wl : 0) + (road.deckClearance || 8) + 0.9)
                : Math.max(gy + 1.0, wl > -900 ? wl + 2.0 : gy + 1.0);

            const sphere = new THREE.Mesh(nodeGeo, idx === road.points.length - 1 ? lastNodeMat : nodeMat);
            sphere.position.set(p.x, deckY, p.z);
            sphere.renderOrder = 995;
            sphere.userData.roadHandle = { roadId: road.id, ptIndex: idx, kind: 'node' };
            g.add(sphere);

            if (road.points.length >= 2) {
                const hx = Number(p.hx) || 0;
                const hz = Number(p.hz) || 0;
                const ox = p.x + hx;
                const oz = p.z + hz;
                const ix = p.x - hx;
                const iz = p.z - hz;

                if (idx < road.points.length - 1) {
                    const outH = new THREE.Mesh(handleGeo, handleMat);
                    outH.position.set(ox, deckY, oz);
                    outH.renderOrder = 996;
                    outH.userData.roadHandle = { roadId: road.id, ptIndex: idx, kind: 'out' };
                    g.add(outH);
                }
                if (idx > 0) {
                    const inH = new THREE.Mesh(handleGeo, handleMat);
                    inH.position.set(ix, deckY, iz);
                    inH.renderOrder = 996;
                    inH.userData.roadHandle = { roadId: road.id, ptIndex: idx, kind: 'in' };
                    g.add(inH);
                }
                const lGeo = new THREE.BufferGeometry().setFromPoints([
                    new THREE.Vector3(idx > 0 ? ix : p.x, deckY, idx > 0 ? iz : p.z),
                    new THREE.Vector3(idx < road.points.length - 1 ? ox : p.x, deckY, idx < road.points.length - 1 ? oz : p.z)
                ]);
                const line = new THREE.Line(lGeo, lineMat);
                line.renderOrder = 994;
                g.add(line);
            }
        });

        scene.add(g);
        roadGizmoGroup = g;
    }

    function rebuildRoads(doc) {
        if (roadsGroup) {
            scene.remove(roadsGroup);
            disposeObject3D(roadsGroup);
            roadsGroup = null;
        }
        const mf = MF();
        if (mf && doc && Array.isArray(doc.roads) && doc.roads.length) {
            roadsGroup = mf.buildRoadsGroup(doc.roads, doc.terrain, doc.ground);
            if (roadsGroup) scene.add(roadsGroup);
        }
        rebuildRoadGizmos(doc);
    }

    // ---- MIG-21 & ENVELOPE REFERENCE GUIDES ----
    function attachMigReferenceJets(group, cx, cz, bandMin) {
        const placeJets = (srcScene) => {
            if (!group || !group.parent) return;
            const makeJet = (x, y, z) => {
                const clone = srcScene.clone(true);
                const box = new THREE.Box3().setFromObject(clone);
                const sz = box.getSize(new THREE.Vector3());
                const maxAxis = Math.max(sz.x, sz.y, sz.z, 0.001);
                const s = 1.2 / maxAxis;
                clone.scale.set(s, s, s);
                clone.position.set(x, y, z);
                clone.traverse((c) => {
                    if (c.isMesh) c.raycast = () => {};
                });
                return clone;
            };
            group.add(makeJet(cx, 1.8, cz + 6));
            group.add(makeJet(cx, 28, cz));
            group.add(makeJet(cx, bandMin, cz - 6));

            const poleGeo = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(cx, 0, cz),
                new THREE.Vector3(cx, bandMin, cz)
            ]);
            const pole = new THREE.Line(
                poleGeo,
                new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.65, fog: false })
            );
            group.add(pole);
        };

        if (migRefSceneCache) {
            placeJets(migRefSceneCache);
            return;
        }
        const url = window.MapEditorAssets.resolveUrl('assets/models/mig21_red.glb');
        new THREE.GLTFLoader().load(
            url,
            (gltf) => {
                migRefSceneCache = gltf.scene;
                placeJets(gltf.scene);
            },
            undefined,
            () => {}
        );
    }

    function rebuildGuides(doc) {
        if (refOverlayGroup) {
            scene.remove(refOverlayGroup);
            disposeObject3D(refOverlayGroup);
            refOverlayGroup = null;
        }
        const env = (doc && doc.envelope) || window.MapDocument.defaultEnvelope(doc && doc.ground);
        const cx = Number(env.centerX != null ? env.centerX : (doc.ground && doc.ground.centerX) || 10);
        const cz = Number(env.centerZ != null ? env.centerZ : (doc.ground && doc.ground.centerZ) || 20);
        const hardR = Math.max(50, (Number(env.diameter) || 900) * 0.5);
        const warnR = Math.max(10, hardR - (Number(env.warnMargin) || 0));
        const softR = Math.max(10, hardR - (Number(env.softMargin) || 0));
        const alt = env.altitude || {};
        const bandMin = Number(alt.bandMin != null ? alt.bandMin : 35);
        const bandMax = Number(alt.bandMax != null ? alt.bandMax : 92);

        const g = new THREE.Group();
        g.name = 'EDITOR_REF_GUIDES';
        g.visible = guidesVisible;

        const hardRing = createRingLine(hardR, 0.4, 0xff5555, 128);
        hardRing.position.set(cx, 0, cz);
        g.add(hardRing);

        if (warnR < hardR) {
            const warnRing = createRingLine(warnR, 0.35, 0xffaa33, 96);
            warnRing.position.set(cx, 0, cz);
            g.add(warnRing);
        }
        if (softR < warnR) {
            const softRing = createRingLine(softR, 0.3, 0x3d9ead, 96);
            softRing.position.set(cx, 0, cz);
            g.add(softRing);
        }

        const bandR = Math.min(softR, 140);
        const minAltRing = createRingLine(bandR, bandMin, 0x4de6a8, 72);
        minAltRing.position.set(cx, 0, cz);
        g.add(minAltRing);

        const maxAltRing = createRingLine(bandR, bandMax, 0x66aaff, 72);
        maxAltRing.position.set(cx, 0, cz);
        g.add(maxAltRing);

        scene.add(g);
        refOverlayGroup = g;
        attachMigReferenceJets(g, cx, cz, bandMin);
    }

    function setGuidesVisible(on) {
        guidesVisible = !!on;
        if (refOverlayGroup) refOverlayGroup.visible = guidesVisible;
    }

    function getGuidesVisible() {
        return guidesVisible;
    }

    function applyEnvironment(lighting, sky, ground) {
        const L = lighting || {};
        const S = sky || {};
        const g = ground || {};
        battlefieldCenter.set(
            Number(g.centerX != null ? g.centerX : 10),
            0,
            Number(g.centerZ != null ? g.centerZ : 20)
        );

        if (hemiLight) {
            hemiLight.color.setHex((L.hemiSky != null ? L.hemiSky : 0xc4d8ef) >>> 0);
            hemiLight.groundColor.setHex((L.hemiGround != null ? L.hemiGround : 0x5a564c) >>> 0);
            hemiLight.intensity = Number(L.hemiIntensity != null ? L.hemiIntensity : 0.98);
        }
        if (ambientLight) {
            ambientLight.color.setHex((L.ambient != null ? L.ambient : 0xb0bdc8) >>> 0);
            ambientLight.intensity = Number(L.ambientIntensity != null ? L.ambientIntensity : 0.28);
        }

        const sunDir = new THREE.Vector3(
            Number(L.sunDirX != null ? L.sunDirX : -0.55),
            Number(L.sunDirY != null ? L.sunDirY : 0.82),
            Number(L.sunDirZ != null ? L.sunDirZ : -0.35)
        ).normalize();
        if (dirLight) {
            dirLight.color.setHex((L.sunColor != null ? L.sunColor : 0xffefd6) >>> 0);
            dirLight.intensity = Number(L.sunIntensity != null ? L.sunIntensity : 0.58);
            dirLight.position.copy(battlefieldCenter).add(sunDir.clone().multiplyScalar(180));
            dirLight.target.position.copy(battlefieldCenter);
            dirLight.target.updateMatrixWorld();
        }
        if (sunVisual) {
            sunVisual.position.copy(battlefieldCenter).add(sunDir.clone().multiplyScalar(420));
            if (sunVisual.material && sunVisual.material.color) {
                sunVisual.material.color.setHex((L.sunColor != null ? L.sunColor : 0xffefd6) >>> 0);
            }
        }

        if (skyDomeHolder.mesh) {
            scene.remove(skyDomeHolder.mesh);
            disposeObject3D(skyDomeHolder.mesh);
            skyDomeHolder.mesh = null;
        }

        const skyColor = (S.color != null ? S.color : 0x8eb4d4) >>> 0;
        const fogColor = (S.fogColor != null ? S.fogColor : skyColor) >>> 0;
        const fogNear = Number(S.fogNear != null ? S.fogNear : 85);
        const fogFar = Number(S.fogFar != null ? S.fogFar : 540);
        scene.fog = new THREE.Fog(fogColor, fogNear, fogFar);

        if (S.mode === 'texture' && S.texture) {
            const url = window.MapEditorAssets.resolveUrl(S.texture);
            const loader = new THREE.TextureLoader();
            loader.load(
                url,
                (tex) => {
                    tex.encoding = THREE.sRGBEncoding;
                    const radius = Math.max(100, Number(S.radius != null ? S.radius : 800));
                    const dome = new THREE.Mesh(
                        new THREE.SphereGeometry(radius, 48, 32),
                        new THREE.MeshBasicMaterial({
                            map: tex,
                            side: THREE.BackSide,
                            fog: false,
                            depthWrite: false
                        })
                    );
                    dome.name = 'EDITOR_SKY_DOME';
                    dome.position.copy(battlefieldCenter);
                    scene.add(dome);
                    skyDomeHolder.mesh = dome;
                    scene.background = null;
                },
                undefined,
                () => {
                    scene.background = new THREE.Color(skyColor);
                }
            );
        } else {
            scene.background = new THREE.Color(skyColor);
        }
    }

    function createGround(g) {
        if (groundMesh) {
            scene.remove(groundMesh);
            groundMesh.geometry.dispose();
            groundMesh.material.dispose();
        }
        const geo = new THREE.PlaneGeometry(g.width, g.depth);
        const mat = new THREE.MeshStandardMaterial({
            color: colorHex(g.color),
            roughness: 0.98,
            metalness: 0
        });
        groundMesh = new THREE.Mesh(geo, mat);
        groundMesh.name = 'EDITOR_GROUND';
        groundMesh.rotation.x = -Math.PI / 2;
        groundMesh.position.set(g.centerX, -0.02, g.centerZ);
        groundMesh.receiveShadow = true;
        scene.add(groundMesh);

        if (gridHelper) scene.remove(gridHelper);
        gridHelper = new THREE.GridHelper(Math.max(g.width, g.depth), 40, 0x556677, 0x333844);
        gridHelper.position.set(g.centerX, 0, g.centerZ);
        scene.add(gridHelper);
    }

    function tintObject(rootObj, color) {
        if (color == null) return;
        const c = colorHex(color);
        rootObj.traverse((child) => {
            if (!child.isMesh || !child.material) return;
            if (Array.isArray(child.material)) {
                child.material = child.material.map((m) => {
                    if (!m) return m;
                    const cloned = m.clone();
                    if (cloned.color) cloned.color.multiply(c);
                    return cloned;
                });
            } else {
                const cloned = child.material.clone();
                if (cloned.color) cloned.color.multiply(c);
                child.material = cloned;
            }
        });
    }

    function buildBoxMesh(obj) {
        const mf = MF();
        const geo = (mf && typeof mf.buildPrismGeometry === 'function')
            ? mf.buildPrismGeometry(THREE, obj)
            : new THREE.BoxGeometry(obj.w, obj.h, obj.d);
        const mesh = new THREE.Mesh(
            geo,
            new THREE.MeshStandardMaterial({
                color: colorHex(obj.color != null ? obj.color : 0x2c2c2c),
                roughness: 0.85,
                metalness: 0.05
            })
        );
        mesh.position.set(obj.x, obj.y + obj.h / 2, obj.z);
        mesh.rotation.y = obj.rotY || 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.mapObjectId = obj.id;
        return mesh;
    }

    function loadGlb(obj) {
        const group = new THREE.Group();
        group.userData.mapObjectId = obj.id;
        group.userData.glbLoaded = false;
        group.userData.src = obj.src;
        group.userData.color = obj.color;
        group.userData.kind = 'glb';
        group.position.set(obj.x, obj.y, obj.z);
        group.rotation.y = obj.rotY || 0;
        group.scale.set(obj.scaleX, obj.scaleY, obj.scaleZ);

        const url = window.MapEditorAssets.resolveUrl(obj.src);
        const apply = (gltfScene) => {
            if (!group.parent && meshById.get(obj.id) !== group) return;
            const clone = gltfScene.clone(true);
            clone.traverse((child) => {
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    child.userData.mapObjectId = obj.id;
                }
            });
            tintObject(clone, obj.color);
            group.clear();
            group.add(clone);
            group.userData.glbLoaded = true;
            if (window.MapDocument.selectedId === obj.id) {
                updateSelectionVisual();
            }
        };

        const applyError = (err) => {
            console.warn(`[MapEditor] GLB 載入失敗: ${url}`, err);
            if (window.MapEditorTools) {
                fetch('/health', { cache: 'no-store' })
                    .then((r) => {
                        if (r.ok) {
                            window.MapEditorTools.setStatus(`GLB 載入失敗：${url}（檔案不存在或格式錯誤）`);
                        } else {
                            window.MapEditorTools.setStatus('本機伺服器異常，請雙擊桌面「啟動 Air Arena」後按 F5 重整');
                        }
                    })
                    .catch(() => {
                        window.MapEditorTools.setStatus('本機伺服器 (8080) 已停止！請先雙擊桌面「啟動 Air Arena」，再按 F5 重整');
                    });
            }
            const placeholder = new THREE.Mesh(
                new THREE.BoxGeometry(2, 2, 2),
                new THREE.MeshStandardMaterial({ color: 0xaa4444, wireframe: true })
            );
            placeholder.userData.mapObjectId = obj.id;
            placeholder.userData.isErrorPlaceholder = true;
            group.clear();
            group.add(placeholder);
        };

        if (gltfCache.has(url)) {
            apply(gltfCache.get(url));
            return group;
        }

        let promise = gltfPending.get(url);
        if (!promise) {
            promise = new Promise((resolve, reject) => {
                const loader = new THREE.GLTFLoader();
                loader.load(
                    url,
                    (gltf) => {
                        gltfCache.set(url, gltf.scene);
                        gltfPending.delete(url);
                        resolve(gltf.scene);
                    },
                    undefined,
                    (err) => {
                        gltfPending.delete(url);
                        reject(err);
                    }
                );
            });
            gltfPending.set(url, promise);
        }
        promise.then(apply, applyError);
        return group;
    }

    function buildGroundTargetMesh(gt) {
        const group = new THREE.Group();
        group.userData.groundTargetId = gt.id;
        group.position.set(gt.x, gt.y || 0, gt.z);

        const r = Math.max(2, Number(gt.radius) || 7);
        const colorByKind = { radar: 0xff6b35, depot: 0xffb703, aaa: 0xff3b5c, default: 0xff7b42 };
        const col = colorByKind[gt.kind] || 0xff7b42;

        const disc = new THREE.Mesh(
            new THREE.CylinderGeometry(r, r, 0.5, 24),
            new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35 })
        );
        disc.position.y = 0.25;
        disc.userData.groundTargetId = gt.id;
        group.add(disc);

        const core = new THREE.Mesh(
            new THREE.CylinderGeometry(Math.min(2.2, r * 0.35), Math.min(2.2, r * 0.35), 4, 12),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 })
        );
        core.position.y = 2;
        core.userData.groundTargetId = gt.id;
        group.add(core);

        const ring = createRingLine(r, 0.55, col, 48);
        group.add(ring);

        return group;
    }

    function syncGroundTargets(doc) {
        targetMeshById.forEach((m) => {
            scene.remove(m);
            disposeObject3D(m);
        });
        targetMeshById.clear();

        const list = (doc && Array.isArray(doc.groundTargets)) ? doc.groundTargets : [];
        list.forEach((gt) => {
            const mesh = buildGroundTargetMesh(gt);
            targetMeshById.set(gt.id, mesh);
            scene.add(mesh);
        });
    }

    function applyObjectTransform(obj) {
        const mesh = meshById.get(obj.id);
        if (!mesh) return;
        if (obj.kind === 'box') {
            mesh.position.set(obj.x, obj.y + obj.h / 2, obj.z);
            mesh.rotation.y = obj.rotY || 0;
            const params = mesh.geometry && mesh.geometry.parameters;
            if (!params || params.width !== obj.w || params.height !== obj.h || params.depth !== obj.d) {
                mesh.geometry.dispose();
                mesh.geometry = new THREE.BoxGeometry(obj.w, obj.h, obj.d);
            }
            if (mesh.material && mesh.material.color && obj.color != null) {
                mesh.material.color.setHex(obj.color >>> 0);
            }
        } else {
            mesh.position.set(obj.x, obj.y, obj.z);
            mesh.rotation.y = obj.rotY || 0;
            mesh.scale.set(obj.scaleX, obj.scaleY, obj.scaleZ);
        }
        updateSelectionVisual();
    }

    function applyGroundTargetTransform(gt) {
        const mesh = targetMeshById.get(gt.id);
        if (!mesh) return;
        mesh.position.set(gt.x, gt.y || 0, gt.z);
        updateSelectionVisual();
    }

    function syncFromDoc(doc, reason) {
        if (reason === 'live') {
            const obj = window.MapDocument.getObject(window.MapDocument.selectedId);
            if (obj) applyObjectTransform(obj);
            return;
        }
        if (reason === 'live-target') {
            const gt = window.MapDocument.getGroundTarget(window.MapDocument.selectedTargetId);
            if (gt) applyGroundTargetTransform(gt);
            return;
        }
        if (reason === 'terrain-live') {
            updateTerrainLive(doc);
            return;
        }
        if (reason === 'terrain-done') {
            updateTerrainLive(doc);
            rebuildTrees(doc);
            rebuildRoads(doc);
            return;
        }
        if (reason === 'terrain') {
            rebuildTerrain(doc);
            rebuildTrees(doc);
            rebuildRoads(doc);
            return;
        }
        if (reason === 'trees') {
            rebuildTrees(doc);
            return;
        }
        if (reason === 'roads' || reason === 'live-road') {
            rebuildRoads(doc);
            return;
        }
        if (reason === 'select') {
            updateSelectionVisual();
            rebuildRoadGizmos(doc);
            return;
        }
        if (reason === 'meta') return;

        if (reason === 'envelope') {
            rebuildGuides(doc);
            return;
        }

        if (reason === 'target') {
            syncGroundTargets(doc);
            updateSelectionVisual();
            return;
        }

        if (reason === 'env' || reason === 'ground' || reason === 'load' || reason === 'set' || reason === 'import' || reason === 'undo' || !reason) {
            applyEnvironment(doc.lighting, doc.sky, doc.ground);
        }

        if (reason === 'env') return;

        createGround(doc.ground);
        rebuildTerrain(doc);
        rebuildGuides(doc);
        rebuildTrees(doc);
        rebuildRoads(doc);
        syncGroundTargets(doc);

        const keep = new Set(doc.objects.map((o) => o.id));
        meshById.forEach((mesh, id) => {
            if (!keep.has(id)) {
                scene.remove(mesh);
                meshById.delete(id);
            }
        });

        doc.objects.forEach((obj) => {
            const existing = meshById.get(obj.id);
            const canReuse = existing
                && ((obj.kind === 'box' && existing.isMesh)
                    || (obj.kind === 'glb' && existing.userData.kind === 'glb'
                        && existing.userData.src === obj.src
                        && existing.userData.color === obj.color
                        && existing.userData.glbLoaded));
            if (canReuse) {
                applyObjectTransform(obj);
                return;
            }
            if (existing) {
                scene.remove(existing);
                meshById.delete(obj.id);
            }
            const mesh = obj.kind === 'glb' ? loadGlb(obj) : buildBoxMesh(obj);
            meshById.set(obj.id, mesh);
            scene.add(mesh);
        });
        updateSelectionVisual();
    }

    function updateSelectionVisual() {
        if (selectionHelper) {
            scene.remove(selectionHelper);
            selectionHelper = null;
        }
        let target = null;
        let color = 0x3d9ead;
        if (window.MapDocument.selectedId && meshById.has(window.MapDocument.selectedId)) {
            target = meshById.get(window.MapDocument.selectedId);
        } else if (window.MapDocument.selectedTargetId && targetMeshById.has(window.MapDocument.selectedTargetId)) {
            target = targetMeshById.get(window.MapDocument.selectedTargetId);
            color = 0xff9c5a;
        }
        if (!target) return;
        target.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(target);
        if (box.isEmpty()) return;
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const helper = new THREE.Box3Helper(box, color);
        selectionHelper = helper;
        scene.add(helper);
        helper.userData.center = center.clone();
        helper.userData.size = size.clone();
    }

    function pickRoadHandle(clientX, clientY) {
        if (!roadGizmoGroup) return null;
        const rect = canvas.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(roadGizmoGroup.children, true);
        for (let i = 0; i < hits.length; i++) {
            if (hits[i].object && hits[i].object.userData && hits[i].object.userData.roadHandle) {
                return hits[i].object.userData.roadHandle;
            }
        }
        return null;
    }

    function pickItem(clientX, clientY) {
        const rh = pickRoadHandle(clientX, clientY);
        if (rh) return { kind: 'road-handle', handle: rh };

        const rect = canvas.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);

        const targetRoots = Array.from(targetMeshById.values());
        const tHits = raycaster.intersectObjects(targetRoots, true);
        for (let i = 0; i < tHits.length; i++) {
            let o = tHits[i].object;
            while (o) {
                if (o.userData && o.userData.groundTargetId) {
                    return { kind: 'target', id: o.userData.groundTargetId };
                }
                o = o.parent;
            }
        }

        const roots = Array.from(meshById.values());
        const hits = raycaster.intersectObjects(roots, true);
        for (let i = 0; i < hits.length; i++) {
            let o = hits[i].object;
            while (o) {
                if (o.userData && o.userData.mapObjectId) {
                    return { kind: 'object', id: o.userData.mapObjectId };
                }
                o = o.parent;
            }
        }

        if (roadsGroup) {
            const rHits = raycaster.intersectObjects(roadsGroup.children, true);
            for (let i = 0; i < rHits.length; i++) {
                let o = rHits[i].object;
                while (o) {
                    if (o.userData && o.userData.roadId) {
                        return { kind: 'road', id: o.userData.roadId };
                    }
                    o = o.parent;
                }
            }
        }
        return null;
    }

    function pickObjectId(clientX, clientY) {
        const hit = pickItem(clientX, clientY);
        return hit && hit.kind === 'object' ? hit.id : null;
    }

    function pickGroundPoint(clientX, clientY) {
        const rect = canvas.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);

        if (terrainMesh) {
            const hits = raycaster.intersectObject(terrainMesh, false);
            if (hits.length) return hits[0].point.clone();
        }
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        const target = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(plane, target)) return target;
        return null;
    }

    function bakeAiMapFromScene(doc, cellSize = 10) {
        if (!window.AirArenaAiMap || typeof window.AirArenaAiMap.bakeFromRoofBoxes !== 'function') {
            throw new Error('AirArenaAiMap 未載入');
        }
        const g = (doc && doc.ground) || {};
        const width = Number(g.width) || 900;
        const depth = Number(g.depth) || 900;
        const centerX = Number(g.centerX != null ? g.centerX : 0);
        const centerZ = Number(g.centerZ != null ? g.centerZ : 0);

        const roofBoxes = [];
        let boxCount = 0;
        let glbCount = 0;
        let terrainCells = 0;
        let pendingGlbs = 0;
        let maxRoofY = 0;

        // Include sculpted terrain hills/mountains in AI spatial OS!
        const mf = MF();
        if (mf && doc.terrain && doc.terrain.enabled) {
            const tBoxes = mf.collectTerrainRoofBoxes(doc.terrain, doc.ground);
            tBoxes.forEach((tb) => {
                roofBoxes.push(tb);
                if (tb.roofY > maxRoofY) maxRoofY = tb.roofY;
                terrainCells += 1;
            });
        }

        (doc.objects || []).forEach((obj) => {
            if (!obj || obj.collision === false) return;
            const mesh = meshById.get(obj.id);
            if (obj.kind === 'glb') {
                if (!mesh || !mesh.userData.glbLoaded) {
                    pendingGlbs += 1;
                    return;
                }
                mesh.updateMatrixWorld(true);
                let added = false;
                mesh.traverse((child) => {
                    if (!child.isMesh || child.userData.isErrorPlaceholder) return;
                    const b = new THREE.Box3().setFromObject(child);
                    if (b.isEmpty() || b.max.y <= 0.1) return;
                    roofBoxes.push({
                        minX: b.min.x,
                        maxX: b.max.x,
                        minZ: b.min.z,
                        maxZ: b.max.z,
                        roofY: b.max.y
                    });
                    if (b.max.y > maxRoofY) maxRoofY = b.max.y;
                    added = true;
                });
                if (added) glbCount += 1;
            } else {
                if (mesh) {
                    mesh.updateMatrixWorld(true);
                    const b = new THREE.Box3().setFromObject(mesh);
                    if (!b.isEmpty() && b.max.y > 0.1) {
                        roofBoxes.push({
                            minX: b.min.x,
                            maxX: b.max.x,
                            minZ: b.min.z,
                            maxZ: b.max.z,
                            roofY: b.max.y
                        });
                        if (b.max.y > maxRoofY) maxRoofY = b.max.y;
                        boxCount += 1;
                    }
                } else {
                    const roofY = (Number(obj.y) || 0) + Math.max(0.1, Number(obj.h) || 10);
                    roofBoxes.push({
                        minX: obj.x - obj.w * 0.5,
                        maxX: obj.x + obj.w * 0.5,
                        minZ: obj.z - obj.d * 0.5,
                        maxZ: obj.z + obj.d * 0.5,
                        roofY
                    });
                    if (roofY > maxRoofY) maxRoofY = roofY;
                    boxCount += 1;
                }
            }
        });

        const baked = window.AirArenaAiMap.bakeFromRoofBoxes(roofBoxes, {
            mapId: doc.name || 'map',
            source: 'editor-glb-terrain-bake',
            cellSize,
            originX: centerX - width * 0.5,
            originZ: centerZ - depth * 0.5,
            width,
            depth
        });
        const json = window.AirArenaAiMap.toJSON ? window.AirArenaAiMap.toJSON(baked) : baked;
        return { json, boxCount, glbCount, terrainCells, pendingGlbs, maxRoofY: Number(maxRoofY.toFixed(1)), cols: baked.cols, rows: baked.rows };
    }

    function getMesh(id) {
        return meshById.get(id) || null;
    }

    function init(canvasEl) {
        canvas = canvasEl;
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.shadowMap.enabled = true;

        scene = new THREE.Scene();
        scene.background = new THREE.Color(0x8eb4d4);
        scene.fog = new THREE.Fog(0x8eb4d4, 120, 420);

        camera = new THREE.PerspectiveCamera(55, 1, 0.5, 2500);
        camera.position.set(40, 55, 80);

        controls = new THREE.OrbitControls(camera, canvas);
        controls.target.set(10, 0, 20);
        controls.enableDamping = true;
        controls.mouseButtons = {
            LEFT: -1,
            MIDDLE: THREE.MOUSE.DOLLY,
            RIGHT: THREE.MOUSE.ROTATE
        };

        hemiLight = new THREE.HemisphereLight(0xc4d8ef, 0x5a564c, 0.98);
        scene.add(hemiLight);
        ambientLight = new THREE.AmbientLight(0xb0bdc8, 0.28);
        scene.add(ambientLight);
        dirLight = new THREE.DirectionalLight(0xffefd6, 0.58);
        dirLight.position.set(40, 80, 20);
        dirLight.castShadow = true;
        scene.add(dirLight);
        scene.add(dirLight.target);
        sunVisual = new THREE.Mesh(
            new THREE.SphereGeometry(12, 24, 12),
            new THREE.MeshBasicMaterial({ color: 0xffe6b8, fog: false, transparent: true, opacity: 0.75 })
        );
        sunVisual.position.set(-80, 160, -40);
        scene.add(sunVisual);

        raycaster = new THREE.Raycaster();
        pointer = new THREE.Vector2();

        createGround(window.MapDocument.doc.ground);
        rebuildTerrain(window.MapDocument.doc);
        rebuildGuides(window.MapDocument.doc);
        applyEnvironment(
            window.MapDocument.doc.lighting,
            window.MapDocument.doc.sky,
            window.MapDocument.doc.ground
        );
        resize();
        window.addEventListener('resize', resize);

        function loop() {
            animId = requestAnimationFrame(loop);
            controls.update();
            renderer.render(scene, camera);
        }
        loop();
    }

    function resize() {
        if (!canvas || !renderer) return;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w < 1 || h < 1) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
    }

    function setOrbitEnabled(on) {
        if (controls) controls.enabled = on;
    }

    return {
        init,
        resize,
        syncFromDoc,
        updateSelectionVisual,
        updateBrushCursor,
        pickItem,
        pickRoadHandle,
        pickObjectId,
        pickGroundPoint,
        getMesh,
        setOrbitEnabled,
        setGuidesVisible,
        getGuidesVisible,
        bakeAiMapFromScene,
        get camera() { return camera; },
        get controls() { return controls; },
        get scene() { return scene; }
    };
})();
