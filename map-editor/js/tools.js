// ============================================================================
// tools.js - select / place box / place target / move XZ / GLB picker / hotkeys
// ============================================================================

window.MapEditorTools = (function () {
    let tool = 'select';
    let dragging = false;
    let dragKind = 'object';
    let dragId = null;
    let dragOffset = new THREE.Vector3();

    function setStatus(msg) {
        const el = document.getElementById('status');
        if (el) el.textContent = msg || '';
    }

    function setTool(next) {
        tool = next;
        document.querySelectorAll('.tool-btn').forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.tool === tool);
        });
        const labels = { select: '選取', box: '放置方塊', move: '拖曳移動 XZ', target: '放置對地目標' };
        setStatus(`工具：${labels[tool] || tool}`);
    }

    function onPointerDown(e) {
        if (e.button !== 0) return;

        if (tool === 'box') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            window.MapDocument.addObject({
                kind: 'box',
                x: Math.round(pt.x * 2) / 2,
                y: 0,
                z: Math.round(pt.z * 2) / 2,
                w: 8, d: 8, h: 20,
                rotY: 0,
                color: 0x2c2c2c,
                collision: true
            });
            return;
        }

        if (tool === 'target') {
            const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
            if (!pt) return;
            const n = (window.MapDocument.doc.groundTargets || []).length + 1;
            window.MapDocument.addGroundTarget({
                name: `目標 ${n}`,
                kind: 'radar',
                x: Math.round(pt.x * 2) / 2,
                y: 0,
                z: Math.round(pt.z * 2) / 2,
                radius: 7,
                hp: 100
            });
            return;
        }

        if (tool === 'select' || tool === 'move') {
            const hit = window.MapEditorScene.pickItem(e.clientX, e.clientY);
            if (hit) {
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
        if (!dragging || !dragId) return;
        const pt = window.MapEditorScene.pickGroundPoint(e.clientX, e.clientY);
        if (!pt) return;
        const patch = {
            x: Math.round((pt.x + dragOffset.x) * 2) / 2,
            z: Math.round((pt.z + dragOffset.z) * 2) / 2
        };
        if (dragKind === 'target') {
            window.MapDocument.updateGroundTargetLive(dragId, patch);
        } else {
            window.MapDocument.updateObjectLive(dragId, patch);
        }
    }

    function onPointerUp() {
        if (dragging) {
            dragging = false;
            dragId = null;
            window.MapEditorScene.setOrbitEnabled(true);
        }
    }

    function bind() {
        document.querySelectorAll('.tool-btn').forEach((btn) => {
            btn.addEventListener('click', () => setTool(btn.dataset.tool));
        });

        const canvas = document.getElementById('viewport');
        canvas.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);

        document.getElementById('btn-delete').addEventListener('click', () => {
            if (window.MapDocument.selectedId) {
                window.MapDocument.removeObject(window.MapDocument.selectedId);
            } else if (window.MapDocument.selectedTargetId) {
                window.MapDocument.removeGroundTarget(window.MapDocument.selectedTargetId);
            }
        });
        document.getElementById('btn-duplicate').addEventListener('click', () => {
            window.MapDocument.duplicateSelected();
        });

        const picker = document.getElementById('asset-picker');
        const filterInput = document.getElementById('asset-filter');
        const assetSelect = document.getElementById('asset-select');

        if (filterInput && assetSelect) {
            filterInput.addEventListener('input', () => {
                window.MapEditorAssets.populateSelect(assetSelect, filterInput.value);
            });
        }

        document.getElementById('btn-add-glb').addEventListener('click', () => {
            picker.hidden = !picker.hidden;
            if (!picker.hidden && filterInput) filterInput.focus();
        });
        document.getElementById('btn-cancel-glb').addEventListener('click', () => {
            picker.hidden = true;
        });
        document.getElementById('btn-place-glb').addEventListener('click', () => {
            const custom = document.getElementById('asset-custom').value.trim();
            const selected = assetSelect.value;
            let src = custom || selected;
            if (!src) return;
            src = window.MapEditorAssets.normalizeGamePath(src);
            if (custom) document.getElementById('asset-custom').value = src;
            const ctrl = window.MapEditorScene.controls;
            const g = window.MapDocument.doc.ground;
            const px = ctrl && ctrl.target ? Math.round(ctrl.target.x * 2) / 2 : g.centerX;
            const pz = ctrl && ctrl.target ? Math.round(ctrl.target.z * 2) / 2 : g.centerZ;
            window.MapDocument.addObject({
                kind: 'glb',
                src,
                x: px,
                y: 0,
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
            setStatus(`已放置 GLB：${src.split('/').pop()}（已自動切到移動工具，左鍵拖曳即可定位，Q/E 旋轉 90°）`);
        });

        const guidesBtn = document.getElementById('btn-toggle-guides');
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

        window.addEventListener('keydown', (e) => {
            if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (window.MapDocument.selectedId) {
                    e.preventDefault();
                    window.MapDocument.removeObject(window.MapDocument.selectedId);
                } else if (window.MapDocument.selectedTargetId) {
                    e.preventDefault();
                    window.MapDocument.removeGroundTarget(window.MapDocument.selectedTargetId);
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
