// ============================================================================
// damage-vfx.js — living-aircraft heavy/medium damage look
// Heavy soot is a tail-only local-Z gradient; sparks trail from the nozzle.
// ============================================================================
(function initAirArenaDamageVfx(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.AirArenaDamageVfx = api;
        root.updateDamageVfx = api.updateDamageVfx;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const DEFAULT_CFG = {
        mediumHp: 80,
        heavyHp: 30,
        sootMul: 0.22,
        sootVertexMul: 0.62,
        sootNoseZ: -0.05,
        sootTailZ: -0.48,
        sootMaxAbsX: 0.20,
        sootAsh: 0.4,
        sootCharcoal: 0.12,
        deadMul: 0.15,
        wakeGray: 0x6f6a64,
        wakeOpacity: 0.96,
        wakeWidthMul: 3.2,
        abScaleMul: 0.28,
        smokeEvery: 6,
        smokeScale: 0.42,
        smokeOpacity: 0.26,
        smokeLife: 112,
        smokeDrift: 0.045,
        smokeTailZ: -1.08
    };

    // Charred rear fuselage / nozzle only — never wing-root or nose.
    const EMBER_LOCAL = [
        [0.00, 0.03, -0.55],
        [0.04, 0.01, -0.62],
        [-0.04, 0.01, -0.62],
        [0.02, -0.02, -0.70],
        [-0.03, -0.01, -0.70],
        [0.00, 0.05, -0.66],
        [0.06, 0.00, -0.58],
        [-0.06, 0.00, -0.58]
    ];

    // Planning leak-smoke: thin near the tail, stretched farther aft.
    const SMOKE_LOCAL = [
        [0.04, 0.06, -0.82],
        [-0.05, 0.08, -1.18],
        [0.06, 0.10, -1.62],
        [-0.04, 0.12, -2.15],
        [0.03, 0.14, -2.72],
        [-0.05, 0.16, -3.32],
        [0.02, 0.18, -3.95],
        [-0.03, 0.20, -4.55]
    ];

    let smokeTex = null;
    let emberTex = null;
    const _invQ = (typeof THREE !== 'undefined') ? new THREE.Quaternion() : null;
    const _camQ = (typeof THREE !== 'undefined') ? new THREE.Quaternion() : null;
    const _sootV = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;
    const _sootInv = (typeof THREE !== 'undefined' && THREE.Matrix4) ? new THREE.Matrix4() : null;

    function getCfg() {
        const user = (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.visuals && CONFIG.visuals.damage)
            ? CONFIG.visuals.damage
            : null;
        return user ? Object.assign({}, DEFAULT_CFG, user) : Object.assign({}, DEFAULT_CFG);
    }

    function band(hp) {
        const c = getCfg();
        const n = Number(hp);
        const v = Number.isFinite(n) ? n : 100;
        if (v <= 0) return 'dead';
        if (v <= c.heavyHp) return 'heavy';
        if (v <= c.mediumHp) return 'medium';
        return 'ok';
    }

    function sootMul(hp) {
        const c = getCfg();
        const b = band(hp);
        if (b === 'dead') return c.deadMul;
        if (b === 'heavy') return c.sootMul;
        return 1;
    }

    /** Mix toward charcoal so burned paint is not just a darker red. */
    function burnChannel(src, mul, ash, charcoal) {
        const c = getCfg();
        const m = Number.isFinite(Number(mul)) ? Number(mul) : 1;
        const a = Number.isFinite(Number(ash)) ? Number(ash) : (Number(c.sootAsh) || 0);
        const ch = Number.isFinite(Number(charcoal)) ? Number(charcoal) : (Number(c.sootCharcoal) || 0.12);
        const s = Number(src) || 0;
        if (m >= 0.999) return s;
        return s * m * (1 - a) + ch * a;
    }

    function wakeHex(hp) {
        const c = getCfg();
        return band(hp) === 'heavy' ? (c.wakeGray >>> 0) : 0xffffff;
    }

    /** Combat/planning leak-smoke: same scale/opacity/interval for medium and heavy. */
    function smokeParams(hp) {
        const c = getCfg();
        const b = band(hp);
        if (b !== 'medium' && b !== 'heavy') return null;
        return {
            every: c.smokeEvery,
            scale: c.smokeScale,
            opacity: c.smokeOpacity,
            life: c.smokeLife,
            drift: c.smokeDrift,
            tailZ: c.smokeTailZ
        };
    }

    /**
     * 0 at/forward of sootNoseZ (clean team paint), 1 at/aft of sootTailZ (charred nozzle).
     * Local +Z is the nose.
     */
    function sootFactorAtZ(z, cfg) {
        const c = cfg || getCfg();
        const z0 = Number.isFinite(Number(c.sootNoseZ)) ? Number(c.sootNoseZ) : -0.05;
        const z1 = Number.isFinite(Number(c.sootTailZ)) ? Number(c.sootTailZ) : -0.48;
        const zz = Number(z);
        if (!Number.isFinite(zz)) return 0;
        if (zz >= z0) return 0;
        if (zz <= z1) return 1;
        const span = z0 - z1;
        if (span <= 1e-6) return zz <= z1 ? 1 : 0;
        const u = (z0 - zz) / span;
        return u * u;
    }

    function isFlightAnimActive() {
        if (typeof GameContext !== 'undefined') {
            if (GameContext.isAnimating && GameContext.isAnimating()) return true;
            if (GameContext.isReplayMode && GameContext.isReplayMode()) return true;
        }
        return !!(typeof window !== 'undefined' && window.replayMode);
    }

    function sampleHpTrack(id, u, fallback) {
        const fb = Number(fallback);
        if (u == null || typeof battleLog === 'undefined' || !Array.isArray(battleLog) || !battleLog.length) {
            return Number.isFinite(fb) ? fb : 100;
        }
        const stepsPerTurn = (typeof CONFIG !== 'undefined' && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
        let tIdx = Math.floor(u);
        let frac = u - tIdx;
        if (tIdx >= battleLog.length) {
            tIdx = battleLog.length - 1;
            frac = 1;
        }
        tIdx = Math.max(0, tIdx);
        const stepIdx = Math.min(stepsPerTurn, Math.floor(Math.max(0, frac) * stepsPerTurn));
        const log = battleLog[tIdx];
        if (log && log.hpTrack && Array.isArray(log.hpTrack[id]) && log.hpTrack[id].length) {
            const hp = Number(log.hpTrack[id][Math.min(log.hpTrack[id].length - 1, stepIdx)]);
            if (Number.isFinite(hp)) return hp;
        }
        return Number.isFinite(fb) ? fb : 100;
    }

    function timelineCursor() {
        if (typeof battleLog === 'undefined' || !Array.isArray(battleLog) || !battleLog.length) return null;
        if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) {
            const val = Number(GameContext.state && GameContext.state.virtualReplayTime) || 1.0;
            return Math.max(0, Math.min(battleLog.length, val - 1.0));
        }
        if (typeof GameContext !== 'undefined' && GameContext.isAnimating && GameContext.isAnimating()) {
            const prog = Math.max(0, Math.min(1, Number(GameContext.state && GameContext.state.animProgress) || 0));
            return (battleLog.length - 1) + prog;
        }
        return battleLog.length;
    }

    /** HP that drives soot / embers / wake tint. Combat/replay uses hpTrack; planning uses team.hp. */
    function visualHp(id, team) {
        const live = Number(team && team.hp);
        const fallback = Number.isFinite(live) ? live : 100;
        if (isFlightAnimActive()) return sampleHpTrack(id, timelineCursor(), fallback);
        return fallback;
    }

    function ensureTextures() {
        if (typeof THREE === 'undefined' || typeof document === 'undefined') return;
        if (!smokeTex) {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
            g.addColorStop(0.0, 'rgba(210,210,210,0.55)');
            g.addColorStop(0.4, 'rgba(160,160,160,0.28)');
            g.addColorStop(0.75, 'rgba(120,120,120,0.10)');
            g.addColorStop(1.0, 'rgba(100,100,100,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 64, 64);
            smokeTex = new THREE.CanvasTexture(canvas);
            smokeTex.needsUpdate = true;
        }
        if (!emberTex) {
            const canvas = document.createElement('canvas');
            canvas.width = 16;
            canvas.height = 48;
            const ctx = canvas.getContext('2d');
            const g = ctx.createRadialGradient(8, 8, 0, 8, 10, 7);
            g.addColorStop(0.0, 'rgba(255,248,210,1)');
            g.addColorStop(0.35, 'rgba(255,160,40,0.9)');
            g.addColorStop(1.0, 'rgba(255,160,40,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 16, 20);
            const t = ctx.createLinearGradient(8, 6, 8, 48);
            t.addColorStop(0.0, 'rgba(255,140,30,0.85)');
            t.addColorStop(0.45, 'rgba(220,70,10,0.35)');
            t.addColorStop(1.0, 'rgba(80,20,0,0)');
            ctx.fillStyle = t;
            ctx.fillRect(4, 8, 8, 40);
            emberTex = new THREE.CanvasTexture(canvas);
            emberTex.needsUpdate = true;
        }
    }

    function makeSprite(tex, color, additive) {
        const mat = new THREE.MeshBasicMaterial({
            map: tex,
            color: color,
            transparent: true,
            opacity: 0,
            blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: false
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 6;
        mesh.visible = false;
        mesh.name = 'damageVfxSprite';
        return mesh;
    }

    function ensureFx(team) {
        if (!team || !team.wrapper || typeof THREE === 'undefined') return null;
        let fx = team.wrapper.userData.damageVfx;
        if (fx && fx.embers && fx.embers.length === EMBER_LOCAL.length
            && fx.smokes && fx.smokes.length === SMOKE_LOCAL.length) return fx;
        if (fx && fx.group && fx.group.parent) fx.group.parent.remove(fx.group);
        team.wrapper.userData.damageVfx = null;
        ensureTextures();
        const group = new THREE.Group();
        group.name = 'damageVfxGroup';
        const embers = [];
        for (let i = 0; i < EMBER_LOCAL.length; i++) {
            const m = makeSprite(emberTex, 0xffaa44, true);
            m.position.set(EMBER_LOCAL[i][0], EMBER_LOCAL[i][1], EMBER_LOCAL[i][2]);
            m.userData.phase = i * 1.37;
            group.add(m);
            embers.push(m);
        }
        const smokes = [];
        for (let i = 0; i < SMOKE_LOCAL.length; i++) {
            const m = makeSprite(smokeTex, 0xa8a8a8, false);
            m.position.set(SMOKE_LOCAL[i][0], SMOKE_LOCAL[i][1], SMOKE_LOCAL[i][2]);
            m.userData.phase = i * 0.91;
            group.add(m);
            smokes.push(m);
        }
        team.wrapper.add(group);
        fx = { group, embers, smokes };
        team.wrapper.userData.damageVfx = fx;
        return fx;
    }

    function hideFx(fx) {
        if (!fx) return;
        if (fx.embers) fx.embers.forEach((m) => { m.visible = false; });
        if (fx.smokes) fx.smokes.forEach((m) => { m.visible = false; });
    }

    function eachMaterial(mesh, fn) {
        if (!mesh || !mesh.material) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (let i = 0; i < mats.length; i++) {
            if (mats[i]) fn(mats[i]);
        }
    }

    function cloneSootGeometry(mesh) {
        if (!mesh || !mesh.geometry || mesh.userData.sootGeoCloned) return mesh && mesh.geometry;
        mesh.geometry = mesh.geometry.clone();
        mesh.userData.sootGeoCloned = true;
        return mesh.geometry;
    }

    function ensureColorAttr(mesh) {
        const geo = cloneSootGeometry(mesh);
        if (!geo || !geo.attributes || !geo.attributes.position) return null;
        let attr = geo.attributes.color;
        if (!attr) {
            const pos = geo.attributes.position;
            const n = pos.count != null ? pos.count : Math.floor(pos.array.length / 3);
            const arr = new Float32Array(n * 3);
            for (let i = 0; i < arr.length; i++) arr[i] = 1;
            if (typeof THREE !== 'undefined' && THREE.BufferAttribute) {
                geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
            } else {
                geo.attributes.color = { array: arr, itemSize: 3, count: n, needsUpdate: true };
            }
            attr = geo.attributes.color;
            eachMaterial(mesh, (mat) => {
                if (mat.vertexColors !== undefined) mat.vertexColors = true;
                mat.needsUpdate = true;
            });
        }
        if (!mesh.userData.origVertexColor) {
            mesh.userData.origVertexColor = attr.array.slice ? attr.array.slice() : Array.from(attr.array);
        }
        return attr;
    }

    function restoreVertexColors(mesh) {
        const geo = mesh && mesh.geometry;
        const attr = geo && geo.attributes && geo.attributes.color;
        const src = mesh && mesh.userData && mesh.userData.origVertexColor;
        if (!attr || !attr.array || !src) return;
        const n = Math.min(attr.array.length, src.length);
        for (let i = 0; i < n; i++) attr.array[i] = src[i];
        attr.needsUpdate = true;
    }

    function applyTailVertexSoot(mesh, tailMul, cfg, wrapper) {
        const attr = ensureColorAttr(mesh);
        const pos = mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.position;
        const src = mesh && mesh.userData && mesh.userData.origVertexColor;
        if (!attr || !attr.array || !pos || !src) return;
        const item = attr.itemSize || 3;
        const pItem = pos.itemSize || 3;
        const count = attr.count != null ? attr.count : Math.floor(attr.array.length / item);
        const peak = Number.isFinite(Number(tailMul)) ? Number(tailMul) : 0.22;
        const maxX = Number.isFinite(Number(cfg.sootMaxAbsX)) ? Number(cfg.sootMaxAbsX) : 0.20;
        const useWrap = !!(wrapper && _sootV && _sootInv && mesh.localToWorld);
        if (useWrap) {
            if (wrapper.updateWorldMatrix) wrapper.updateWorldMatrix(true, false);
            if (mesh.updateWorldMatrix) mesh.updateWorldMatrix(true, false);
            _sootInv.copy(wrapper.matrixWorld).invert();
        }
        for (let i = 0; i < count; i++) {
            let z = pos.array[i * pItem + 2];
            let xAbs = Math.abs(pos.array[i * pItem]);
            if (useWrap) {
                _sootV.set(pos.array[i * pItem], pos.array[i * pItem + 1], pos.array[i * pItem + 2]);
                mesh.localToWorld(_sootV);
                _sootV.applyMatrix4(_sootInv);
                z = _sootV.z;
                xAbs = Math.abs(_sootV.x);
            }
            const f = (xAbs > maxX) ? 0 : sootFactorAtZ(z, cfg);
            const m = 1 - f * (1 - peak);
            const o = i * item;
            attr.array[o] = burnChannel(src[o], m);
            attr.array[o + 1] = burnChannel(src[o + 1], m);
            attr.array[o + 2] = burnChannel(src[o + 2], m);
        }
        attr.needsUpdate = true;
    }

    function scaleVertexColors(mesh, mul) {
        const attr = ensureColorAttr(mesh);
        const src = mesh && mesh.userData && mesh.userData.origVertexColor;
        if (!attr || !attr.array || !src) return false;
        const item = attr.itemSize || 3;
        const count = attr.count != null ? attr.count : Math.floor(attr.array.length / item);
        for (let i = 0; i < count; i++) {
            const o = i * item;
            attr.array[o] = src[o] * mul;
            attr.array[o + 1] = src[o + 1] * mul;
            attr.array[o + 2] = src[o + 2] * mul;
        }
        attr.needsUpdate = true;
        return true;
    }

    function applySoot(wrapper, mul) {
        if (!wrapper) return;
        const cfg = getCfg();
        const deadMul = Number(cfg.deadMul) || 0.15;
        const mode = (mul >= 0.999) ? 'clean' : (mul <= deadMul + 0.001 ? 'wreck' : 'tail');
        const sig = mode + ':' + mul;
        if (wrapper.userData.damageLookSig === sig) return;
        wrapper.userData.damageLookSig = sig;
        wrapper.userData.damageLookMul = mul;
        const skipGroup = wrapper.userData.damageVfx && wrapper.userData.damageVfx.group;
        const exhaust = wrapper.userData.exhaust && wrapper.userData.exhaust.group;
        const vMul = mul >= 0.999 ? 1 : (Number(cfg.sootVertexMul) || 0.62);
        wrapper.traverse((c) => {
            if (!c.isMesh || c.isAAA_V3) return;
            if (skipGroup && (c === skipGroup || (c.parent && (c.parent === skipGroup || (c.parent.parent === skipGroup))))) return;
            if (exhaust && (c === exhaust || c.parent === exhaust)) return;
            if (c.name && /damageVfx|condensation/i.test(c.name || '')) return;

            eachMaterial(c, (mat) => {
                if (!mat.color) return;
                if (c.userData.origColor === undefined) c.userData.origColor = mat.color.getHex();
                const orig = new THREE.Color(c.userData.origColor);
                if (mode === 'wreck') {
                    mat.color.setRGB(
                        burnChannel(orig.r, mul),
                        burnChannel(orig.g, mul),
                        burnChannel(orig.b, mul)
                    );
                } else {
                    // Tail soot uses vertex colors only — keep nose/canopy/wings team albedo.
                    mat.color.copy(orig);
                }
                if (typeof mat.roughness === 'number') {
                    if (c.userData.origRoughness == null) c.userData.origRoughness = mat.roughness;
                    mat.roughness = mode === 'wreck'
                        ? Math.max(c.userData.origRoughness, 0.86)
                        : c.userData.origRoughness;
                }
                if (typeof mat.metalness === 'number') {
                    if (c.userData.origMetalness == null) c.userData.origMetalness = mat.metalness;
                    mat.metalness = mode === 'wreck'
                        ? c.userData.origMetalness * 0.15
                        : c.userData.origMetalness;
                }
                if (mat.emissive && mat.emissive.setRGB && mode === 'wreck') {
                    mat.emissive.setRGB(0, 0, 0);
                }
            });

            if (mode === 'tail') {
                applyTailVertexSoot(c, mul, cfg, wrapper);
            } else if (mode === 'wreck') {
                scaleVertexColors(c, vMul);
            } else {
                restoreVertexColors(c);
            }
        });
    }

    function billboardLocal(mesh, wrapper) {
        if (!mesh || !wrapper || typeof camera === 'undefined' || !camera || !_invQ || !_camQ) return;
        _camQ.copy(camera.quaternion);
        _invQ.copy(wrapper.quaternion).invert();
        mesh.quaternion.copy(_invQ).multiply(_camQ);
    }

    function updateDamageVfx() {
        if (typeof teams === 'undefined' || typeof THREE === 'undefined') return;
        const ids = (typeof GameContext !== 'undefined' && GameContext.getActiveMatchIds)
            ? GameContext.getActiveMatchIds()
            : ['red', 'blue'];
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
        const inFlight = isFlightAnimActive();
        const smokeCfg = getCfg();

        for (let n = 0; n < ids.length; n++) {
            const id = ids[n];
            const team = teams[id];
            if (!team || !team.wrapper) continue;
            if (team.matchActive === false || team.wrapper.visible === false) {
                hideFx(team.wrapper.userData.damageVfx);
                continue;
            }

            const hp = visualHp(id, team);
            const b = band(hp);
            applySoot(team.wrapper, sootMul(hp));

            const fx = ensureFx(team);
            if (!fx) continue;

            const showEmbers = b === 'heavy';
            for (let i = 0; i < fx.embers.length; i++) {
                const m = fx.embers[i];
                if (!showEmbers) {
                    m.visible = false;
                    continue;
                }
                const home = EMBER_LOCAL[i] || EMBER_LOCAL[0];
                const phase = m.userData.phase || 0;
                // Brief trailing sparks from the charred nozzle, drifting aft with airflow.
                const pulse = Math.sin(now * 14.0 + phase * 4.2);
                const gate = (Math.sin(now * 5.1 + phase * 1.7) * 0.5 + 0.5);
                const on = gate > 0.58 && pulse > 0.08;
                m.visible = on;
                if (!on) continue;
                const trail = ((now * 3.4 + phase * 0.37) % 2.15);
                m.position.set(
                    home[0] + 0.018 * Math.sin(now * 9.0 + phase),
                    home[1] + 0.012 * Math.cos(now * 7.2 + phase),
                    home[2] - trail
                );
                const hot = Math.max(0, pulse);
                m.scale.set(0.038 + 0.028 * hot, 0.055 + 0.05 * hot, 1);
                m.material.opacity = 0.32 + 0.5 * hot;
                billboardLocal(m, team.wrapper);
            }

            // Planning leak-smoke (combat/replay already plays log puffs at the same density).
            const leak = !inFlight && (b === 'medium' || b === 'heavy');
            for (let i = 0; i < fx.smokes.length; i++) {
                const m = fx.smokes[i];
                if (!leak) {
                    m.visible = false;
                    continue;
                }
                const phase = m.userData.phase || 0;
                const wobble = 0.5 + 0.5 * Math.sin(now * 1.6 + phase);
                m.visible = true;
                const aft = i / Math.max(1, fx.smokes.length - 1);
                const s = (1.05 + 0.85 * aft) * (1.2 + 0.35 * wobble);
                m.scale.set(s, s, 1);
                m.material.opacity = smokeCfg.smokeOpacity * (1.05 - 0.35 * aft) * (0.85 + 0.2 * wobble);
                billboardLocal(m, team.wrapper);
            }
        }
    }

    function warmup(teamsMap) {
        ensureTextures();
        const tMap = teamsMap || (typeof teams !== 'undefined' ? teams : null);
        const meshes = [];
        if (tMap) {
            const ids = Object.keys(tMap);
            for (let i = 0; i < ids.length; i++) {
                const team = tMap[ids[i]];
                if (!team || !team.wrapper) continue;
                const fx = ensureFx(team);
                if (fx && i === 0) {
                    if (fx.embers && fx.embers[0]) meshes.push(fx.embers[0]);
                    if (fx.smokes && fx.smokes[0]) meshes.push(fx.smokes[0]);
                }
                hideFx(fx);
                // Pre-clone geometry & attach white COLOR_0 vertex attribute at boot so
                // heavy damage / wreck transitions never clone 3.77 MB GLBs or recompile PBR shaders mid-combat.
                const skipGroup = fx && fx.group;
                const exhaust = team.wrapper.userData && team.wrapper.userData.exhaust && team.wrapper.userData.exhaust.group;
                team.wrapper.traverse((c) => {
                    if (!c.isMesh || c.isAAA_V3) return;
                    if (skipGroup && (c === skipGroup || (c.parent && (c.parent === skipGroup || (c.parent.parent === skipGroup))))) return;
                    if (exhaust && (c === exhaust || c.parent === exhaust)) return;
                    if (c.name && /damageVfx|condensation/i.test(c.name || '')) return;
                    ensureColorAttr(c);
                    restoreVertexColors(c);
                });
                team.wrapper.userData.damageLookSig = 'clean:1';
                team.wrapper.userData.damageLookMul = 1;
            }
        }
        return {
            textures: [smokeTex, emberTex].filter(Boolean),
            meshes
        };
    }

    return {
        getCfg,
        band,
        sootMul,
        sootFactorAtZ,
        burnChannel,
        wakeHex,
        smokeParams,
        visualHp,
        sampleHpTrack,
        updateDamageVfx,
        warmup
    };
});
