// ============================================================================
// document.js - MapDocument CRUD + envelope + groundTargets + terrain + trees + roads
// ============================================================================

window.MapDocument = (function () {
    const DRAFT_KEY = 'airArenaMapEditorDraft';
    let uid = 0;

    function MF() {
        return window.AirArenaMapFeatures || null;
    }

    function nextId(prefix) {
        uid += 1;
        return `${prefix}_${Date.now().toString(36)}_${uid}`;
    }

    function defaultEnvelope(ground) {
        const g = ground || {};
        const diameter = Math.max(200, Math.round(Math.max(Number(g.width) || 900, Number(g.depth) || 900)));
        return {
            diameter,
            softMargin: Math.round(diameter * 0.36),
            warnMargin: Math.round(diameter * 0.32),
            centerX: Number(g.centerX != null ? g.centerX : 10),
            centerZ: Number(g.centerZ != null ? g.centerZ : 20),
            altitude: {
                bandMin: 35,
                bandMax: 92,
                bandHardMax: 108,
                mandatoryClimbAlt: 36
            },
            score: {
                radialWeight: 1,
                altitudeWeight: 1,
                highAltFox1Scale: 0.35
            }
        };
    }

    function emptyDoc() {
        const ground = {
            width: 900,
            depth: 900,
            color: 0x4a5440,
            centerX: 10,
            centerZ: 20
        };
        return {
            version: 1,
            name: 'untitled',
            ground,
            envelope: defaultEnvelope(ground),
            terrain: MF() ? MF().defaultTerrain() : { enabled: false, segX: 64, segZ: 64, heights: [], waterEnabled: true, waterLevel: -1.5, waterColor: 0x1a4d6e },
            lighting: {
                hemiSky: 0xc4d8ef,
                hemiGround: 0x5a564c,
                hemiIntensity: 0.98,
                ambient: 0xb0bdc8,
                ambientIntensity: 0.28,
                sunColor: 0xffefd6,
                sunIntensity: 0.58,
                sunDirX: -0.55,
                sunDirY: 0.82,
                sunDirZ: -0.35
            },
            sky: {
                mode: 'color',
                color: 0x8eb4d4,
                fogColor: 0x8eb4d4,
                fogNear: 85,
                fogFar: 540,
                texture: '',
                radius: 800
            },
            objects: [],
            groundTargets: [],
            trees: [],
            roads: []
        };
    }

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function normalizeObject(raw) {
        const kind = raw.kind === 'glb' ? 'glb' : 'box';
        const o = {
            id: raw.id || nextId(kind === 'glb' ? 'p' : 'b'),
            kind,
            x: Number(raw.x) || 0,
            y: Number(raw.y) || 0,
            z: Number(raw.z) || 0,
            rotY: Number(raw.rotY) || 0,
            color: raw.color == null ? (kind === 'box' ? 0x2c2c2c : null) : Number(raw.color),
            collision: raw.collision !== false
        };
        if (kind === 'box') {
            o.w = Math.max(0.1, Number(raw.w) || 4);
            o.d = Math.max(0.1, Number(raw.d) || 4);
            o.h = Math.max(0.1, Number(raw.h) || 10);
            if (raw && typeof raw.shape === 'string' && raw.shape && raw.shape !== 'box') {
                o.shape = raw.shape;
            }
        } else {
            let src = String(raw.src || 'assets/models/city.glb');
            if (window.MapEditorAssets && window.MapEditorAssets.normalizeGamePath) {
                src = window.MapEditorAssets.normalizeGamePath(src);
            } else {
                src = src.replace(/\\/g, '/');
                const idx = src.toLowerCase().lastIndexOf('/assets/');
                if (idx >= 0) src = src.slice(idx + 1);
            }
            o.src = src;
            o.scaleX = Math.max(0.001, Number(raw.scaleX != null ? raw.scaleX : 1));
            o.scaleY = Math.max(0.001, Number(raw.scaleY != null ? raw.scaleY : 1));
            o.scaleZ = Math.max(0.001, Number(raw.scaleZ != null ? raw.scaleZ : 1));
        }
        return o;
    }

    function normalizeEnvelope(raw, ground) {
        const d = defaultEnvelope(ground);
        const E = raw || {};
        const A = E.altitude || {};
        const S = E.score || {};
        return {
            diameter: Math.max(100, Number(E.diameter != null ? E.diameter : d.diameter)),
            softMargin: Math.max(0, Number(E.softMargin != null ? E.softMargin : d.softMargin)),
            warnMargin: Math.max(0, Number(E.warnMargin != null ? E.warnMargin : d.warnMargin)),
            centerX: Number(E.centerX != null ? E.centerX : d.centerX),
            centerZ: Number(E.centerZ != null ? E.centerZ : d.centerZ),
            altitude: {
                bandMin: Number(A.bandMin != null ? A.bandMin : d.altitude.bandMin),
                bandMax: Number(A.bandMax != null ? A.bandMax : d.altitude.bandMax),
                bandHardMax: Number(A.bandHardMax != null ? A.bandHardMax : d.altitude.bandHardMax),
                mandatoryClimbAlt: Number(A.mandatoryClimbAlt != null ? A.mandatoryClimbAlt : d.altitude.mandatoryClimbAlt)
            },
            score: {
                radialWeight: Number(S.radialWeight != null ? S.radialWeight : d.score.radialWeight),
                altitudeWeight: Number(S.altitudeWeight != null ? S.altitudeWeight : d.score.altitudeWeight),
                highAltFox1Scale: Number(S.highAltFox1Scale != null ? S.highAltFox1Scale : d.score.highAltFox1Scale)
            }
        };
    }

    function normalizeGroundTarget(raw, idx) {
        const t = raw || {};
        const allowedKinds = ['radar', 'depot', 'aaa', 'default'];
        const kind = allowedKinds.includes(t.kind) ? t.kind : 'default';
        return {
            id: String(t.id || nextId('gt')),
            name: String(t.name || `目標 ${(idx != null ? idx + 1 : 1)}`),
            x: Number(t.x) || 0,
            y: Number(t.y) || 0,
            z: Number(t.z) || 0,
            radius: Math.max(2, Number(t.radius) || 7),
            hp: Math.max(1, Number(t.hp) || 100),
            kind
        };
    }

    function normalizeDoc(raw) {
        const base = emptyDoc();
        if (!raw || typeof raw !== 'object') return base;
        const g = raw.ground || {};
        const ground = {
            width: Number(g.width) || 900,
            depth: Number(g.depth) || 900,
            color: Number(g.color != null ? g.color : 0x4a5440),
            centerX: Number(g.centerX != null ? g.centerX : 10),
            centerZ: Number(g.centerZ != null ? g.centerZ : 20)
        };
        const L = raw.lighting || {};
        const S = raw.sky || {};
        const mf = MF();
        return {
            version: 1,
            name: String(raw.name || 'untitled'),
            ground,
            envelope: normalizeEnvelope(raw.envelope || raw.combatAirspace, ground),
            terrain: mf ? mf.normalizeTerrain(raw.terrain) : base.terrain,
            lighting: {
                hemiSky: Number(L.hemiSky != null ? L.hemiSky : base.lighting.hemiSky) >>> 0,
                hemiGround: Number(L.hemiGround != null ? L.hemiGround : base.lighting.hemiGround) >>> 0,
                hemiIntensity: Number(L.hemiIntensity != null ? L.hemiIntensity : base.lighting.hemiIntensity),
                ambient: Number(L.ambient != null ? L.ambient : base.lighting.ambient) >>> 0,
                ambientIntensity: Number(L.ambientIntensity != null ? L.ambientIntensity : base.lighting.ambientIntensity),
                sunColor: Number(L.sunColor != null ? L.sunColor : base.lighting.sunColor) >>> 0,
                sunIntensity: Number(L.sunIntensity != null ? L.sunIntensity : base.lighting.sunIntensity),
                sunDirX: Number(L.sunDirX != null ? L.sunDirX : base.lighting.sunDirX),
                sunDirY: Number(L.sunDirY != null ? L.sunDirY : base.lighting.sunDirY),
                sunDirZ: Number(L.sunDirZ != null ? L.sunDirZ : base.lighting.sunDirZ)
            },
            sky: {
                mode: S.mode === 'texture' ? 'texture' : 'color',
                color: Number(S.color != null ? S.color : base.sky.color) >>> 0,
                fogColor: Number(S.fogColor != null ? S.fogColor : base.sky.fogColor) >>> 0,
                fogNear: Number(S.fogNear != null ? S.fogNear : base.sky.fogNear),
                fogFar: Number(S.fogFar != null ? S.fogFar : base.sky.fogFar),
                texture: String(S.texture || ''),
                radius: Math.max(100, Number(S.radius != null ? S.radius : base.sky.radius))
            },
            objects: Array.isArray(raw.objects) ? raw.objects.map(normalizeObject) : [],
            groundTargets: Array.isArray(raw.groundTargets) ? raw.groundTargets.map(normalizeGroundTarget) : [],
            trees: (Array.isArray(raw.trees) && mf) ? raw.trees.map(mf.normalizeTree) : [],
            roads: (Array.isArray(raw.roads) && mf) ? raw.roads.map(mf.normalizeRoad) : []
        };
    }

    function fromLegacyBuildings(buildings) {
        const doc = emptyDoc();
        doc.name = 'from-config-buildings';
        doc.objects = (buildings || []).map((b) => normalizeObject({
            kind: 'box',
            x: b.x, z: b.z, y: 0,
            w: b.w, d: b.d, h: b.h,
            color: b.color,
            rotY: b.rotY || 0,
            collision: true
        }));
        return doc;
    }

    const api = {
        doc: emptyDoc(),
        selectedId: null,
        selectedTargetId: null,
        selectedRoadId: null,
        _undo: [],
        _listeners: [],

        onChange(fn) {
            this._listeners.push(fn);
        },

        _emit(reason) {
            this._listeners.forEach((fn) => fn(this.doc, reason));
            if (reason !== 'terrain-live' && reason !== 'live' && reason !== 'live-target' && reason !== 'live-road') {
                this.saveDraft();
            }
        },

        pushUndo() {
            this._undo.push(clone(this.doc));
            if (this._undo.length > 30) this._undo.shift();
        },

        undo() {
            if (!this._undo.length) return false;
            this.doc = this._undo.pop();
            if (this.selectedId && !this.getObject(this.selectedId)) this.selectedId = null;
            if (this.selectedTargetId && !this.getGroundTarget(this.selectedTargetId)) this.selectedTargetId = null;
            if (this.selectedRoadId && !this.getRoad(this.selectedRoadId)) this.selectedRoadId = null;
            this._emit('undo');
            return true;
        },

        setDoc(raw, reason) {
            this.pushUndo();
            this.doc = normalizeDoc(raw);
            if (this.selectedId && !this.getObject(this.selectedId)) this.selectedId = null;
            if (this.selectedTargetId && !this.getGroundTarget(this.selectedTargetId)) this.selectedTargetId = null;
            if (this.selectedRoadId && !this.getRoad(this.selectedRoadId)) this.selectedRoadId = null;
            this._emit(reason || 'set');
        },

        loadQuiet(raw) {
            this.doc = normalizeDoc(raw);
            this.selectedId = null;
            this.selectedTargetId = null;
            this.selectedRoadId = null;
            this._undo = [];
            this._emit('load');
        },

        getObject(id) {
            return this.doc.objects.find((o) => o.id === id) || null;
        },

        getGroundTarget(id) {
            return (this.doc.groundTargets || []).find((t) => t.id === id) || null;
        },

        getRoad(id) {
            return (this.doc.roads || []).find((r) => r.id === id) || null;
        },

        sampleTerrainY(x, z) {
            const mf = MF();
            return mf ? mf.sampleTerrainHeight(this.doc.terrain, this.doc.ground, x, z) : 0;
        },

        select(id) {
            this.selectedId = id;
            if (id) { this.selectedTargetId = null; this.selectedRoadId = null; }
            this._emit('select');
        },

        selectTarget(id) {
            this.selectedTargetId = id;
            if (id) { this.selectedId = null; this.selectedRoadId = null; }
            this._emit('select');
        },

        selectRoad(id) {
            this.selectedRoadId = id;
            if (id) { this.selectedId = null; this.selectedTargetId = null; }
            this._emit('select');
        },

        addObject(partial, select) {
            this.pushUndo();
            const obj = normalizeObject(partial);
            this.doc.objects.push(obj);
            if (select !== false) {
                this.selectedId = obj.id;
                this.selectedTargetId = null;
                this.selectedRoadId = null;
            }
            this._emit('add');
            return obj;
        },

        updateObject(id, patch) {
            const obj = this.getObject(id);
            if (!obj) return;
            this.pushUndo();
            Object.assign(obj, patch);
            const idx = this.doc.objects.findIndex((o) => o.id === id);
            this.doc.objects[idx] = normalizeObject(obj);
            this._emit('update');
        },

        updateObjectLive(id, patch) {
            const obj = this.getObject(id);
            if (!obj) return;
            Object.assign(obj, patch);
            this._emit('live');
        },

        removeObject(id) {
            const idx = this.doc.objects.findIndex((o) => o.id === id);
            if (idx < 0) return;
            this.pushUndo();
            this.doc.objects.splice(idx, 1);
            if (this.selectedId === id) this.selectedId = null;
            this._emit('remove');
        },

        addGroundTarget(partial, select) {
            this.pushUndo();
            if (!Array.isArray(this.doc.groundTargets)) this.doc.groundTargets = [];
            const gt = normalizeGroundTarget(partial, this.doc.groundTargets.length);
            this.doc.groundTargets.push(gt);
            if (select !== false) {
                this.selectedTargetId = gt.id;
                this.selectedId = null;
                this.selectedRoadId = null;
            }
            this._emit('target');
            return gt;
        },

        updateGroundTarget(id, patch) {
            const gt = this.getGroundTarget(id);
            if (!gt) return;
            this.pushUndo();
            Object.assign(gt, patch);
            const idx = this.doc.groundTargets.findIndex((t) => t.id === id);
            this.doc.groundTargets[idx] = normalizeGroundTarget(gt, idx);
            this._emit('target');
        },

        updateGroundTargetLive(id, patch) {
            const gt = this.getGroundTarget(id);
            if (!gt) return;
            Object.assign(gt, patch);
            this._emit('live-target');
        },

        removeGroundTarget(id) {
            const list = this.doc.groundTargets || [];
            const idx = list.findIndex((t) => t.id === id);
            if (idx < 0) return;
            this.pushUndo();
            list.splice(idx, 1);
            if (this.selectedTargetId === id) this.selectedTargetId = null;
            this._emit('target');
        },

        // ---- TERRAIN SCULPTING ----
        enableTerrain(on) {
            const mf = MF();
            if (!mf) return;
            this.pushUndo();
            if (!this.doc.terrain) this.doc.terrain = mf.defaultTerrain();
            if (on) {
                mf.ensureTerrainHeights(this.doc.terrain);
            } else {
                this.doc.terrain.enabled = false;
            }
            this._emit('terrain');
        },

        resetTerrain() {
            const mf = MF();
            if (!mf) return;
            this.pushUndo();
            const prev = this.doc.terrain || mf.defaultTerrain();
            this.doc.terrain = mf.normalizeTerrain({
                enabled: true,
                segX: prev.segX || 64,
                segZ: prev.segZ || 64,
                heights: [],
                waterEnabled: prev.waterEnabled,
                waterLevel: prev.waterLevel,
                waterColor: prev.waterColor
            });
            mf.ensureTerrainHeights(this.doc.terrain);
            this._emit('terrain');
        },

        updateTerrainMeta(patch) {
            const mf = MF();
            if (!mf) return;
            this.pushUndo();
            if (!this.doc.terrain) this.doc.terrain = mf.defaultTerrain();
            Object.assign(this.doc.terrain, patch);
            this._emit('terrain');
        },

        sculptTerrainLive(opts) {
            const mf = MF();
            if (!mf) return 0;
            const wasDisabled = !this.doc.terrain || !this.doc.terrain.enabled;
            if (wasDisabled) {
                if (!this.doc.terrain) this.doc.terrain = mf.defaultTerrain();
                mf.ensureTerrainHeights(this.doc.terrain);
            }
            const touched = mf.applySculptBrush(this.doc.terrain, this.doc.ground, opts);
            if (wasDisabled) {
                this._emit('terrain');
            } else if (touched > 0) {
                this._emit('terrain-live');
            }
            return touched;
        },

        commitTerrainStroke() {
            this._emit('terrain-done');
        },

        snapAllToTerrain() {
            this.pushUndo();
            (this.doc.objects || []).forEach((o) => {
                o.y = Number(this.sampleTerrainY(o.x, o.z).toFixed(2));
            });
            (this.doc.groundTargets || []).forEach((gt) => {
                gt.y = Number(this.sampleTerrainY(gt.x, gt.z).toFixed(2));
            });
            this._emit('update');
        },

        // ---- PROCEDURAL RANDOM TREES ----
        scatterTrees(opts) {
            const mf = MF();
            if (!mf) return 0;
            this.pushUndo();
            if (!Array.isArray(this.doc.trees)) this.doc.trees = [];
            const added = mf.scatterTreesInArea(this.doc.trees, Object.assign({
                terrain: this.doc.terrain,
                ground: this.doc.ground,
                avoidObjects: this.doc.objects,
                avoidRoads: this.doc.roads
            }, opts));
            if (added.length) {
                this.doc.trees.push(...added);
                this._emit('trees');
            }
            return added.length;
        },

        eraseTreesInRadius(x, z, radius) {
            if (!Array.isArray(this.doc.trees) || !this.doc.trees.length) return 0;
            const before = this.doc.trees.length;
            const next = this.doc.trees.filter((t) => Math.hypot(t.x - x, t.z - z) > radius);
            if (next.length === before) return 0;
            this.pushUndo();
            this.doc.trees = next;
            this._emit('trees');
            return before - next.length;
        },

        clearAllTrees() {
            if (!Array.isArray(this.doc.trees) || !this.doc.trees.length) return;
            this.pushUndo();
            this.doc.trees = [];
            this._emit('trees');
        },

        // ---- BEZIER SPLINE ROADS ----
        addRoad(firstPt, opts) {
            const mf = MF();
            this.pushUndo();
            if (!Array.isArray(this.doc.roads)) this.doc.roads = [];
            const idx = this.doc.roads.length;
            const raw = Object.assign({
                id: nextId('road'),
                name: `道路 ${idx + 1}`,
                width: 14,
                color: 0x2c3138,
                stripeColor: 0xe6c85c,
                bridge: false,
                deckClearance: 8,
                points: firstPt ? [{ x: firstPt.x, z: firstPt.z, hx: 0, hz: 0 }] : []
            }, opts || {});
            const road = mf ? mf.normalizeRoad(raw, idx) : raw;
            this.doc.roads.push(road);
            this.selectedRoadId = road.id;
            this.selectedId = null;
            this.selectedTargetId = null;
            this._emit('roads');
            return road;
        },

        appendRoadPoint(roadId, x, z) {
            const mf = MF();
            const road = this.getRoad(roadId);
            if (!road) return null;
            this.pushUndo();
            road.points.push({
                x: Number(x.toFixed(2)),
                z: Number(z.toFixed(2)),
                hx: 0,
                hz: 0
            });
            if (mf) mf.autoSmoothRoadHandles(road.points, 0.30);
            this._emit('roads');
            return road;
        },

        popRoadPoint(roadId) {
            const mf = MF();
            const road = this.getRoad(roadId);
            if (!road || !road.points.length) return;
            this.pushUndo();
            road.points.pop();
            if (mf && road.points.length >= 2) mf.autoSmoothRoadHandles(road.points, 0.30);
            this._emit('roads');
        },

        smoothRoad(roadId) {
            const mf = MF();
            const road = this.getRoad(roadId);
            if (!road || !mf) return;
            this.pushUndo();
            mf.autoSmoothRoadHandles(road.points, 0.30);
            this._emit('roads');
        },

        updateRoad(roadId, patch) {
            const mf = MF();
            const road = this.getRoad(roadId);
            if (!road) return;
            this.pushUndo();
            Object.assign(road, patch);
            const idx = this.doc.roads.findIndex((r) => r.id === roadId);
            if (mf) this.doc.roads[idx] = mf.normalizeRoad(road, idx);
            this._emit('roads');
        },

        updateRoadPointLive(roadId, ptIndex, patch) {
            const road = this.getRoad(roadId);
            if (!road || !road.points[ptIndex]) return;
            Object.assign(road.points[ptIndex], patch);
            this._emit('live-road');
        },

        commitRoadDrag() {
            this._emit('roads');
        },

        removeRoad(roadId) {
            const list = this.doc.roads || [];
            const idx = list.findIndex((r) => r.id === roadId);
            if (idx < 0) return;
            this.pushUndo();
            list.splice(idx, 1);
            if (this.selectedRoadId === roadId) this.selectedRoadId = null;
            this._emit('roads');
        },

        duplicateSelected() {
            const src = this.getObject(this.selectedId);
            if (src) {
                const copy = clone(src);
                delete copy.id;
                copy.x += 6;
                copy.z += 6;
                copy.y = Number(this.sampleTerrainY(copy.x, copy.z).toFixed(2));
                return this.addObject(copy);
            }
            const gt = this.getGroundTarget(this.selectedTargetId);
            if (gt) {
                const copy = clone(gt);
                delete copy.id;
                copy.x += 8;
                copy.z += 8;
                copy.y = Number(this.sampleTerrainY(copy.x, copy.z).toFixed(2));
                return this.addGroundTarget(copy);
            }
            return null;
        },

        updateGround(patch) {
            this.pushUndo();
            Object.assign(this.doc.ground, patch);
            this._emit('ground');
        },

        updateEnvelope(patch) {
            this.pushUndo();
            const cur = this.doc.envelope || defaultEnvelope(this.doc.ground);
            const merged = Object.assign({}, cur, patch);
            if (patch && patch.altitude) {
                merged.altitude = Object.assign({}, cur.altitude || {}, patch.altitude);
            }
            this.doc.envelope = normalizeEnvelope(merged, this.doc.ground);
            this._emit('envelope');
        },

        updateLighting(patch) {
            this.pushUndo();
            Object.assign(this.doc.lighting, patch);
            this._emit('env');
        },

        updateSky(patch) {
            this.pushUndo();
            Object.assign(this.doc.sky, patch);
            this._emit('env');
        },

        updateMeta(patch) {
            if (patch.name != null) this.doc.name = String(patch.name);
            this._emit('meta');
        },

        toJSON() {
            return clone(this.doc);
        },

        saveDraft() {
            try {
                localStorage.setItem(DRAFT_KEY, JSON.stringify(this.doc));
            } catch (e) { /* ignore quota */ }
        },

        loadDraft() {
            try {
                const raw = localStorage.getItem(DRAFT_KEY);
                if (!raw) return false;
                this.loadQuiet(JSON.parse(raw));
                return true;
            } catch (e) {
                return false;
            }
        },

        emptyDoc,
        defaultEnvelope,
        fromLegacyBuildings,
        normalizeDoc,
        nextId
    };

    return api;
})();
