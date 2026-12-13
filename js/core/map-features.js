// ============================================================================
// map-features.js - Shared terrain heightfield, instanced procedural trees,
// and cubic Bezier spline roads/bridges for BOTH Air Arena runtime & Map Editor
// ============================================================================
(function initMapFeatures(root, factory) {
    const api = factory(root);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaMapFeatures = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
    const DEFAULT_SEG = 64;

    function clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function defaultTerrain() {
        return {
            enabled: false,
            segX: DEFAULT_SEG,
            segZ: DEFAULT_SEG,
            heights: [],
            waterEnabled: true,
            waterLevel: -1.5,
            waterColor: 0x1a4d6e
        };
    }

    function normalizeTerrain(raw) {
        const d = defaultTerrain();
        if (!raw || typeof raw !== 'object') return d;
        const segX = clamp(Math.round(Number(raw.segX) || DEFAULT_SEG), 8, 128);
        const segZ = clamp(Math.round(Number(raw.segZ) || DEFAULT_SEG), 8, 128);
        const expected = (segX + 1) * (segZ + 1);
        let heights = [];
        if (Array.isArray(raw.heights) && raw.heights.length === expected) {
            heights = raw.heights.map((v) => {
                const n = Number(v);
                return Number.isFinite(n) ? Number(clamp(n, -40, 120).toFixed(2)) : 0;
            });
        } else if (raw.enabled) {
            heights = new Array(expected).fill(0);
        }
        const pal = (raw.palette && typeof raw.palette === 'object') ? {
            mud: raw.palette.mud != null ? (Number(raw.palette.mud) >>> 0) : null,
            shore: raw.palette.shore != null ? (Number(raw.palette.shore) >>> 0) : null,
            hill: raw.palette.hill != null ? (Number(raw.palette.hill) >>> 0) : null,
            rock: raw.palette.rock != null ? (Number(raw.palette.rock) >>> 0) : null,
            snow: raw.palette.snow != null ? (Number(raw.palette.snow) >>> 0) : null
        } : null;
        return {
            enabled: !!raw.enabled,
            segX,
            segZ,
            heights,
            waterEnabled: raw.waterEnabled !== false,
            waterLevel: Number.isFinite(Number(raw.waterLevel)) ? Number(raw.waterLevel) : d.waterLevel,
            waterColor: Number(raw.waterColor != null ? raw.waterColor : d.waterColor) >>> 0,
            palette: pal
        };
    }

    function ensureTerrainHeights(terrain) {
        if (!terrain) return defaultTerrain();
        const segX = clamp(Math.round(Number(terrain.segX) || DEFAULT_SEG), 8, 128);
        const segZ = clamp(Math.round(Number(terrain.segZ) || DEFAULT_SEG), 8, 128);
        terrain.segX = segX;
        terrain.segZ = segZ;
        const expected = (segX + 1) * (segZ + 1);
        if (!Array.isArray(terrain.heights) || terrain.heights.length !== expected) {
            terrain.heights = new Array(expected).fill(0);
        }
        terrain.enabled = true;
        return terrain;
    }

    function sampleTerrainHeight(terrain, ground, x, z) {
        if (!terrain || !terrain.enabled || !Array.isArray(terrain.heights) || !terrain.heights.length) {
            return 0;
        }
        const g = ground || {};
        const width = Math.max(10, Number(g.width) || 900);
        const depth = Math.max(10, Number(g.depth) || 900);
        const cx = Number(g.centerX != null ? g.centerX : 0);
        const cz = Number(g.centerZ != null ? g.centerZ : 0);
        const segX = terrain.segX || DEFAULT_SEG;
        const segZ = terrain.segZ || DEFAULT_SEG;
        const cols = segX + 1;

        const u = clamp((x - (cx - width * 0.5)) / width, 0, 1) * segX;
        const v = clamp((z - (cz - depth * 0.5)) / depth, 0, 1) * segZ;
        const x0 = Math.floor(u);
        const z0 = Math.floor(v);
        const x1 = Math.min(segX, x0 + 1);
        const z1 = Math.min(segZ, z0 + 1);
        const fx = u - x0;
        const fz = v - z0;

        const h00 = terrain.heights[z0 * cols + x0] || 0;
        const h10 = terrain.heights[z0 * cols + x1] || 0;
        const h01 = terrain.heights[z1 * cols + x0] || 0;
        const h11 = terrain.heights[z1 * cols + x1] || 0;
        return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
    }

    function applySculptBrush(terrain, ground, opts) {
        ensureTerrainHeights(terrain);
        const g = ground || {};
        const width = Math.max(10, Number(g.width) || 900);
        const depth = Math.max(10, Number(g.depth) || 900);
        const cx = Number(g.centerX != null ? g.centerX : 0);
        const cz = Number(g.centerZ != null ? g.centerZ : 0);
        const segX = terrain.segX;
        const segZ = terrain.segZ;
        const cols = segX + 1;
        const minX = cx - width * 0.5;
        const minZ = cz - depth * 0.5;
        const stepX = width / segX;
        const stepZ = depth / segZ;

        const bx = Number(opts.x) || 0;
        const bz = Number(opts.z) || 0;
        const radius = Math.max(5, Number(opts.radius) || 45);
        const strength = Number(opts.strength != null ? opts.strength : 2.5);
        const mode = opts.mode || 'raise';
        const targetY = Number(opts.targetY != null ? opts.targetY : 0);

        const ixMin = clamp(Math.floor((bx - radius - minX) / stepX), 0, segX);
        const ixMax = clamp(Math.ceil((bx + radius - minX) / stepX), 0, segX);
        const izMin = clamp(Math.floor((bz - radius - minZ) / stepZ), 0, segZ);
        const izMax = clamp(Math.ceil((bz + radius - minZ) / stepZ), 0, segZ);

        const src = mode === 'smooth' ? terrain.heights.slice() : terrain.heights;
        let touched = 0;

        for (let iz = izMin; iz <= izMax; iz++) {
            const wz = minZ + iz * stepZ;
            const dz = wz - bz;
            for (let ix = ixMin; ix <= ixMax; ix++) {
                const wx = minX + ix * stepX;
                const dx = wx - bx;
                const dist = Math.hypot(dx, dz);
                if (dist > radius) continue;
                const falloff = 0.5 * (1 + Math.cos((Math.PI * dist) / radius));
                const idx = iz * cols + ix;
                let h = terrain.heights[idx] || 0;

                if (mode === 'raise') {
                    h += strength * falloff;
                } else if (mode === 'lower') {
                    h -= strength * falloff;
                } else if (mode === 'flatten') {
                    const alpha = clamp(falloff * clamp(Math.abs(strength) * 0.25, 0.15, 0.85), 0, 1);
                    h = lerp(h, targetY, alpha);
                } else if (mode === 'smooth') {
                    let sum = 0;
                    let cnt = 0;
                    for (let oz = -1; oz <= 1; oz++) {
                        const nz = iz + oz;
                        if (nz < 0 || nz > segZ) continue;
                        for (let ox = -1; ox <= 1; ox++) {
                            const nx = ix + ox;
                            if (nx < 0 || nx > segX) continue;
                            sum += src[nz * cols + nx] || 0;
                            cnt++;
                        }
                    }
                    const avg = cnt > 0 ? sum / cnt : h;
                    h = lerp(h, avg, clamp(falloff * 0.55, 0, 0.85));
                }

                terrain.heights[idx] = Number(clamp(h, -30, 110).toFixed(2));
                touched++;
            }
        }
        return touched;
    }

    function elevationVertexColor(THREE, h, baseColorHex, waterLevel, palette) {
        const pal = palette || {};
        const base = new THREE.Color(baseColorHex >>> 0);
        const mud = new THREE.Color((pal.mud != null ? pal.mud : 0x28363a) >>> 0);
        const shore = new THREE.Color((pal.shore != null ? pal.shore : 0x88816c) >>> 0);
        const hill = new THREE.Color((pal.hill != null ? pal.hill : 0x5b644a) >>> 0);
        const rock = new THREE.Color((pal.rock != null ? pal.rock : 0x73767b) >>> 0);
        const snow = new THREE.Color((pal.snow != null ? pal.snow : 0xb2bac2) >>> 0);

        if (h < waterLevel - 0.8) {
            return mud;
        }
        if (h < waterLevel + 0.9) {
            const t = clamp((h - (waterLevel - 0.8)) / 1.7, 0, 1);
            return mud.clone().lerp(shore, t);
        }
        if (h < waterLevel + 2.8) {
            const t = clamp((h - (waterLevel + 0.9)) / 1.9, 0, 1);
            return shore.clone().lerp(base, t);
        }
        if (h < 14) {
            return base;
        }
        if (h < 32) {
            const t = clamp((h - 14) / 18, 0, 1);
            return base.clone().lerp(hill, t);
        }
        if (h < 58) {
            const t = clamp((h - 32) / 26, 0, 1);
            return hill.clone().lerp(rock, t);
        }
        const t = clamp((h - 58) / 28, 0, 1);
        return rock.clone().lerp(snow, t);
    }

    function buildPrismGeometry(THREE, obj) {
        const w = Math.max(0.1, Number(obj && obj.w) || 4);
        const h = Math.max(0.1, Number(obj && obj.h) || 10);
        const d = Math.max(0.1, Number(obj && obj.d) || 4);
        const shape = String((obj && obj.shape) || 'box').toLowerCase();
        if (shape === 'cylinder') {
            const geo = new THREE.CylinderGeometry(0.5, 0.5, h, 14);
            geo.scale(w, 1, d);
            return geo;
        }
        if (shape === 'hex') {
            const geo = new THREE.CylinderGeometry(0.5, 0.5, h, 6);
            geo.scale(w, 1, d);
            return geo;
        }
        if (shape === 'oct') {
            const geo = new THREE.CylinderGeometry(0.5, 0.5, h, 8);
            geo.scale(w, 1, d);
            return geo;
        }
        if (shape === 'tri') {
            const geo = new THREE.CylinderGeometry(0.5, 0.5, h, 3);
            geo.scale(w, 1, d);
            return geo;
        }
        if (shape === 'taper') {
            const geo = new THREE.CylinderGeometry(0.32, 0.54, h, 4);
            geo.rotateY(Math.PI / 4);
            geo.scale(w, 1, d);
            return geo;
        }
        return new THREE.BoxGeometry(w, h, d);
    }

    function updateTerrainGeometry(terrainMesh, terrain, ground) {
        if (!terrainMesh || !terrainMesh.geometry || !terrain || !terrain.enabled) return;
        const THREE = root.THREE;
        if (!THREE) return;
        const geo = terrainMesh.geometry;
        const pos = geo.attributes.position;
        const colAttr = geo.attributes.color;
        const baseColor = (ground && ground.color != null) ? ground.color : 0x4a5440;
        const wl = Number.isFinite(Number(terrain.waterLevel)) ? Number(terrain.waterLevel) : -1.5;

        const count = pos.count;
        for (let i = 0; i < count; i++) {
            const h = terrain.heights[i] || 0;
            pos.setY(i, h);
            if (colAttr) {
                const c = elevationVertexColor(THREE, h, baseColor, wl, terrain.palette);
                colAttr.setXYZ(i, c.r, c.g, c.b);
            }
        }
        pos.needsUpdate = true;
        if (colAttr) colAttr.needsUpdate = true;
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
    }

    function buildTerrainGroup(terrain, ground) {
        const THREE = root.THREE;
        if (!THREE || !terrain || !terrain.enabled) return null;
        ensureTerrainHeights(terrain);
        const g = ground || {};
        const width = Math.max(10, Number(g.width) || 900);
        const depth = Math.max(10, Number(g.depth) || 900);
        const cx = Number(g.centerX != null ? g.centerX : 0);
        const cz = Number(g.centerZ != null ? g.centerZ : 0);

        const group = new THREE.Group();
        group.name = 'MAP_TERRAIN_GROUP';

        // PlaneGeometry lies on XY, rotateX(-PI/2) maps +Y -> -Z, so row 0 is at -depth/2 (+Z flipped)
        // Build explicit XZ grid so vertex (iz * cols + ix) matches minX + ix*stepX, minZ + iz*stepZ exactly!
        const segX = terrain.segX;
        const segZ = terrain.segZ;
        const cols = segX + 1;
        const rows = segZ + 1;
        const vertCount = cols * rows;
        const positions = new Float32Array(vertCount * 3);
        const colors = new Float32Array(vertCount * 3);
        const uvs = new Float32Array(vertCount * 2);

        const minX = cx - width * 0.5;
        const minZ = cz - depth * 0.5;
        const stepX = width / segX;
        const stepZ = depth / segZ;

        for (let iz = 0; iz < rows; iz++) {
            const wz = minZ + iz * stepZ;
            for (let ix = 0; ix < cols; ix++) {
                const wx = minX + ix * stepX;
                const i = iz * cols + ix;
                positions[i * 3] = wx;
                positions[i * 3 + 1] = terrain.heights[i] || 0;
                positions[i * 3 + 2] = wz;
                uvs[i * 2] = ix / segX;
                uvs[i * 2 + 1] = iz / segZ;
            }
        }

        const indices = [];
        for (let iz = 0; iz < segZ; iz++) {
            for (let ix = 0; ix < segX; ix++) {
                const a = iz * cols + ix;
                const b = a + 1;
                const c = (iz + 1) * cols + ix;
                const d = c + 1;
                // Winding facing +Y
                indices.push(a, c, b);
                indices.push(b, c, d);
            }
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.setIndex(indices);

        const mat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.94,
            metalness: 0.02
        });
        const terrainMesh = new THREE.Mesh(geo, mat);
        terrainMesh.name = 'MAP_TERRAIN_MESH';
        terrainMesh.receiveShadow = true;
        terrainMesh.castShadow = true;
        updateTerrainGeometry(terrainMesh, terrain, ground);
        group.add(terrainMesh);
        group.userData.terrainMesh = terrainMesh;

        if (terrain.waterEnabled) {
            const waterGeo = new THREE.PlaneGeometry(width, depth);
            const waterMat = new THREE.MeshStandardMaterial({
                color: (terrain.waterColor != null ? terrain.waterColor : 0x1a4d6e) >>> 0,
                roughness: 0.22,
                metalness: 0.25,
                transparent: true,
                opacity: 0.86
            });
            const waterMesh = new THREE.Mesh(waterGeo, waterMat);
            waterMesh.name = 'MAP_WATER_PLANE';
            waterMesh.rotation.x = -Math.PI / 2;
            waterMesh.position.set(cx, Number(terrain.waterLevel) || -1.5, cz);
            waterMesh.receiveShadow = true;
            group.add(waterMesh);
            group.userData.waterMesh = waterMesh;
        }

        return group;
    }

    function collectTerrainRoofBoxes(terrain, ground) {
        const boxes = [];
        if (!terrain || !terrain.enabled || !Array.isArray(terrain.heights) || !terrain.heights.length) {
            return boxes;
        }
        const g = ground || {};
        const width = Math.max(10, Number(g.width) || 900);
        const depth = Math.max(10, Number(g.depth) || 900);
        const cx = Number(g.centerX != null ? g.centerX : 0);
        const cz = Number(g.centerZ != null ? g.centerZ : 0);
        const segX = terrain.segX || DEFAULT_SEG;
        const segZ = terrain.segZ || DEFAULT_SEG;
        const cols = segX + 1;
        const minX = cx - width * 0.5;
        const minZ = cz - depth * 0.5;
        const stepX = width / segX;
        const stepZ = depth / segZ;

        for (let iz = 0; iz < segZ; iz++) {
            for (let ix = 0; ix < segX; ix++) {
                const h0 = terrain.heights[iz * cols + ix] || 0;
                const h1 = terrain.heights[iz * cols + ix + 1] || 0;
                const h2 = terrain.heights[(iz + 1) * cols + ix] || 0;
                const h3 = terrain.heights[(iz + 1) * cols + ix + 1] || 0;
                const peak = Math.max(h0, h1, h2, h3);
                if (peak <= 2.0) continue;
                boxes.push({
                    minX: minX + ix * stepX,
                    maxX: minX + (ix + 1) * stepX,
                    minZ: minZ + iz * stepZ,
                    maxZ: minZ + (iz + 1) * stepZ,
                    roofY: peak
                });
            }
        }
        return boxes;
    }

    // ========================================================================
    // PROCEDURAL INSTANCED TREES
    // ========================================================================
    const TREE_STYLES = ['pine', 'broadleaf', 'autumn'];

    function normalizeTree(raw) {
        const t = raw || {};
        const style = TREE_STYLES.includes(t.style) ? t.style : 'pine';
        const defaultColors = { pine: 0x2a5434, broadleaf: 0x3f7038, autumn: 0xc46d2c };
        return {
            x: Number((Number(t.x) || 0).toFixed(2)),
            z: Number((Number(t.z) || 0).toFixed(2)),
            scale: Number(clamp(Number(t.scale) || 1, 0.35, 3.5).toFixed(2)),
            rotY: Number((Number(t.rotY) || 0).toFixed(2)),
            style,
            color: Number(t.color != null ? t.color : defaultColors[style]) >>> 0
        };
    }

    function pickTreeColor(style, rnd) {
        const palettes = {
            pine: [0x21472c, 0x2a5434, 0x315f38, 0x1f3f29],
            broadleaf: [0x3b6e35, 0x4b7d3c, 0x325e2e, 0x568a44],
            autumn: [0xc76628, 0xd48e2a, 0xa84324, 0xb8762c]
        };
        const pal = palettes[style] || palettes.pine;
        return pal[Math.floor(rnd() * pal.length) % pal.length];
    }

    function scatterTreesInArea(existingTrees, opts) {
        const {
            cx = 0,
            cz = 0,
            radius = 80,
            count = 40,
            styleMode = 'mixed',
            minScale = 0.75,
            maxScale = 1.45,
            minSpacing = 4.0,
            terrain = null,
            ground = null,
            avoidObjects = [],
            avoidRoads = []
        } = opts || {};

        const out = [];
        const waterLevel = terrain && terrain.enabled && terrain.waterEnabled
            ? Number(terrain.waterLevel) || -1.5
            : -999;

        const roadSamples = [];
        (avoidRoads || []).forEach((r) => {
            const pts = sampleRoadCenterline(r, 12);
            const hw = (Number(r.width) || 12) * 0.65;
            pts.forEach((p) => roadSamples.push({ x: p.x, z: p.z, r: hw }));
        });

        const objBoxes = (avoidObjects || []).filter((o) => o && o.collision !== false).map((o) => {
            const rad = o.kind === 'box' ? Math.max(o.w || 4, o.d || 4) * 0.6 : 12;
            return { x: o.x, z: o.z, r: rad };
        });

        const all = (existingTrees || []).slice();
        const maxAttempts = Math.max(count * 8, 60);

        for (let attempt = 0; attempt < maxAttempts && out.length < count; attempt++) {
            const a = Math.random() * Math.PI * 2;
            const r = Math.sqrt(Math.random()) * radius;
            const x = cx + Math.cos(a) * r;
            const z = cz + Math.sin(a) * r;

            const h = sampleTerrainHeight(terrain, ground, x, z);
            if (h < waterLevel + 0.7) continue;

            let blocked = false;
            for (let i = 0; i < objBoxes.length; i++) {
                if (Math.hypot(x - objBoxes[i].x, z - objBoxes[i].z) < objBoxes[i].r) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            for (let i = 0; i < roadSamples.length; i++) {
                if (Math.hypot(x - roadSamples[i].x, z - roadSamples[i].z) < roadSamples[i].r) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            for (let i = 0; i < all.length; i++) {
                if (Math.hypot(x - all[i].x, z - all[i].z) < minSpacing) {
                    blocked = true;
                    break;
                }
            }
            if (blocked) continue;

            let style = styleMode;
            if (styleMode === 'mixed') {
                const roll = Math.random();
                style = roll < 0.48 ? 'pine' : (roll < 0.82 ? 'broadleaf' : 'autumn');
            }
            const tree = normalizeTree({
                x,
                z,
                scale: lerp(minScale, maxScale, Math.random()),
                rotY: Math.random() * Math.PI * 2,
                style,
                color: pickTreeColor(style, Math.random)
            });
            out.push(tree);
            all.push(tree);
        }
        return out;
    }

    function buildTreesGroup(trees, terrain, ground) {
        const THREE = root.THREE;
        if (!THREE || !Array.isArray(trees) || !trees.length) return null;

        const group = new THREE.Group();
        group.name = 'MAP_TREES_GROUP';

        const list = trees.map(normalizeTree);
        const pines = list.filter((t) => t.style === 'pine');
        const round = list.filter((t) => t.style !== 'pine');

        const dummy = new THREE.Object3D();
        const tmpColor = new THREE.Color();

        // 1. All trunks (1 InstancedMesh)
        const trunkGeo = new THREE.CylinderGeometry(0.18, 0.30, 2.0, 6);
        trunkGeo.translate(0, 1.0, 0);
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.95 });
        const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
        trunkInst.castShadow = true;
        trunkInst.receiveShadow = true;

        list.forEach((t, i) => {
            const gy = sampleTerrainHeight(terrain, ground, t.x, t.z);
            dummy.position.set(t.x, gy - 0.1, t.z);
            dummy.rotation.set(0, t.rotY, 0);
            dummy.scale.set(t.scale, t.scale, t.scale);
            dummy.updateMatrix();
            trunkInst.setMatrixAt(i, dummy.matrix);
        });
        trunkInst.instanceMatrix.needsUpdate = true;
        group.add(trunkInst);

        // 2. Pine crowns (2 stacked cones rendered as 2 InstancedMeshes for crisp evergreen silhouette)
        if (pines.length) {
            const lowerGeo = new THREE.ConeGeometry(1.55, 3.6, 7);
            lowerGeo.translate(0, 3.4, 0);
            const upperGeo = new THREE.ConeGeometry(1.15, 2.9, 7);
            upperGeo.translate(0, 5.2, 0);
            const pineMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
            const lowerInst = new THREE.InstancedMesh(lowerGeo, pineMat, pines.length);
            const upperInst = new THREE.InstancedMesh(upperGeo, pineMat, pines.length);
            lowerInst.castShadow = true;
            upperInst.castShadow = true;

            pines.forEach((t, i) => {
                const gy = sampleTerrainHeight(terrain, ground, t.x, t.z);
                dummy.position.set(t.x, gy - 0.1, t.z);
                dummy.rotation.set(0, t.rotY, 0);
                dummy.scale.set(t.scale, t.scale, t.scale);
                dummy.updateMatrix();
                lowerInst.setMatrixAt(i, dummy.matrix);
                upperInst.setMatrixAt(i, dummy.matrix);
                tmpColor.setHex(t.color >>> 0);
                lowerInst.setColorAt(i, tmpColor);
                tmpColor.offsetHSL(0, 0, 0.04);
                upperInst.setColorAt(i, tmpColor);
            });
            lowerInst.instanceMatrix.needsUpdate = true;
            upperInst.instanceMatrix.needsUpdate = true;
            if (lowerInst.instanceColor) lowerInst.instanceColor.needsUpdate = true;
            if (upperInst.instanceColor) upperInst.instanceColor.needsUpdate = true;
            group.add(lowerInst);
            group.add(upperInst);
        }

        // 3. Broadleaf & Autumn crowns (dodecahedron foliage)
        if (round.length) {
            const crownGeo = new THREE.DodecahedronGeometry(1.65, 0);
            crownGeo.scale(1.0, 1.15, 1.0);
            crownGeo.translate(0, 3.4, 0);
            const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
            const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, round.length);
            crownInst.castShadow = true;

            round.forEach((t, i) => {
                const gy = sampleTerrainHeight(terrain, ground, t.x, t.z);
                dummy.position.set(t.x, gy - 0.1, t.z);
                dummy.rotation.set(0, t.rotY, 0);
                dummy.scale.set(t.scale, t.scale, t.scale);
                dummy.updateMatrix();
                crownInst.setMatrixAt(i, dummy.matrix);
                tmpColor.setHex(t.color >>> 0);
                crownInst.setColorAt(i, tmpColor);
            });
            crownInst.instanceMatrix.needsUpdate = true;
            if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
            group.add(crownInst);
        }

        return group;
    }

    // ========================================================================
    // CUBIC BEZIER SPLINE ROADS & BRIDGES
    // ========================================================================
    function autoSmoothRoadHandles(points, tension = 0.30) {
        if (!Array.isArray(points) || points.length < 2) return points;
        for (let i = 0; i < points.length; i++) {
            const prev = points[Math.max(0, i - 1)];
            const next = points[Math.min(points.length - 1, i + 1)];
            points[i].hx = Number(((next.x - prev.x) * tension).toFixed(2));
            points[i].hz = Number(((next.z - prev.z) * tension).toFixed(2));
        }
        return points;
    }

    function normalizeRoad(raw, idx) {
        const r = raw || {};
        const pts = Array.isArray(r.points)
            ? r.points.map((p) => ({
                x: Number((Number(p && p.x) || 0).toFixed(2)),
                z: Number((Number(p && p.z) || 0).toFixed(2)),
                hx: Number((Number(p && p.hx) || 0).toFixed(2)),
                hz: Number((Number(p && p.hz) || 0).toFixed(2))
            }))
            : [];
        return {
            id: String(r.id || `road_${(idx || 0) + 1}`),
            name: String(r.name || `道路 ${(idx || 0) + 1}`),
            width: clamp(Number(r.width) || 14, 4, 60),
            color: Number(r.color != null ? r.color : 0x2c3138) >>> 0,
            stripeColor: Number(r.stripeColor != null ? r.stripeColor : 0xe6c85c) >>> 0,
            bridge: !!r.bridge,
            deckClearance: clamp(Number(r.deckClearance != null ? r.deckClearance : 8), 2, 40),
            points: pts
        };
    }

    function evalCubicBezier(p0, p1, t) {
        const u = 1 - t;
        const c1x = p0.x + (p0.hx || 0);
        const c1z = p0.z + (p0.hz || 0);
        const c2x = p1.x - (p1.hx || 0);
        const c2z = p1.z - (p1.hz || 0);
        const x = u * u * u * p0.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p1.x;
        const z = u * u * u * p0.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * p1.z;
        const tx = 3 * u * u * (c1x - p0.x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (p1.x - c2x);
        const tz = 3 * u * u * (c1z - p0.z) + 6 * u * t * (c2z - c1z) + 3 * t * t * (p1.z - c2z);
        const len = Math.hypot(tx, tz) || 1;
        return { x, z, tx: tx / len, tz: tz / len };
    }

    function sampleRoadCenterline(road, stepsPerSeg = 20) {
        const pts = (road && Array.isArray(road.points)) ? road.points : [];
        if (pts.length < 2) return [];
        const samples = [];
        let dist = 0;
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            const startJ = i === 0 ? 0 : 1;
            for (let j = startJ; j <= stepsPerSeg; j++) {
                const t = j / stepsPerSeg;
                const s = evalCubicBezier(p0, p1, t);
                if (samples.length) {
                    const prev = samples[samples.length - 1];
                    dist += Math.hypot(s.x - prev.x, s.z - prev.z);
                }
                samples.push({ x: s.x, z: s.z, tx: s.tx, tz: s.tz, dist });
            }
        }
        return samples;
    }

    function buildRibbonGeometry(THREE, samples, halfW, yOffset) {
        const n = samples.length;
        const positions = new Float32Array(n * 2 * 3);
        const indices = [];
        for (let i = 0; i < n; i++) {
            const s = samples[i];
            const nx = -s.tz;
            const nz = s.tx;
            const y = s.y + yOffset;
            positions[i * 6 + 0] = s.x - nx * halfW;
            positions[i * 6 + 1] = y;
            positions[i * 6 + 2] = s.z - nz * halfW;
            positions[i * 6 + 3] = s.x + nx * halfW;
            positions[i * 6 + 4] = y;
            positions[i * 6 + 5] = s.z + nz * halfW;
            if (i < n - 1) {
                const a = i * 2;
                const b = a + 1;
                const c = a + 2;
                const d = a + 3;
                indices.push(a, c, b);
                indices.push(b, c, d);
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
    }

    function buildRoadsGroup(roads, terrain, ground) {
        const THREE = root.THREE;
        if (!THREE || !Array.isArray(roads) || !roads.length) return null;

        const group = new THREE.Group();
        group.name = 'MAP_ROADS_GROUP';
        const wl = terrain && terrain.enabled && terrain.waterEnabled
            ? Number(terrain.waterLevel) || -1.5
            : -999;

        roads.forEach((raw, idx) => {
            const road = normalizeRoad(raw, idx);
            const rawSamples = sampleRoadCenterline(road, 22);
            if (rawSamples.length < 2) return;

            const deckMinY = road.bridge
                ? Math.max(0.2, (wl > -900 ? wl : 0) + road.deckClearance)
                : (wl > -900 ? wl + 1.2 : -999);

            // Compute road elevation per sample (smoothly elevated over water dips or bridge mode)
            const samples = rawSamples.map((s) => {
                const gy = sampleTerrainHeight(terrain, ground, s.x, s.z);
                const y = Math.max(gy + 0.16, deckMinY);
                return Object.assign({}, s, { gy, y });
            });
            // Smooth Y along samples for gentle ramps
            for (let pass = 0; pass < 3; pass++) {
                const copy = samples.map((s) => s.y);
                for (let i = 1; i < samples.length - 1; i++) {
                    samples[i].y = Math.max(samples[i].gy + 0.16, (copy[i - 1] + copy[i] * 2 + copy[i + 1]) * 0.25);
                }
            }

            const roadGroup = new THREE.Group();
            roadGroup.userData.roadId = road.id;

            // Concrete shoulder / curb underneath
            const curbGeo = buildRibbonGeometry(THREE, samples, road.width * 0.5 + 0.9, -0.04);
            const curbMat = new THREE.MeshStandardMaterial({ color: 0x6e757c, roughness: 0.92, side: THREE.DoubleSide });
            const curbMesh = new THREE.Mesh(curbGeo, curbMat);
            curbMesh.receiveShadow = true;
            curbMesh.userData.roadId = road.id;
            roadGroup.add(curbMesh);

            // Asphalt road surface
            const surfGeo = buildRibbonGeometry(THREE, samples, road.width * 0.5, 0.04);
            const surfMat = new THREE.MeshStandardMaterial({ color: road.color, roughness: 0.88, side: THREE.DoubleSide });
            const surfMesh = new THREE.Mesh(surfGeo, surfMat);
            surfMesh.receiveShadow = true;
            surfMesh.userData.roadId = road.id;
            roadGroup.add(surfMesh);

            // Dashed center lane marking
            const stripeGeo = new THREE.BoxGeometry(0.45, 0.06, 4.2);
            const stripeMat = new THREE.MeshBasicMaterial({ color: road.stripeColor });
            const dashPoints = [];
            let nextDash = 3.5;
            for (let i = 0; i < samples.length; i++) {
                if (samples[i].dist >= nextDash) {
                    dashPoints.push(samples[i]);
                    nextDash += 9.5;
                }
            }
            if (dashPoints.length) {
                const dashInst = new THREE.InstancedMesh(stripeGeo, stripeMat, dashPoints.length);
                const dummy = new THREE.Object3D();
                dashPoints.forEach((s, i) => {
                    dummy.position.set(s.x, s.y + 0.09, s.z);
                    dummy.rotation.set(0, Math.atan2(s.tx, s.tz), 0);
                    dummy.scale.set(1, 1, 1);
                    dummy.updateMatrix();
                    dashInst.setMatrixAt(i, dummy.matrix);
                });
                dashInst.instanceMatrix.needsUpdate = true;
                roadGroup.add(dashInst);
            }

            // Auto bridge piers & guardrails wherever road is significantly above ground (e.g. crossing rivers)
            const pierMat = new THREE.MeshStandardMaterial({ color: 0x7c838a, roughness: 0.85 });
            let nextPierDist = 14;
            for (let i = 0; i < samples.length; i++) {
                const s = samples[i];
                const clearance = s.y - s.gy;
                if (clearance > 1.8 && s.dist >= nextPierDist) {
                    const pierH = clearance + 1.5;
                    const pier = new THREE.Mesh(new THREE.BoxGeometry(road.width * 0.72, pierH, 2.2), pierMat);
                    pier.position.set(s.x, s.y - pierH * 0.5, s.z);
                    pier.rotation.y = Math.atan2(s.tx, s.tz);
                    pier.castShadow = true;
                    pier.userData.roadId = road.id;
                    roadGroup.add(pier);
                    nextPierDist = s.dist + 22;
                }
            }

            group.add(roadGroup);
        });

        return group;
    }

    return {
        DEFAULT_SEG,
        defaultTerrain,
        normalizeTerrain,
        ensureTerrainHeights,
        sampleTerrainHeight,
        applySculptBrush,
        updateTerrainGeometry,
        buildTerrainGroup,
        buildPrismGeometry,
        collectTerrainRoofBoxes,
        normalizeTree,
        scatterTreesInArea,
        buildTreesGroup,
        autoSmoothRoadHandles,
        normalizeRoad,
        sampleRoadCenterline,
        buildRoadsGroup
    };
});
