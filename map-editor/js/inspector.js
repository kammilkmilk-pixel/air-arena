// ============================================================================
// inspector.js - property panel binding (map, envelope, objects, groundTargets)
// ============================================================================

window.MapEditorInspector = (function () {
    let suppress = false;

    function hexToInput(n) {
        const c = (Number(n) >>> 0) & 0xffffff;
        return '#' + c.toString(16).padStart(6, '0');
    }

    function inputToHex(str) {
        return parseInt(String(str).replace('#', ''), 16);
    }

    function el(id) {
        return document.getElementById(id);
    }

    function refreshList() {
        const list = el('object-list');
        if (list) {
            const doc = window.MapDocument.doc;
            const sel = window.MapDocument.selectedId;
            list.innerHTML = '';
            doc.objects.forEach((o) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                const shortSrc = o.kind === 'glb' && o.src ? o.src.split('/').pop().replace(/\.glb$/i, '') : o.id;
                btn.textContent = o.kind === 'glb' ? `GLB · ${shortSrc}` : `BOX · ${o.id}`;
                btn.title = o.kind === 'glb' ? `${o.id} (${o.src})` : o.id;
                if (o.id === sel) btn.classList.add('is-selected');
                btn.addEventListener('click', () => window.MapDocument.select(o.id));
                list.appendChild(btn);
            });
        }

        const gtList = el('target-list');
        if (gtList) {
            const targets = window.MapDocument.doc.groundTargets || [];
            const selGt = window.MapDocument.selectedTargetId;
            gtList.innerHTML = '';
            targets.forEach((gt) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.innerHTML = `<span class="gt-badge">◎</span> ${gt.name} [${gt.kind}]`;
                if (gt.id === selGt) btn.classList.add('is-selected');
                btn.addEventListener('click', () => window.MapDocument.selectTarget(gt.id));
                gtList.appendChild(btn);
            });
        }

        const roadList = el('road-list');
        if (roadList) {
            const roads = window.MapDocument.doc.roads || [];
            const selRoad = window.MapDocument.selectedRoadId;
            roadList.innerHTML = '';
            roads.forEach((r) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.textContent = `${r.bridge ? '🌉' : '🛣'} ${r.name} (${(r.points || []).length}點 · ${r.width}m)`;
                if (r.id === selRoad) btn.classList.add('is-selected');
                btn.addEventListener('click', () => {
                    window.MapDocument.selectRoad(r.id);
                    if (window.MapEditorTools) window.MapEditorTools.setTool('road');
                });
                roadList.appendChild(btn);
            });
        }

        const treeCountEl = el('tree-total-count');
        if (treeCountEl) {
            treeCountEl.textContent = String((window.MapDocument.doc.trees || []).length);
        }
    }

    function refresh() {
        suppress = true;
        const doc = window.MapDocument.doc;
        el('map-name').value = doc.name || '';
        el('ground-width').value = doc.ground.width;
        el('ground-depth').value = doc.ground.depth;
        el('ground-cx').value = doc.ground.centerX;
        el('ground-cz').value = doc.ground.centerZ;
        el('ground-color').value = hexToInput(doc.ground.color);

        const E = doc.envelope || window.MapDocument.defaultEnvelope(doc.ground);
        const A = E.altitude || {};
        if (el('env-diameter')) el('env-diameter').value = E.diameter;
        if (el('env-soft-margin')) el('env-soft-margin').value = E.softMargin;
        if (el('env-warn-margin')) el('env-warn-margin').value = E.warnMargin;
        if (el('env-band-min')) el('env-band-min').value = A.bandMin;
        if (el('env-band-max')) el('env-band-max').value = A.bandMax;
        if (el('env-band-hard-max')) el('env-band-hard-max').value = A.bandHardMax;

        const T = doc.terrain || {};
        if (el('sculpt-water-on')) el('sculpt-water-on').checked = T.waterEnabled !== false;
        if (el('sculpt-water-level')) el('sculpt-water-level').value = T.waterLevel != null ? T.waterLevel : -1.5;

        const selRoad = window.MapDocument.getRoad(window.MapDocument.selectedRoadId);
        if (selRoad) {
            if (el('road-width')) el('road-width').value = selRoad.width;
            if (el('road-bridge')) el('road-bridge').checked = !!selRoad.bridge;
            if (el('road-clearance')) el('road-clearance').value = selRoad.deckClearance != null ? selRoad.deckClearance : 8;
        }

        const L = doc.lighting || {};
        el('light-hemi-sky').value = hexToInput(L.hemiSky);
        el('light-hemi-ground').value = hexToInput(L.hemiGround);
        el('light-hemi-i').value = L.hemiIntensity;
        el('light-ambient').value = hexToInput(L.ambient);
        el('light-ambient-i').value = L.ambientIntensity;
        el('light-sun').value = hexToInput(L.sunColor);
        el('light-sun-i').value = L.sunIntensity;
        el('light-sun-x').value = L.sunDirX;
        el('light-sun-y').value = L.sunDirY;
        el('light-sun-z').value = L.sunDirZ;

        const S = doc.sky || {};
        el('sky-mode').value = S.mode === 'texture' ? 'texture' : 'color';
        el('sky-color').value = hexToInput(S.color);
        el('sky-fog-color').value = hexToInput(S.fogColor);
        el('sky-fog-near').value = S.fogNear;
        el('sky-fog-far').value = S.fogFar;
        el('sky-texture').value = S.texture || '';
        el('sky-radius').value = S.radius;

        refreshList();

        // Ground target inspector
        const gt = window.MapDocument.getGroundTarget(window.MapDocument.selectedTargetId);
        const gtProps = el('target-props');
        if (gtProps) {
            if (!gt) {
                gtProps.hidden = true;
            } else {
                gtProps.hidden = false;
                el('gt-id').value = gt.id;
                el('gt-name').value = gt.name;
                el('gt-kind').value = gt.kind;
                el('gt-x').value = gt.x;
                el('gt-z').value = gt.z;
                el('gt-radius').value = gt.radius;
                el('gt-hp').value = gt.hp;
            }
        }

        // Object inspector
        const obj = window.MapDocument.getObject(window.MapDocument.selectedId);
        const props = el('object-props');
        if (!obj) {
            props.hidden = true;
            suppress = false;
            return;
        }
        props.hidden = false;
        el('obj-id').value = obj.id;
        el('obj-kind').value = obj.kind;
        el('obj-x').value = obj.x;
        el('obj-y').value = obj.y;
        el('obj-z').value = obj.z;
        el('obj-roty').value = ((obj.rotY || 0) * 180 / Math.PI).toFixed(1);
        el('obj-collision').checked = obj.collision !== false;

        const boxDims = el('box-dims');
        const glbDims = el('glb-dims');
        if (obj.kind === 'box') {
            boxDims.hidden = false;
            glbDims.hidden = true;
            el('obj-w').value = obj.w;
            el('obj-d').value = obj.d;
            el('obj-h').value = obj.h;
            el('obj-color').value = hexToInput(obj.color != null ? obj.color : 0x2c2c2c);
            el('obj-color').disabled = false;
        } else {
            boxDims.hidden = true;
            glbDims.hidden = false;
            el('obj-sx').value = obj.scaleX;
            el('obj-sy').value = obj.scaleY;
            el('obj-sz').value = obj.scaleZ;
            el('obj-src').value = obj.src || '';
            if (obj.color == null) {
                el('obj-color').value = '#888888';
            } else {
                el('obj-color').value = hexToInput(obj.color);
            }
        }
        suppress = false;
    }

    function bind() {
        el('map-name').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateMeta({ name: el('map-name').value });
        });

        const groundFields = [
            ['ground-width', 'width'],
            ['ground-depth', 'depth'],
            ['ground-cx', 'centerX'],
            ['ground-cz', 'centerZ']
        ];
        groundFields.forEach(([id, key]) => {
            el(id).addEventListener('change', () => {
                if (suppress) return;
                window.MapDocument.updateGround({ [key]: Number(el(id).value) });
            });
        });
        el('ground-color').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateGround({ color: inputToHex(el('ground-color').value) });
        });

        // Envelope bindings
        const envTopFields = [
            ['env-diameter', 'diameter'],
            ['env-soft-margin', 'softMargin'],
            ['env-warn-margin', 'warnMargin']
        ];
        envTopFields.forEach(([id, key]) => {
            if (!el(id)) return;
            el(id).addEventListener('change', () => {
                if (suppress) return;
                window.MapDocument.updateEnvelope({ [key]: Number(el(id).value) });
            });
        });
        const envAltFields = [
            ['env-band-min', 'bandMin'],
            ['env-band-max', 'bandMax'],
            ['env-band-hard-max', 'bandHardMax']
        ];
        envAltFields.forEach(([id, key]) => {
            if (!el(id)) return;
            el(id).addEventListener('change', () => {
                if (suppress) return;
                window.MapDocument.updateEnvelope({ altitude: { [key]: Number(el(id).value) } });
            });
        });

        el('light-hemi-sky').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ hemiSky: inputToHex(el('light-hemi-sky').value) });
        });
        el('light-hemi-ground').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ hemiGround: inputToHex(el('light-hemi-ground').value) });
        });
        el('light-hemi-i').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ hemiIntensity: Number(el('light-hemi-i').value) });
        });
        el('light-ambient').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ ambient: inputToHex(el('light-ambient').value) });
        });
        el('light-ambient-i').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ ambientIntensity: Number(el('light-ambient-i').value) });
        });
        el('light-sun').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ sunColor: inputToHex(el('light-sun').value) });
        });
        el('light-sun-i').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateLighting({ sunIntensity: Number(el('light-sun-i').value) });
        });
        ['light-sun-x', 'light-sun-y', 'light-sun-z'].forEach((id) => {
            el(id).addEventListener('change', () => {
                if (suppress) return;
                window.MapDocument.updateLighting({
                    sunDirX: Number(el('light-sun-x').value),
                    sunDirY: Number(el('light-sun-y').value),
                    sunDirZ: Number(el('light-sun-z').value)
                });
            });
        });

        el('sky-mode').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ mode: el('sky-mode').value });
        });
        el('sky-color').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ color: inputToHex(el('sky-color').value) });
        });
        el('sky-fog-color').addEventListener('input', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ fogColor: inputToHex(el('sky-fog-color').value) });
        });
        el('sky-fog-near').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ fogNear: Number(el('sky-fog-near').value) });
        });
        el('sky-fog-far').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ fogFar: Number(el('sky-fog-far').value) });
        });
        el('sky-texture').addEventListener('change', () => {
            if (suppress) return;
            const texture = el('sky-texture').value.trim();
            window.MapDocument.updateSky({
                texture,
                mode: texture ? 'texture' : el('sky-mode').value
            });
            if (texture) el('sky-mode').value = 'texture';
        });
        el('sky-radius').addEventListener('change', () => {
            if (suppress) return;
            window.MapDocument.updateSky({ radius: Number(el('sky-radius').value) });
        });
        el('btn-sky-browse').addEventListener('click', () => {
            window.MapEditorTools.setStatus('請把天幕圖放到 assets/sky/，路徑例：assets/sky/panoramic.jpg');
        });

        // Ground target bindings
        function patchTarget(builder) {
            if (suppress) return;
            const id = window.MapDocument.selectedTargetId;
            if (!id) return;
            window.MapDocument.updateGroundTarget(id, builder(window.MapDocument.getGroundTarget(id)));
        }
        ['gt-name', 'gt-kind', 'gt-x', 'gt-z', 'gt-radius', 'gt-hp'].forEach((id) => {
            if (!el(id)) return;
            el(id).addEventListener('change', () => {
                patchTarget(() => ({
                    name: el('gt-name').value.trim() || '目標',
                    kind: el('gt-kind').value,
                    x: Number(el('gt-x').value),
                    z: Number(el('gt-z').value),
                    radius: Number(el('gt-radius').value),
                    hp: Number(el('gt-hp').value)
                }));
            });
        });
        if (el('btn-delete-gt')) {
            el('btn-delete-gt').addEventListener('click', () => {
                if (window.MapDocument.selectedTargetId) {
                    window.MapDocument.removeGroundTarget(window.MapDocument.selectedTargetId);
                }
            });
        }

        function patchSelected(builder) {
            if (suppress) return;
            const id = window.MapDocument.selectedId;
            if (!id) return;
            window.MapDocument.updateObject(id, builder(window.MapDocument.getObject(id)));
        }

        ['obj-x', 'obj-y', 'obj-z'].forEach((id) => {
            el(id).addEventListener('change', () => {
                patchSelected(() => ({
                    x: Number(el('obj-x').value),
                    y: Number(el('obj-y').value),
                    z: Number(el('obj-z').value)
                }));
            });
        });
        el('obj-roty').addEventListener('change', () => {
            patchSelected(() => ({
                rotY: Number(el('obj-roty').value) * Math.PI / 180
            }));
        });
        if (el('btn-rot-ccw')) {
            el('btn-rot-ccw').addEventListener('click', () => {
                patchSelected((o) => ({ rotY: (o.rotY || 0) - Math.PI / 2 }));
            });
        }
        if (el('btn-rot-cw')) {
            el('btn-rot-cw').addEventListener('click', () => {
                patchSelected((o) => ({ rotY: (o.rotY || 0) + Math.PI / 2 }));
            });
        }
        if (el('btn-snap-ground')) {
            el('btn-snap-ground').addEventListener('click', () => {
                patchSelected((o) => ({ y: Number(window.MapDocument.sampleTerrainY(o.x, o.z).toFixed(2)) }));
            });
        }
        ['obj-w', 'obj-d', 'obj-h'].forEach((id) => {
            el(id).addEventListener('change', () => {
                patchSelected(() => ({
                    w: Number(el('obj-w').value),
                    d: Number(el('obj-d').value),
                    h: Number(el('obj-h').value)
                }));
            });
        });
        ['obj-sx', 'obj-sy', 'obj-sz'].forEach((id) => {
            el(id).addEventListener('change', () => {
                patchSelected(() => ({
                    scaleX: Number(el('obj-sx').value),
                    scaleY: Number(el('obj-sy').value),
                    scaleZ: Number(el('obj-sz').value)
                }));
            });
        });
        el('obj-src').addEventListener('change', () => {
            const src = window.MapEditorAssets.normalizeGamePath(el('obj-src').value.trim());
            el('obj-src').value = src;
            patchSelected(() => ({ src }));
        });
        el('obj-color').addEventListener('input', () => {
            patchSelected(() => ({ color: inputToHex(el('obj-color').value) }));
        });
        el('btn-clear-color').addEventListener('click', () => {
            patchSelected((obj) => (obj.kind === 'glb' ? { color: null } : { color: 0x2c2c2c }));
        });
        el('obj-collision').addEventListener('change', () => {
            patchSelected(() => ({ collision: el('obj-collision').checked }));
        });
    }

    return { bind, refresh };
})();
