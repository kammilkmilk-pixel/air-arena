// ============================================================================
// tools.js - select / box / move / target / sculpt terrain / random trees / Bezier road
// ============================================================================

window.MapEditorTools = (function () {
    let tool = 'select';
    let sculptMode = 'raise'; // raise | lower | flatten | smooth
    let treeBrushMode = 'paint'; // paint | erase
    let dragging = false;
    let dragKind = 'object'; // object | target | sculpt | trees | road-handle
    let dragId = null;
    let dragRoadHandle = null;
    let dragOffset = new THREE.Vector3();
    let lastBrushMs = 0;

    function el(id) {
        return document.getElementById(id);
    }

    function setStatus(msg) {
        const s = el('status');
        if (s) s.textContent = msg || '';
    }

    function getSculptSettings() {
        return {
            mode: sculptMode,
            radius: Number((el('sculpt-radius') && el('sculpt-radius').value) || 45),
            strength: Number((el('sculpt-strength') && el('sculpt-strength').value) || 2.5),
            targetY: Number((el('sculpt-target-y') && el('sculpt-target-y').value) || 0)
        };
    }

    function getTreeSettings() {
        return {
            radius: Number((el('tree-radius') && el('tree-radius').value) || 55),
            count: Number((el('tree-count') && el('tree-count').value) || 24),
            styleMode: (el('tree-style') && el('tree-style').value) || 'mixed',
            minSpacing: Number((el('tree-spacing') && el('tree-spacing').value) || 5),
            minScale: Number((el('tree-min-scale') && el('tree-min-scale').value) || 0.8),
            maxScale: Number((el('tree-max-scale') && el('tree-max-scale').value) || 1.45)
        };
    }

    function brushColorForCurrentTool(shiftHeld) {
        if (tool === 'sculpt') {
            if (sculptMode === 'lower') return 0x5ab4ff;
            if (sculptMode === 'flatten') return 0xffd166;
            if (sculptMode === 'smooth') return 0xc792ea;
            return 0x4de6a8;
        }
        if (tool === 'trees') {
            return (treeBrushMode === 'erase' || shiftHeld) ? 0xff5566 : 0x66dd55;
        }
        return 0x4de6a8;
    }

    function hideAllPopovers(exceptId) {
        ['asset-picker', 'sculpt-panel', 'tree-panel', 'road-panel'].forEach((id) => {
            const p = el(id);
            if (p && id !== exceptId) p.hidden = true;
        });
    }

    function setTool(next) {
        tool = next;
        document.querySelectorAll('.tool-btn').forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.tool === tool);
        });
        if (tool === 'sculpt') {
            hideAllPopovers('sculpt-panel');
            if (el('sculpt-panel')) el('sculpt-panel').hidden = false;
        } else if (tool === 'trees') {
            hideAllPopovers('tree-panel');
            if (el('tree-panel')) el('tree-panel').hidden = false;
        } else if (tool === 'road') {
            hideAllPopovers('road-panel');
            if (el('road-panel')) el('road-panel').hidden = false;
        } else {
            hideAllPopovers(null);
            window.MapEditorScene.updateBrushCursor(false);
        }
        const labels = {
            select: '選取 (V)',
            box: '放置方塊 (B)',
            move: '拖曳移動 XZ (G)',
            target: '放置對地目標 (T)',
            sculpt: '地形雕塑 (S) — 左鍵塗抹高低差／挖河',
            trees: '隨機樹木 (F) — 左鍵種樹 / Shift+左鍵清除',
            road: '貝茲道路 (R) — 左鍵依序點選延伸曲線，拖曳青點/黃把手調弧度'
        };
        setStatus(`工具：${labels[tool] || tool}`);
    }

    function applySculptAt(pt) {
        if (!pt) return;
        const cfg = getSculptSettings();
        window.MapDocument.sculptTerrainLive({
            x: pt.x,
            z: pt.z,
            radius: cfg.radius,
            strength: cfg.strength,
            mode: cfg.mode,
            targetY: cfg.targetY
        });
    }

    function applyTreeBrushAt(pt, shiftHeld) {
        if (!pt) return;
        const cfg = getTreeSettings();
        if (treeBrushMode === 'erase' || shiftHeld) {
            const n = window.MapDocument.eraseTreesInRadius(pt.x, pt.z, cfg.radius);
            if (n > 0) setStatus(`已清除 ${n} 棵樹（剩餘 ${window.MapDocument.doc.trees.length} 棵）`);
        } else {
            const n = window.MapDocument.scatterTrees({
                cx: pt.x,
                cz: pt.z,
                radius: cfg.radius,
                count: cfg.count,
                styleMode: cfg.styleMode,
                minSpacing: cfg.minSpacing,
                minScale: cfg.minScale,
                maxScale: cfg.maxScale
            });
            setStatus(`新增 ${n} 棵隨機樹（全圖共 ${window.MapDocument.doc.trees.length} 棵）`);
        }
    }

    function onPointerDown(e) {
        if (e.button !== 0) return;

        // 1. Sculpt brush stroke
        if (tool === 'sculpt') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            window.MapDocument.pushUndo();
            if (sculptMode === 'flatten' && e.altKey && el('sculpt-target-y')) {
                el('sculpt-target-y').value = pt.y.toFixed(1);
            }
            dragging = true;
            dragKind = 'sculpt';
            window.MapEditorScene.setOrbitEnabled(false);
            applySculptAt(pt);
            lastBrushMs = performance.now();
            return;
        }

        // 2. Tree scatter / erase brush
        if (tool === 'trees') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            dragging = true;
            dragKind = 'trees';
            window.MapEditorScene.setOrbitEnabled(false);
            applyTreeBrushAt(pt, e.shiftKey);
            lastBrushMs = performance.now();
            return;
        }

        // 3. Bezier road tool: drag handle if clicked, otherwise append/start road!
        if (tool === 'road') {
            const rh = window.MapEditorScene.pickRoadHandle(e.clientX, e.clientY);
            if (rh) {
                dragging = true;
                dragKind = 'road-handle';
                dragRoadHandle = rh;
                window.MapEditorScene.setOrbitEnabled(false);
                window.MapDocument.pushUndo();
                return;
            }
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            const px = Math.round(pt.x * 2) / 2;
            const pz = Math.round(pt.z * 2) / 2;
            const curRoad = window.MapDocument.getRoad(window.MapDocument.selectedRoadId);
            if (!curRoad) {
                const width = Number((el('road-width') && el('road-width').value) || 14);
                const bridge = !!(el('road-bridge') && el('road-bridge').checked);
                window.MapDocument.addRoad({ x: px, z: pz }, { width, bridge });
                setStatus('已建立貝茲道路起點，請繼續點擊下一個點延伸道路');
            } else {
                window.MapDocument.appendRoadPoint(curRoad.id, px, pz);
                setStatus(`已延伸 ${curRoad.name}（共 ${curRoad.points.length} 個節點，拖曳青點/黃把手可調曲線）`);
            }
            return;
        }

        // 4. Box tool
        if (tool === 'box') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            const px = Math.round(pt.x * 2) / 2;
            const pz = Math.round(pt.z * 2) / 2;
            window.MapDocument.addObject({
                kind: 'box',
                x: px,
                y: Number(window.MapDocument.sampleTerrainY(px, pz).toFixed(2)),
                z: pz,
                w: 8, d: 8, h: 20,
                rotY: 0,
                color: 0x2c2c2c,
                collision: true
            });
            return;
        }

        // 5. Ground target tool
        if (tool === 'target') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            const px = Math.round(pt.x * 2) / 2;
            const pz = Math.round(pt.z * 2) / 2;
            const n = (window.MapDocument.doc.groundTargets || []).length + 1;
            window.MapDocument.addGroundTarget({
                name: `目標 ${n}`,
                kind: 'radar',
                x: px,
                y: Number(window.MapDocument.sampleTerrainY(px, pz).toFixed(2)),
                z: pz,
                radius: 7,
                hp: 100
            });
            return;
        }

        // 6. Select / Move tools (supports objects, ground targets, roads, and Bezier handles!)
        if (tool === 'select' || tool === 'move') {
            const hit = window.MapEditorScene.pickItem(e.clientX, e.clientY);
            if (hit) {
                if (hit.kind === 'road-handle') {
                    dragging = true;
                    dragKind = 'road-handle';
                    dragRoadHandle = hit.handle;
                    window.MapEditorScene.setOrbitEnabled(false);
                    window.MapDocument.pushUndo();
                    return;
                }
                if (hit.kind === 'road') {
                    window.MapDocument.selectRoad(hit.id);
                    return;
                }
                if (hit.kind === 'target') {
                    window.MapDocument.selectTarget(hit.id);
                } else {
                    window.MapDocument.select(hit.id);
                }
                if (tool === 'move') {
                    const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
                    const item = hit.kind === 'target'
                        ? window.MapDocument.getGroundTarget(hit.id)
                        : window.MapDocument.getObject(hit.id);
                    if (pt && item) {
                        dragging = true;
                        dragKind = hit.kind;
                        dragId = hit.id;
                        dragOffset.set(item.x - pt.x, 0, item.z - pt.z);
                        window.MapEditorScene.setOrbitEnabled(false);
                        window.MapDocument.pushUndo();
                    }
                }
            } else if (tool === 'select') {
                window.MapDocument.select(null);
            }
        }
    }

    function onPointerMove(e) {
        // Update 3D brush ring cursor when in sculpt or trees mode
        if (tool === 'sculpt' || tool === 'trees') {
            const canvas = el('viewport');
            if (e.target === canvas || dragging) {
                const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
                if (pt) {
                    const radius = tool === 'sculpt' ? getSculptSettings().radius : getTreeSettings().radius;
                    window.MapEditorScene.updateBrushCursor(true, pt.x, pt.z, radius, brushColorForCurrentTool(e.shiftKey));
                }
            } else {
                window.MapEditorScene.updateBrushCursor(false);
            }
        }

        if (!dragging) return;
        const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
        if (!pt) return;

        if (dragKind === 'sculpt') {
            const now = performance.now();
            if (now - lastBrushMs >= 32) {
                applySculptAt(pt);
                lastBrushMs = now;
            }
            return;
        }
        if (dragKind === 'trees') {
            const now = performance.now();
            if (now - lastBrushMs >= 160) {
                applyTreeBrushAt(pt, e.shiftKey);
                lastBrushMs = now;
            }
            return;
        }
        if (dragKind === 'road-handle' && dragRoadHandle) {
            const road = window.MapDocument.getRoad(dragRoadHandle.roadId);
            if (!road || !road.points[dragRoadHandle.ptIndex]) return;
            const node = road.points[dragRoadHandle.ptIndex];
            const px = Math.round(pt.x * 2) / 2;
            const pz = Math.round(pt.z * 2) / 2;
            if (dragRoadHandle.kind === 'node') {
                window.MapDocument.updateRoadPointLive(road.id, dragRoadHandle.ptIndex, { x: px, z: pz });
            } else if (dragRoadHandle.kind === 'out') {
                window.MapDocument.updateRoadPointLive(road.id, dragRoadHandle.ptIndex, {
                    hx: Number((px - node.x).toFixed(2)),
                    hz: Number((pz - node.z).toFixed(2))
                });
            } else if (dragRoadHandle.kind === 'in') {
                window.MapDocument.updateRoadPointLive(road.id, dragRoadHandle.ptIndex, {
                    hx: Number((node.x - px).toFixed(2)),
                    hz: Number((node.z - pz).toFixed(2))
                });
            }
            return;
        }
        if (!dragId) return;
        const nx = Math.round((pt.x + dragOffset.x) * 2) / 2;
        const nz = Math.round((pt.z + dragOffset.z) * 2) / 2;
        const ny = Number(window.MapDocument.sampleTerrainY(nx, nz).toFixed(2));
        if (dragKind === 'target') {
            window.MapDocument.updateGroundTargetLive(dragId, { x: nx, y: ny, z: nz });
        } else {
            window.MapDocument.updateObjectLive(dragId, { x: nx, y: ny, z: nz });
        }
    }

    function onPointerUp() {
        if (!dragging) return;
        const endedKind = dragKind;
        dragging = false;
        dragId = null;
        dragRoadHandle = null;
        window.MapEditorScene.setOrbitEnabled(true);
        if (endedKind === 'sculpt') {
            window.MapDocument.commitTerrainStroke();
        } else if (endedKind === 'road-handle') {
            window.MapDocument.commitRoadDrag();
        } else if (endedKind === 'object' || endedKind === 'target') {
            window.MapDocument.saveDraft();
        }
    }

    function bind() {
        document.querySelectorAll('.tool-btn').forEach((btn) => {
            btn.addEventListener('click', () => setTool(btn.dataset.tool));
        });

        const canvas = el('viewport');
        canvas.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);

        el('btn-delete').addEventListener('click', () => {
            if (window.MapDocument.selectedId) {
                window.MapDocument.removeObject(window.MapDocument.selectedId);
            } else if (window.MapDocument.selectedTargetId) {
                window.MapDocument.removeGroundTarget(window.MapDocument.selectedTargetId);
            } else if (window.MapDocument.selectedRoadId) {
                window.MapDocument.removeRoad(window.MapDocument.selectedRoadId);
            }
        });
        el('btn-duplicate').addEventListener('click', () => {
            window.MapDocument.duplicateSelected();
        });

        // ---- GLB Picker ----
        const picker = el('asset-picker');
        const filterInput = el('asset-filter');
        const assetSelect = el('asset-select');

        if (filterInput && assetSelect) {
            filterInput.addEventListener('input', () => {
                window.MapEditorAssets.populateSelect(assetSelect, filterInput.value);
            });
        }
        el('btn-add-glb').addEventListener('click', () => {
            const opening = picker.hidden;
            hideAllPopovers(opening ? 'asset-picker' : null);
            picker.hidden = !opening;
            if (!picker.hidden && filterInput) filterInput.focus();
        });
        el('btn-cancel-glb').addEventListener('click', () => {
            picker.hidden = true;
        });
        el('btn-place-glb').addEventListener('click', () => {
            const custom = el('asset-custom').value.trim();
            const selected = assetSelect.value;
            let src = custom || selected;
            if (!src) return;
            src = window.MapEditorAssets.normalizeGamePath(src);
            if (custom) el('asset-custom').value = src;
            const ctrl = window.MapEditorScene.controls;
            const g = window.MapDocument.doc.ground;
            const px = ctrl && ctrl.target ? Math.round(ctrl.target.x * 2) / 2 : g.centerX;
            const pz = ctrl && ctrl.target ? Math.round(ctrl.target.z * 2) / 2 : g.centerZ;
            const py = Number(window.MapDocument.sampleTerrainY(px, pz).toFixed(2));
            window.MapDocument.addObject({
                kind: 'glb',
                src,
                x: px,
                y: py,
                z: pz,
                rotY: 0,
                scaleX: 1,
                scaleY: 1,
                scaleZ: 1,
                color: null,
                collision: true
            });
            picker.hidden = true;
            setTool('move');
            setStatus(`已放置 GLB：${src.split('/').pop()}（已貼地 Y=${py}，左鍵拖曳定位，Q/E 旋轉 90°）`);
        });

        // ---- Sculpt Panel ----
        document.querySelectorAll('.sculpt-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                sculptMode = btn.dataset.sculptMode || 'raise';
                document.querySelectorAll('.sculpt-mode-btn').forEach((b) => {
                    b.classList.toggle('is-active', b.dataset.sculptMode === sculptMode);
                });
            });
        });
        if (el('sculpt-water-on')) {
            el('sculpt-water-on').addEventListener('change', () => {
                window.MapDocument.updateTerrainMeta({ waterEnabled: el('sculpt-water-on').checked });
            });
        }
        if (el('sculpt-water-level')) {
            el('sculpt-water-level').addEventListener('change', () => {
                window.MapDocument.updateTerrainMeta({ waterLevel: Number(el('sculpt-water-level').value) });
            });
        }
        if (el('btn-snap-all-terrain')) {
            el('btn-snap-all-terrain').addEventListener('click', () => {
                window.MapDocument.snapAllToTerrain();
                setStatus('已將所有建築與對地目標自動貼齊目前地形高度');
            });
        }
        if (el('btn-reset-terrain')) {
            el('btn-reset-terrain').addEventListener('click', () => {
                window.MapDocument.resetTerrain();
                setStatus('已重設為平坦雕塑地形');
            });
        }
        if (el('btn-close-sculpt')) {
            el('btn-close-sculpt').addEventListener('click', () => setTool('select'));
        }

        // ---- Tree Panel ----
        document.querySelectorAll('.tree-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                treeBrushMode = btn.dataset.treeMode || 'paint';
                document.querySelectorAll('.tree-mode-btn').forEach((b) => {
                    b.classList.toggle('is-active', b.dataset.treeMode === treeBrushMode);
                });
            });
        });
        if (el('btn-scatter-global-trees')) {
            el('btn-scatter-global-trees').addEventListener('click', () => {
                const g = window.MapDocument.doc.ground;
                const cfg = getTreeSettings();
                const n = window.MapDocument.scatterTrees({
                    cx: g.centerX,
                    cz: g.centerZ,
                    radius: Math.min(g.width, g.depth) * 0.44,
                    count: 250,
                    styleMode: cfg.styleMode,
                    minSpacing: Math.max(5, cfg.minSpacing),
                    minScale: cfg.minScale,
                    maxScale: cfg.maxScale
                });
                setStatus(`全圖隨機造林完成：新增 ${n} 棵樹（總計 ${window.MapDocument.doc.trees.length} 棵，自動避開水面、建築與道路）`);
            });
        }
        if (el('btn-clear-trees')) {
            el('btn-clear-trees').addEventListener('click', () => {
                window.MapDocument.clearAllTrees();
                setStatus('已清除全部隨機樹木');
            });
        }
        if (el('btn-close-trees')) {
            el('btn-close-trees').addEventListener('click', () => setTool('select'));
        }

        // ---- Bezier Road Panel ----
        if (el('btn-new-road')) {
            el('btn-new-road').addEventListener('click', () => {
                window.MapDocument.selectRoad(null);
                setStatus('準備繪製新貝茲道路：請在地面依序左鍵點擊起點與延伸點');
            });
        }
        if (el('btn-road-pop')) {
            el('btn-road-pop').addEventListener('click', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.popRoadPoint(window.MapDocument.selectedRoadId);
                }
            });
        }
        if (el('btn-road-smooth')) {
            el('btn-road-smooth').addEventListener('click', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.smoothRoad(window.MapDocument.selectedRoadId);
                    setStatus('已自動平滑貝茲控制把手');
                }
            });
        }
        if (el('road-width')) {
            el('road-width').addEventListener('change', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.updateRoad(window.MapDocument.selectedRoadId, { width: Number(el('road-width').value) });
                }
            });
        }
        if (el('road-bridge')) {
            el('road-bridge').addEventListener('change', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.updateRoad(window.MapDocument.selectedRoadId, { bridge: el('road-bridge').checked });
                }
            });
        }
        if (el('road-clearance')) {
            el('road-clearance').addEventListener('change', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.updateRoad(window.MapDocument.selectedRoadId, { deckClearance: Number(el('road-clearance').value) });
                }
            });
        }
        if (el('btn-road-delete')) {
            el('btn-road-delete').addEventListener('click', () => {
                if (window.MapDocument.selectedRoadId) {
                    window.MapDocument.removeRoad(window.MapDocument.selectedRoadId);
                }
            });
        }
        if (el('btn-close-road')) {
            el('btn-close-road').addEventListener('click', () => setTool('select'));
        }

        // ---- Guides Toggle ----
        const guidesBtn = el('btn-toggle-guides');
        if (guidesBtn) {
            const syncBtn = () => {
                const on = window.MapEditorScene.getGuidesVisible();
                guidesBtn.classList.toggle('topbar-btn-active', on);
                guidesBtn.textContent = on ? '參考線：開' : '參考線：關';
            };
            syncBtn();
            guidesBtn.addEventListener('click', () => {
                window.MapEditorScene.setGuidesVisible(!window.MapEditorScene.getGuidesVisible());
                syncBtn();
            });
        }

        // ---- Hotkeys ----
        window.addEventListener('keydown', (e) => {
            if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (window.MapDocument.selectedId) {
                    e.preventDefault();
                    window.MapDocument.removeObject(window.MapDocument.selectedId);
                } else if (window.MapDocument.selectedTargetId) {
                    e.preventDefault();
                    window.MapDocument.removeGroundTarget(window.MapDocument.selectedTargetId);
                } else if (window.MapDocument.selectedRoadId) {
                    e.preventDefault();
                    window.MapDocument.removeRoad(window.MapDocument.selectedRoadId);
                }
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                window.MapDocument.undo();
            }
            if (e.key === 'v' || e.key === 'V') setTool('select');
            if (e.key === 'b' || e.key === 'B') setTool('box');
            if (e.key === 'g' || e.key === 'G') setTool('move');
            if (e.key === 't' || e.key === 'T') setTool('target');
            if (e.key === 's' || e.key === 'S') setTool('sculpt');
            if (e.key === 'f' || e.key === 'F') setTool('trees');
            if (e.key === 'r' || e.key === 'R') setTool('road');
            if ((e.key === 'q' || e.key === 'Q') && window.MapDocument.selectedId) {
                const o = window.MapDocument.getObject(window.MapDocument.selectedId);
                if (o) window.MapDocument.updateObject(o.id, { rotY: (o.rotY || 0) - Math.PI / 2 });
            }
            if ((e.key === 'e' || e.key === 'E') && window.MapDocument.selectedId) {
                const o = window.MapDocument.getObject(window.MapDocument.selectedId);
                if (o) window.MapDocument.updateObject(o.id, { rotY: (o.rotY || 0) + Math.PI / 2 });
            }
        });
    }

    return { bind, setTool, get tool() { return tool; }, setStatus };
})();
