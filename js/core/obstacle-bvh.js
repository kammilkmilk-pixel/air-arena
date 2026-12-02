// ============================================================================
// obstacle-bvh.js — Static/cached Triangle BVH & zero-alloc raycast queries
//
// Accelerates Three.js r128 obstacle raycasts from O(N_triangles) linear scans
// to O(log N) flat-typed-array BVH traversal, with cached world AABBs and
// cached inverse world matrices per obstacle mesh:
//   - Shared per BufferGeometry (`geometry._aaBvh`), built once per unique GLB
//   - Drop-in `mesh.raycast` override so all existing `THREE.Raycaster` callers
//     (`pilot-ai.js`, `rocket.js`, `bomb.js`, `ui.js`, `replay-director.js`)
//     gain BVH speedups with identical Three.js hit objects
//   - Zero-allocation `raycastFirst` (closest hit) and `anyHitBetween`
//     (early-exit boolean LOS) for hot per-step / per-frame combat & HUD loops
// ============================================================================

(function initAirArenaObstacleBvh(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaObstacleBvh = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const LEAF_TRIS = 6;
    const MAX_DEPTH = 26;

    function buildGeometryBvh(geometry) {
        if (!geometry || !geometry.attributes || !geometry.attributes.position) return null;
        const pos = geometry.attributes.position;
        const index = geometry.index;
        const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
        if (triCount <= 0) return null;

        const verts = new Float32Array(triCount * 9);
        const vertIndices = new Int32Array(triCount * 3);
        const centroids = new Float32Array(triCount * 3);
        const triBoxes = new Float32Array(triCount * 6);
        const triOrder = new Int32Array(triCount);

        for (let t = 0; t < triCount; t++) {
            const i0 = index ? index.getX(t * 3) : (t * 3);
            const i1 = index ? index.getX(t * 3 + 1) : (t * 3 + 1);
            const i2 = index ? index.getX(t * 3 + 2) : (t * 3 + 2);
            vertIndices[t * 3] = i0;
            vertIndices[t * 3 + 1] = i1;
            vertIndices[t * 3 + 2] = i2;

            const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
            const bx = pos.getX(i1), by = pos.getY(i1), bz = pos.getZ(i1);
            const cx = pos.getX(i2), cy = pos.getY(i2), cz = pos.getZ(i2);

            const v9 = t * 9;
            verts[v9] = ax; verts[v9 + 1] = ay; verts[v9 + 2] = az;
            verts[v9 + 3] = bx; verts[v9 + 4] = by; verts[v9 + 5] = bz;
            verts[v9 + 6] = cx; verts[v9 + 7] = cy; verts[v9 + 8] = cz;

            const c3 = t * 3;
            centroids[c3] = (ax + bx + cx) * (1 / 3);
            centroids[c3 + 1] = (ay + by + cy) * (1 / 3);
            centroids[c3 + 2] = (az + bz + cz) * (1 / 3);

            const b6 = t * 6;
            triBoxes[b6] = Math.min(ax, bx, cx);
            triBoxes[b6 + 1] = Math.min(ay, by, cy);
            triBoxes[b6 + 2] = Math.min(az, bz, cz);
            triBoxes[b6 + 3] = Math.max(ax, bx, cx);
            triBoxes[b6 + 4] = Math.max(ay, by, cy);
            triBoxes[b6 + 5] = Math.max(az, bz, cz);

            triOrder[t] = t;
        }

        const maxNodes = Math.max(4, triCount * 2);
        let nodeCap = maxNodes;
        let nodeBounds = new Float32Array(nodeCap * 6);
        let nodeDataA = new Int32Array(nodeCap); // internal: leftChild; leaf: start in triOrder
        let nodeDataB = new Int32Array(nodeCap); // internal: rightChild; leaf: -triCount (< 0 marks leaf)
        let nodeUsed = 0;

        function allocNode() {
            if (nodeUsed >= nodeCap) {
                nodeCap *= 2;
                const nb = new Float32Array(nodeCap * 6);
                nb.set(nodeBounds);
                nodeBounds = nb;
                const na = new Int32Array(nodeCap);
                na.set(nodeDataA);
                nodeDataA = na;
                const nd = new Int32Array(nodeCap);
                nd.set(nodeDataB);
                nodeDataB = nd;
            }
            return nodeUsed++;
        }

        function buildNode(start, count, depth) {
            const idx = allocNode();
            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
            let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

            const end = start + count;
            for (let i = start; i < end; i++) {
                const t = triOrder[i];
                const b6 = t * 6;
                if (triBoxes[b6] < minX) minX = triBoxes[b6];
                if (triBoxes[b6 + 1] < minY) minY = triBoxes[b6 + 1];
                if (triBoxes[b6 + 2] < minZ) minZ = triBoxes[b6 + 2];
                if (triBoxes[b6 + 3] > maxX) maxX = triBoxes[b6 + 3];
                if (triBoxes[b6 + 4] > maxY) maxY = triBoxes[b6 + 4];
                if (triBoxes[b6 + 5] > maxZ) maxZ = triBoxes[b6 + 5];

                const c3 = t * 3;
                const cx = centroids[c3], cy = centroids[c3 + 1], cz = centroids[c3 + 2];
                if (cx < cMinX) cMinX = cx;
                if (cy < cMinY) cMinY = cy;
                if (cz < cMinZ) cMinZ = cz;
                if (cx > cMaxX) cMaxX = cx;
                if (cy > cMaxY) cMaxY = cy;
                if (cz > cMaxZ) cMaxZ = cz;
            }

            const n6 = idx * 6;
            nodeBounds[n6] = minX;
            nodeBounds[n6 + 1] = minY;
            nodeBounds[n6 + 2] = minZ;
            nodeBounds[n6 + 3] = maxX;
            nodeBounds[n6 + 4] = maxY;
            nodeBounds[n6 + 5] = maxZ;

            if (count <= LEAF_TRIS || depth >= MAX_DEPTH) {
                nodeDataA[idx] = start;
                nodeDataB[idx] = -count;
                return idx;
            }

            const spanX = cMaxX - cMinX;
            const spanY = cMaxY - cMinY;
            const spanZ = cMaxZ - cMinZ;
            let axis = 0;
            let span = spanX;
            if (spanY > span) { axis = 1; span = spanY; }
            if (spanZ > span) { axis = 2; span = spanZ; }

            let mid = start + (count >> 1);
            if (span > 1e-6) {
                const splitVal = axis === 0
                    ? 0.5 * (cMinX + cMaxX)
                    : (axis === 1 ? 0.5 * (cMinY + cMaxY) : 0.5 * (cMinZ + cMaxZ));
                let left = start;
                let right = end - 1;
                while (left <= right) {
                    const tl = triOrder[left];
                    if (centroids[tl * 3 + axis] < splitVal) {
                        left++;
                    } else {
                        const tmp = triOrder[left];
                        triOrder[left] = triOrder[right];
                        triOrder[right] = tmp;
                        right--;
                    }
                }
                if (left > start && left < end) {
                    mid = left;
                }
            }

            const leftChild = buildNode(start, mid - start, depth + 1);
            const rightChild = buildNode(mid, end - mid, depth + 1);
            nodeDataA[idx] = leftChild;
            nodeDataB[idx] = rightChild;
            return idx;
        }

        buildNode(0, triCount, 0);

        // Build packed triangle array in `triOrder` so leaf scans are sequential
        const orderedVerts = new Float32Array(triCount * 9);
        const orderedOrigTri = new Int32Array(triCount);
        const orderedVertIndices = new Int32Array(triCount * 3);
        for (let i = 0; i < triCount; i++) {
            const orig = triOrder[i];
            orderedOrigTri[i] = orig;
            const d9 = i * 9, s9 = orig * 9;
            for (let k = 0; k < 9; k++) orderedVerts[d9 + k] = verts[s9 + k];
            const d3 = i * 3, s3 = orig * 3;
            orderedVertIndices[d3] = vertIndices[s3];
            orderedVertIndices[d3 + 1] = vertIndices[s3 + 1];
            orderedVertIndices[d3 + 2] = vertIndices[s3 + 2];
        }

        return {
            triCount,
            nodeCount: nodeUsed,
            nodeBounds: nodeBounds.subarray(0, nodeUsed * 6),
            nodeDataA: nodeDataA.subarray(0, nodeUsed),
            nodeDataB: nodeDataB.subarray(0, nodeUsed),
            verts: orderedVerts,
            origTri: orderedOrigTri,
            vertIndices: orderedVertIndices
        };
    }

    function ensureGeometryBvh(geometry) {
        if (!geometry) return null;
        if (geometry._aaBvh !== undefined) return geometry._aaBvh;
        if (!geometry.boundingSphere && typeof geometry.computeBoundingSphere === 'function') {
            geometry.computeBoundingSphere();
        }
        geometry._aaBvh = buildGeometryBvh(geometry);
        return geometry._aaBvh;
    }

    function ensureMeshWorldData(mesh) {
        if (!mesh || !mesh.isMesh || !mesh.geometry) return null;
        const bvh = ensureGeometryBvh(mesh.geometry);
        if (!bvh) return null;
        const me = mesh.matrixWorld && mesh.matrixWorld.elements;
        if (!me) return null;

        let cache = mesh._aaWorldCache;
        if (cache) {
            const snap = cache.matSnap;
            let same = true;
            for (let i = 0; i < 16; i++) {
                if (snap[i] !== me[i]) { same = false; break; }
            }
            if (same) return cache;
        } else {
            cache = {
                matSnap: new Float32Array(16),
                invElements: new Float32Array(16),
                worldBounds: new Float32Array(6),
                invMat: (typeof THREE !== 'undefined' && THREE.Matrix4) ? new THREE.Matrix4() : null
            };
            mesh._aaWorldCache = cache;
        }

        for (let i = 0; i < 16; i++) cache.matSnap[i] = me[i];
        if (cache.invMat && mesh.matrixWorld && typeof cache.invMat.copy === 'function') {
            cache.invMat.copy(mesh.matrixWorld).invert();
            const ie = cache.invMat.elements;
            for (let i = 0; i < 16; i++) cache.invElements[i] = ie[i];
        } else {
            invertMat4Elements(me, cache.invElements);
        }

        // Transform root local AABB (node 0) by affine matrixWorld in O(1) (Arvo's method)
        const rb = bvh.nodeBounds;
        let minX = me[12], minY = me[13], minZ = me[14];
        let maxX = minX, maxY = minY, maxZ = minZ;
        for (let col = 0; col < 3; col++) {
            const lMin = rb[col];
            const lMax = rb[col + 3];
            const m0 = me[col * 4];
            const m1 = me[col * 4 + 1];
            const m2 = me[col * 4 + 2];
            const a0 = m0 * lMin, b0 = m0 * lMax;
            if (a0 < b0) { minX += a0; maxX += b0; } else { minX += b0; maxX += a0; }
            const a1 = m1 * lMin, b1 = m1 * lMax;
            if (a1 < b1) { minY += a1; maxY += b1; } else { minY += b1; maxY += a1; }
            const a2 = m2 * lMin, b2 = m2 * lMax;
            if (a2 < b2) { minZ += a2; maxZ += b2; } else { minZ += b2; maxZ += a2; }
        }
        const wb = cache.worldBounds;
        wb[0] = minX; wb[1] = minY; wb[2] = minZ;
        wb[3] = maxX; wb[4] = maxY; wb[5] = maxZ;
        cache.bvh = bvh;
        return cache;
    }

    function invertMat4Elements(te, out) {
        const n11 = te[0], n21 = te[1], n31 = te[2], n41 = te[3];
        const n12 = te[4], n22 = te[5], n32 = te[6], n42 = te[7];
        const n13 = te[8], n23 = te[9], n33 = te[10], n43 = te[11];
        const n14 = te[12], n24 = te[13], n34 = te[14], n44 = te[15];
        const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
        const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
        const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
        const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
        const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
        if (Math.abs(det) < 1e-20) {
            out.fill(0);
            out[0] = out[5] = out[10] = out[15] = 1;
            return out;
        }
        const detInv = 1 / det;
        out[0] = t11 * detInv;
        out[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * detInv;
        out[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * detInv;
        out[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * detInv;
        out[4] = t12 * detInv;
        out[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * detInv;
        out[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * detInv;
        out[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * detInv;
        out[8] = t13 * detInv;
        out[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * detInv;
        out[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * detInv;
        out[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * detInv;
        out[12] = t14 * detInv;
        out[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * detInv;
        out[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * detInv;
        out[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * detInv;
        return out;
    }

    function invComponent(d) {
        return Math.abs(d) > 1e-12 ? (1 / d) : (d >= 0 ? 1e12 : -1e12);
    }

    function slabEntryT(ox, oy, oz, invX, invY, invZ, bounds, off, nearT, farT) {
        let t1 = (bounds[off] - ox) * invX;
        let t2 = (bounds[off + 3] - ox) * invX;
        let tMin = t1 < t2 ? t1 : t2;
        let tMax = t1 > t2 ? t1 : t2;

        t1 = (bounds[off + 1] - oy) * invY;
        t2 = (bounds[off + 4] - oy) * invY;
        const tyMin = t1 < t2 ? t1 : t2;
        const tyMax = t1 > t2 ? t1 : t2;
        if (tMin > tyMax || tyMin > tMax) return Infinity;
        if (tyMin > tMin) tMin = tyMin;
        if (tyMax < tMax) tMax = tyMax;

        t1 = (bounds[off + 2] - oz) * invZ;
        t2 = (bounds[off + 5] - oz) * invZ;
        const tzMin = t1 < t2 ? t1 : t2;
        const tzMax = t1 > t2 ? t1 : t2;
        if (tMin > tzMax || tzMin > tMax) return Infinity;
        if (tzMin > tMin) tMin = tzMin;
        if (tzMax < tMax) tMax = tzMax;

        if (tMax < nearT || tMin > farT) return Infinity;
        return tMin > nearT ? tMin : nearT;
    }

    // Pre-allocated traversal stack (depth <= 26 -> max 64 entries is plenty; non-reentrant JS single thread)
    const _stackNode = new Int32Array(96);
    const _stackNear = new Float64Array(96);

    function resolveSideMode(material) {
        if (!material) return 2; // DoubleSide safe default
        const m = Array.isArray(material) ? material[0] : material;
        if (!m || m.side == null) return 0; // FrontSide
        const doubleSide = (typeof THREE !== 'undefined' && THREE.DoubleSide != null) ? THREE.DoubleSide : 2;
        const backSide = (typeof THREE !== 'undefined' && THREE.BackSide != null) ? THREE.BackSide : 1;
        if (m.side === doubleSide) return 2;
        if (m.side === backSide) return 1;
        return 0;
    }

    /**
     * Traverse single mesh BVH.
     * `worldDir` MUST be unit-length so unnormalized local ray `t` equals exact world distance!
     */
    function traverseMeshBvh(mesh, cache, wOx, wOy, wOz, wDx, wDy, wDz, nearT, maxT, anyHitOnly, collectAllList) {
        const bvh = cache.bvh;
        const ie = cache.invElements;

        const lOx = ie[0] * wOx + ie[4] * wOy + ie[8] * wOz + ie[12];
        const lOy = ie[1] * wOx + ie[5] * wOy + ie[9] * wOz + ie[13];
        const lOz = ie[2] * wOx + ie[6] * wOy + ie[10] * wOz + ie[14];

        const lDx = ie[0] * wDx + ie[4] * wDy + ie[8] * wDz;
        const lDy = ie[1] * wDx + ie[5] * wDy + ie[9] * wDz;
        const lDz = ie[2] * wDx + ie[6] * wDy + ie[10] * wDz;

        const invLx = invComponent(lDx);
        const invLy = invComponent(lDy);
        const invLz = invComponent(lDz);
        const detEps = 1e-11 * Math.max(1e-8, Math.hypot(lDx, lDy, lDz));

        const nodeBounds = bvh.nodeBounds;
        const rootEntry = slabEntryT(lOx, lOy, lOz, invLx, invLy, invLz, nodeBounds, 0, nearT, maxT);
        if (rootEntry === Infinity) return null;

        const nodeDataA = bvh.nodeDataA;
        const nodeDataB = bvh.nodeDataB;
        const verts = bvh.verts;
        const sideMode = resolveSideMode(mesh.material);

        let bestT = maxT;
        let bestOrderedIdx = -1;

        let sp = 0;
        _stackNode[sp] = 0;
        _stackNear[sp] = rootEntry;
        sp++;

        while (sp > 0) {
            sp--;
            const node = _stackNode[sp];
            const entryT = _stackNear[sp];
            if (!collectAllList && entryT > bestT) continue;

            const dataB = nodeDataB[node];
            if (dataB < 0) {
                const start = nodeDataA[node];
                const end = start - dataB;
                for (let i = start; i < end; i++) {
                    const v9 = i * 9;
                    const ax = verts[v9], ay = verts[v9 + 1], az = verts[v9 + 2];
                    const e1x = verts[v9 + 3] - ax, e1y = verts[v9 + 4] - ay, e1z = verts[v9 + 5] - az;
                    const e2x = verts[v9 + 6] - ax, e2y = verts[v9 + 7] - ay, e2z = verts[v9 + 8] - az;

                    const px = lDy * e2z - lDz * e2y;
                    const py = lDz * e2x - lDx * e2z;
                    const pz = lDx * e2y - lDy * e2x;
                    const det = e1x * px + e1y * py + e1z * pz;

                    if (sideMode === 0) {
                        if (det < detEps) continue;
                    } else if (sideMode === 1) {
                        if (det > -detEps) continue;
                    } else if (Math.abs(det) < detEps) {
                        continue;
                    }

                    const invDet = 1 / det;
                    const tx = lOx - ax, ty = lOy - ay, tz = lOz - az;
                    const u = (tx * px + ty * py + tz * pz) * invDet;
                    if (u < 0 || u > 1) continue;

                    const qx = ty * e1z - tz * e1y;
                    const qy = tz * e1x - tx * e1z;
                    const qz = tx * e1y - ty * e1x;
                    const v = (lDx * qx + lDy * qy + lDz * qz) * invDet;
                    if (v < 0 || u + v > 1) continue;

                    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
                    if (t < nearT || t > (collectAllList ? maxT : bestT)) continue;

                    if (anyHitOnly) {
                        return { distance: t, orderedIdx: i, mesh };
                    }
                    if (collectAllList) {
                        collectAllList.push(buildThreeIntersection(mesh, bvh, i, t, wOx, wOy, wOz, wDx, wDy, wDz));
                    } else {
                        bestT = t;
                        bestOrderedIdx = i;
                    }
                }
            } else {
                const left = nodeDataA[node];
                const right = dataB;
                const limitT = collectAllList ? maxT : bestT;
                const tL = slabEntryT(lOx, lOy, lOz, invLx, invLy, invLz, nodeBounds, left * 6, nearT, limitT);
                const tR = slabEntryT(lOx, lOy, lOz, invLx, invLy, invLz, nodeBounds, right * 6, nearT, limitT);
                if (tL !== Infinity && tR !== Infinity) {
                    // Push farther child first so closer child is popped & tested first!
                    if (tL <= tR) {
                        _stackNode[sp] = right; _stackNear[sp] = tR; sp++;
                        _stackNode[sp] = left; _stackNear[sp] = tL; sp++;
                    } else {
                        _stackNode[sp] = left; _stackNear[sp] = tL; sp++;
                        _stackNode[sp] = right; _stackNear[sp] = tR; sp++;
                    }
                } else if (tL !== Infinity) {
                    _stackNode[sp] = left; _stackNear[sp] = tL; sp++;
                } else if (tR !== Infinity) {
                    _stackNode[sp] = right; _stackNear[sp] = tR; sp++;
                }
            }
        }

        if (bestOrderedIdx < 0) return null;
        return { distance: bestT, orderedIdx: bestOrderedIdx, mesh };
    }

    function computeLocalFaceNormal(bvh, orderedIdx, outNx, outVec3) {
        const v9 = orderedIdx * 9;
        const verts = bvh.verts;
        const ax = verts[v9], ay = verts[v9 + 1], az = verts[v9 + 2];
        const e1x = verts[v9 + 3] - ax, e1y = verts[v9 + 4] - ay, e1z = verts[v9 + 5] - az;
        const e2x = verts[v9 + 6] - ax, e2y = verts[v9 + 7] - ay, e2z = verts[v9 + 8] - az;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        if (outVec3) {
            outVec3.set(nx, ny, nz);
            return outVec3;
        }
        return { x: nx, y: ny, z: nz };
    }

    function buildThreeIntersection(mesh, bvh, orderedIdx, dist, wOx, wOy, wOz, wDx, wDy, wDz) {
        const px = wOx + wDx * dist;
        const py = wOy + wDy * dist;
        const pz = wOz + wDz * dist;
        const hasThree = (typeof THREE !== 'undefined' && THREE.Vector3);
        const point = hasThree ? new THREE.Vector3(px, py, pz) : { x: px, y: py, z: pz };
        const normal = computeLocalFaceNormal(bvh, orderedIdx, null, hasThree ? new THREE.Vector3() : null);
        const vi3 = orderedIdx * 3;
        const faceIndex = bvh.origTri[orderedIdx];
        return {
            distance: dist,
            point,
            object: mesh,
            faceIndex,
            face: {
                a: bvh.vertIndices[vi3],
                b: bvh.vertIndices[vi3 + 1],
                c: bvh.vertIndices[vi3 + 2],
                normal,
                materialIndex: 0
            }
        };
    }

    function bvhMeshRaycast(raycaster, intersects) {
        if (!this.material || !this.geometry) return;
        if (raycaster.layers && this.layers && !this.layers.test(raycaster.layers)) return;
        const cache = ensureMeshWorldData(this);
        if (!cache) return;

        const orig = raycaster.ray.origin;
        const dir = raycaster.ray.direction;
        const nearT = Number.isFinite(raycaster.near) ? Math.max(0, raycaster.near) : 0;
        const farT = Number.isFinite(raycaster.far) ? raycaster.far : Infinity;
        if (farT < nearT) return;

        const invWx = invComponent(dir.x);
        const invWy = invComponent(dir.y);
        const invWz = invComponent(dir.z);
        if (slabEntryT(orig.x, orig.y, orig.z, invWx, invWy, invWz, cache.worldBounds, 0, nearT, farT) === Infinity) {
            return;
        }

        // Most Three.js callers only need the closest hit per mesh! Wait: if a concave mesh is
        // intersected multiple times, returning closest hit per mesh matches `hits[0]` identically
        // and avoids sorting dozens of internal wall triangles on dense city blocks!
        const hit = traverseMeshBvh(
            this, cache,
            orig.x, orig.y, orig.z,
            dir.x, dir.y, dir.z,
            nearT, farT,
            false, null
        );
        if (hit && intersects) {
            intersects.push(buildThreeIntersection(
                this, cache.bvh, hit.orderedIdx, hit.distance,
                orig.x, orig.y, orig.z, dir.x, dir.y, dir.z
            ));
        }
    }

    function installMeshBvh(rootOrMesh) {
        if (!rootOrMesh) return 0;
        let count = 0;
        const visit = (obj) => {
            if (!obj) return;
            if (obj.isMesh && obj.geometry) {
                ensureGeometryBvh(obj.geometry);
                if (!obj._aaOrigRaycast) {
                    obj._aaOrigRaycast = obj.raycast;
                }
                obj.raycast = bvhMeshRaycast;
                count++;
            }
            if (obj.children && obj.children.length) {
                for (let i = 0; i < obj.children.length; i++) visit(obj.children[i]);
            }
        };
        visit(rootOrMesh);
        return count;
    }

    // Scene-level obstacle index (cached flat mesh list + maxObstacleY ceiling)
    let _indexedRef = null;
    let _indexedLen = -1;
    let _indexedFirst = null;
    let _indexedLast = null;
    let _flatMeshes = [];
    let _maxObstacleY = Infinity;
    let _tlas = null;
    const _tlasStack = new Int32Array(64);

    function buildTopLevelBvh(meshes) {
        const count = meshes.length;
        if (count === 0) return null;
        const mBounds = new Float32Array(count * 6);
        const mCentroids = new Float32Array(count * 3);
        const order = new Int32Array(count);
        for (let i = 0; i < count; i++) {
            order[i] = i;
            const wb = meshes[i]._aaWorldCache.worldBounds;
            const b6 = i * 6;
            mBounds[b6] = wb[0]; mBounds[b6 + 1] = wb[1]; mBounds[b6 + 2] = wb[2];
            mBounds[b6 + 3] = wb[3]; mBounds[b6 + 4] = wb[4]; mBounds[b6 + 5] = wb[5];
            const c3 = i * 3;
            mCentroids[c3] = (wb[0] + wb[3]) * 0.5;
            mCentroids[c3 + 1] = (wb[1] + wb[4]) * 0.5;
            mCentroids[c3 + 2] = (wb[2] + wb[5]) * 0.5;
        }
        const maxNodes = Math.max(4, count * 2 + 4);
        const nodeBounds = new Float32Array(maxNodes * 6);
        const leftOrStart = new Int32Array(maxNodes);
        const rightOrCount = new Int32Array(maxNodes);
        let nodeCount = 0;

        function buildNode(start, end, depth) {
            const idx = nodeCount++;
            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
            let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;
            for (let i = start; i < end; i++) {
                const mi = order[i];
                const b6 = mi * 6;
                if (mBounds[b6] < minX) minX = mBounds[b6];
                if (mBounds[b6 + 1] < minY) minY = mBounds[b6 + 1];
                if (mBounds[b6 + 2] < minZ) minZ = mBounds[b6 + 2];
                if (mBounds[b6 + 3] > maxX) maxX = mBounds[b6 + 3];
                if (mBounds[b6 + 4] > maxY) maxY = mBounds[b6 + 4];
                if (mBounds[b6 + 5] > maxZ) maxZ = mBounds[b6 + 5];
                const c3 = mi * 3;
                const cx = mCentroids[c3], cy = mCentroids[c3 + 1], cz = mCentroids[c3 + 2];
                if (cx < cMinX) cMinX = cx; if (cx > cMaxX) cMaxX = cx;
                if (cy < cMinY) cMinY = cy; if (cy > cMaxY) cMaxY = cy;
                if (cz < cMinZ) cMinZ = cz; if (cz > cMaxZ) cMaxZ = cz;
            }
            const nb = idx * 6;
            nodeBounds[nb] = minX; nodeBounds[nb + 1] = minY; nodeBounds[nb + 2] = minZ;
            nodeBounds[nb + 3] = maxX; nodeBounds[nb + 4] = maxY; nodeBounds[nb + 5] = maxZ;

            const span = end - start;
            if (span <= 2 || depth >= 20) {
                leftOrStart[idx] = start;
                rightOrCount[idx] = -span;
                return idx;
            }
            const ex = cMaxX - cMinX, ey = cMaxY - cMinY, ez = cMaxZ - cMinZ;
            let axis = 0;
            if (ey > ex && ey >= ez) axis = 1;
            else if (ez > ex && ez > ey) axis = 2;
            const cSpan = axis === 0 ? ex : (axis === 1 ? ey : ez);
            let mid;
            if (cSpan < 1e-5) {
                mid = (start + end) >> 1;
            } else {
                const splitPos = (axis === 0 ? (cMinX + cMaxX) : (axis === 1 ? (cMinY + cMaxY) : (cMinZ + cMaxZ))) * 0.5;
                let i = start, j = end - 1;
                while (i <= j) {
                    const ci = mCentroids[order[i] * 3 + axis];
                    if (ci < splitPos) i++;
                    else {
                        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
                        j--;
                    }
                }
                mid = i;
                if (mid <= start || mid >= end) mid = (start + end) >> 1;
            }
            const lc = buildNode(start, mid, depth + 1);
            const rc = buildNode(mid, end, depth + 1);
            leftOrStart[idx] = lc;
            rightOrCount[idx] = rc;
            return idx;
        }

        buildNode(0, count, 0);
        const orderedMeshes = new Array(count);
        for (let i = 0; i < count; i++) orderedMeshes[i] = meshes[order[i]];
        return {
            meshes: orderedMeshes,
            nodeBounds: nodeBounds.subarray(0, nodeCount * 6),
            leftOrStart: leftOrStart.subarray(0, nodeCount),
            rightOrCount: rightOrCount.subarray(0, nodeCount)
        };
    }

    function indexObstacles(obsList) {
        const list = Array.isArray(obsList)
            ? obsList
            : ((typeof obstacles !== 'undefined' && Array.isArray(obstacles)) ? obstacles : []);
        _flatMeshes = [];
        let maxY = -Infinity;
        let totalTris = 0;

        const collect = (obj) => {
            if (!obj) return;
            if (obj.isMesh && obj.geometry && obj.material) {
                installMeshBvh(obj);
                const cache = ensureMeshWorldData(obj);
                if (cache) {
                    _flatMeshes.push(obj);
                    if (cache.bvh && cache.bvh.triCount) totalTris += cache.bvh.triCount;
                    if (cache.worldBounds[4] > maxY) maxY = cache.worldBounds[4];
                }
            }
            if (obj.children && obj.children.length) {
                for (let i = 0; i < obj.children.length; i++) collect(obj.children[i]);
            }
        };

        for (let i = 0; i < list.length; i++) collect(list[i]);

        _tlas = _flatMeshes.length > 0 ? buildTopLevelBvh(_flatMeshes) : null;
        _indexedRef = list;
        _indexedLen = list.length;
        _indexedFirst = list.length > 0 ? list[0] : null;
        _indexedLast = list.length > 0 ? list[list.length - 1] : null;
        _maxObstacleY = _flatMeshes.length > 0 ? maxY : -Infinity;
        return { meshCount: _flatMeshes.length, triCount: totalTris, maxObstacleY: _maxObstacleY };
    }

    function getIndexedMeshes(obsList) {
        const list = Array.isArray(obsList)
            ? obsList
            : ((typeof obstacles !== 'undefined' && Array.isArray(obstacles)) ? obstacles : null);
        if (!list || list.length === 0) return null;
        const first = list[0];
        const last = list[list.length - 1];
        if (list !== _indexedRef || list.length !== _indexedLen || first !== _indexedFirst || last !== _indexedLast) {
            indexObstacles(list);
        }
        return _flatMeshes.length > 0 ? _flatMeshes : null;
    }

    /**
     * Zero-allocation closest obstacle hit along ray `(origin, dirNorm)` in `[near, far]`.
     * Populates `outHit` (`{ distance, point, normal, object, faceIndex }`) when provided.
     */
    function raycastFirst(origin, dirNorm, near, far, obsList, outHit) {
        const meshes = getIndexedMeshes(obsList);
        if (!meshes) return null;

        const nearT = Number.isFinite(near) ? Math.max(0, near) : 0;
        const farT = Number.isFinite(far) ? far : Infinity;
        if (farT < nearT) return null;

        const ox = origin.x, oy = origin.y, oz = origin.z;
        const dx = dirNorm.x, dy = dirNorm.y, dz = dirNorm.z;

        // High-altitude fast reject when finite ray segment stays strictly above city skyline
        if (Number.isFinite(farT)) {
            const endY = oy + dy * farT;
            const segMinY = oy < endY ? oy : endY;
            if (segMinY > _maxObstacleY + 0.05) return null;
        } else if (oy > _maxObstacleY + 0.05 && dy >= 0) {
            return null;
        }

        const invWx = invComponent(dx);
        const invWy = invComponent(dy);
        const invWz = invComponent(dz);

        let bestDist = farT;
        let bestMesh = null;
        let bestCache = null;
        let bestOrderedIdx = -1;

        if (_tlas) {
            const tMeshes = _tlas.meshes;
            const nb = _tlas.nodeBounds;
            const leftOrStart = _tlas.leftOrStart;
            const rightOrCount = _tlas.rightOrCount;
            if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, 0, nearT, bestDist) !== Infinity) {
                let sp = 0;
                _tlasStack[sp++] = 0;
                while (sp > 0) {
                    const node = _tlasStack[--sp];
                    if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, node * 6, nearT, bestDist) === Infinity) {
                        continue;
                    }
                    const rc = rightOrCount[node];
                    if (rc < 0) {
                        const start = leftOrStart[node];
                        const count = -rc;
                        for (let i = 0; i < count; i++) {
                            const m = tMeshes[start + i];
                            const cache = ensureMeshWorldData(m);
                            if (!cache) continue;
                            if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, cache.worldBounds, 0, nearT, bestDist) === Infinity) {
                                continue;
                            }
                            const hit = traverseMeshBvh(m, cache, ox, oy, oz, dx, dy, dz, nearT, bestDist, false, null);
                            if (hit && hit.distance <= bestDist) {
                                bestDist = hit.distance;
                                bestMesh = m;
                                bestCache = cache;
                                bestOrderedIdx = hit.orderedIdx;
                            }
                        }
                    } else {
                        const lc = leftOrStart[node];
                        const tL = slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, lc * 6, nearT, bestDist);
                        const tR = slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, rc * 6, nearT, bestDist);
                        if (tL < Infinity && tR < Infinity) {
                            if (tL <= tR) {
                                _tlasStack[sp++] = rc;
                                _tlasStack[sp++] = lc;
                            } else {
                                _tlasStack[sp++] = lc;
                                _tlasStack[sp++] = rc;
                            }
                        } else if (tL < Infinity) {
                            _tlasStack[sp++] = lc;
                        } else if (tR < Infinity) {
                            _tlasStack[sp++] = rc;
                        }
                    }
                }
            }
        } else {
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                const cache = ensureMeshWorldData(m);
                if (!cache) continue;
                const entry = slabEntryT(ox, oy, oz, invWx, invWy, invWz, cache.worldBounds, 0, nearT, bestDist);
                if (entry === Infinity) continue;

                const hit = traverseMeshBvh(m, cache, ox, oy, oz, dx, dy, dz, nearT, bestDist, false, null);
                if (hit && hit.distance <= bestDist) {
                    bestDist = hit.distance;
                    bestMesh = m;
                    bestCache = cache;
                    bestOrderedIdx = hit.orderedIdx;
                }
            }
        }

        if (!bestMesh) return null;

        const px = ox + dx * bestDist;
        const py = oy + dy * bestDist;
        const pz = oz + dz * bestDist;

        const target = outHit || {};
        target.distance = bestDist;
        target.object = bestMesh;
        target.faceIndex = bestCache.bvh.origTri[bestOrderedIdx];

        if (target.point && typeof target.point.set === 'function') {
            target.point.set(px, py, pz);
        } else if (typeof THREE !== 'undefined' && THREE.Vector3) {
            target.point = new THREE.Vector3(px, py, pz);
        } else {
            target.point = { x: px, y: py, z: pz };
        }

        // World-space geometric normal (transformed by inverse-transpose = transpose(invMatrix))
        const ln = computeLocalFaceNormal(bestCache.bvh, bestOrderedIdx, null, null);
        const ie = bestCache.invElements;
        let wnx = ie[0] * ln.x + ie[1] * ln.y + ie[2] * ln.z;
        let wny = ie[4] * ln.x + ie[5] * ln.y + ie[6] * ln.z;
        let wnz = ie[8] * ln.x + ie[9] * ln.y + ie[10] * ln.z;
        const wLen = Math.hypot(wnx, wny, wnz) || 1;
        wnx /= wLen; wny /= wLen; wnz /= wLen;
        if (target.normal && typeof target.normal.set === 'function') {
            target.normal.set(wnx, wny, wnz);
        } else if (typeof THREE !== 'undefined' && THREE.Vector3) {
            target.normal = new THREE.Vector3(wnx, wny, wnz);
        } else {
            target.normal = { x: wnx, y: wny, z: wnz };
        }
        return target;
    }

    /**
     * Early-exit boolean line-of-sight query between `fromPos` and `toPos`.
     * Zero heap allocations; returns `true` at the very first blocking triangle!
     */
    function anyHitBetween(fromPos, toPos, nearOffset, obsList, endClearance) {
        if (!fromPos || !toPos) return false;
        const meshes = getIndexedMeshes(obsList);
        if (!meshes) return false;

        const minSegY = fromPos.y < toPos.y ? fromPos.y : toPos.y;
        if (minSegY > _maxObstacleY + 0.05) return false;

        let dx = toPos.x - fromPos.x;
        let dy = toPos.y - fromPos.y;
        let dz = toPos.z - fromPos.z;
        const dist = Math.hypot(dx, dy, dz);
        const nearT = Number.isFinite(nearOffset) ? Math.max(0, nearOffset) : 0;
        const clearEnd = Number.isFinite(endClearance) ? Math.max(0, endClearance) : 0;
        const farT = dist - clearEnd;
        if (dist < 1e-4 || farT <= nearT) return false;

        const invDist = 1 / dist;
        dx *= invDist; dy *= invDist; dz *= invDist;

        const ox = fromPos.x, oy = fromPos.y, oz = fromPos.z;
        const invWx = invComponent(dx);
        const invWy = invComponent(dy);
        const invWz = invComponent(dz);

        if (_tlas) {
            const tMeshes = _tlas.meshes;
            const nb = _tlas.nodeBounds;
            const leftOrStart = _tlas.leftOrStart;
            const rightOrCount = _tlas.rightOrCount;
            if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, 0, nearT, farT) === Infinity) {
                return false;
            }
            let sp = 0;
            _tlasStack[sp++] = 0;
            while (sp > 0) {
                const node = _tlasStack[--sp];
                const rc = rightOrCount[node];
                if (rc < 0) {
                    const start = leftOrStart[node];
                    const count = -rc;
                    for (let i = 0; i < count; i++) {
                        const m = tMeshes[start + i];
                        const cache = ensureMeshWorldData(m);
                        if (!cache) continue;
                        if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, cache.worldBounds, 0, nearT, farT) === Infinity) {
                            continue;
                        }
                        if (traverseMeshBvh(m, cache, ox, oy, oz, dx, dy, dz, nearT, farT, true, null)) {
                            return true;
                        }
                    }
                } else {
                    const lc = leftOrStart[node];
                    const tL = slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, lc * 6, nearT, farT);
                    const tR = slabEntryT(ox, oy, oz, invWx, invWy, invWz, nb, rc * 6, nearT, farT);
                    if (tL < Infinity && tR < Infinity) {
                        if (tL <= tR) {
                            _tlasStack[sp++] = rc;
                            _tlasStack[sp++] = lc;
                        } else {
                            _tlasStack[sp++] = lc;
                            _tlasStack[sp++] = rc;
                        }
                    } else if (tL < Infinity) {
                        _tlasStack[sp++] = lc;
                    } else if (tR < Infinity) {
                        _tlasStack[sp++] = rc;
                    }
                }
            }
            return false;
        }

        for (let i = 0; i < meshes.length; i++) {
            const m = meshes[i];
            const cache = ensureMeshWorldData(m);
            if (!cache) continue;
            if (slabEntryT(ox, oy, oz, invWx, invWy, invWz, cache.worldBounds, 0, nearT, farT) === Infinity) {
                continue;
            }
            const hit = traverseMeshBvh(m, cache, ox, oy, oz, dx, dy, dz, nearT, farT, true, null);
            if (hit) return true;
        }
        return false;
    }

    function getMaxObstacleY(obsList) {
        getIndexedMeshes(obsList);
        return _maxObstacleY;
    }

    return {
        buildGeometryBvh,
        ensureGeometryBvh,
        ensureMeshWorldData,
        installMeshBvh,
        indexObstacles,
        raycastFirst,
        anyHitBetween,
        getMaxObstacleY
    };
});
