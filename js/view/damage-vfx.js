// ============================================================================
// damage-vfx.js — living-aircraft heavy/medium damage look
// Heavy smoke matches medium density; soot + sporadic embers + gray wake are heavy-only.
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
        sootAsh: 0.4,
        sootCharcoal: 0.12,
        deadMul: 0.15,
        wakeGray: 0x6f6a64,
        wakeOpacity: 0.96,
        wakeWidthMul: 3.2,
        abScaleMul: 0.28,
        smokeEvery: 10,
        smokeScale: 0.5,
        smokeOpacity: 0.24
    };

    const EMBER_LOCAL = [
        [0.07, 0.04, 0.14],
        [-0.08, 0.03, 0.06],
        [0.12, -0.02, -0.05],
        [-0.11, -0.01, -0.10],
        [0.03, 0.07, -0.20],
        [-0.04, -0.06, 0.22],
        [0.15, 0.02, -0.24],
        [-0.14, 0.05, -0.14]
    ];

    const SMOKE_LOCAL = [
        [0.05, 0.08, -0.78],
        [-0.06, 0.10, -1.05],
        [0.08, 0.14, -1.32],
        [-0.07, 0.12, -1.58],
        [0.02, 0.18, -1.82]
    ];

    let smokeTex = null;
    let emberTex = null;
    const _invQ = (typeof THREE !== 'undefined') ? new THREE.Quaternion() : null;
    const _camQ = (typeof THREE !== 'undefined') ? new THREE.Quaternion() : null;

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
            opacity: c.smokeOpacity
        };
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
            canvas.width = 32;
            canvas.height = 32;
            const ctx = canvas.getContext('2d');
            const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
            g.addColorStop(0.0, 'rgba(255,240,180,1)');
            g.addColorStop(0.25, 'rgba(255,150,40,0.95)');
            g.addColorStop(0.55, 'rgba(220,60,10,0.45)');
            g.addColorStop(1.0, 'rgba(80,10,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 32, 32);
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
        if (fx) return fx;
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

    function scaleVertexColors(mesh, mul) {
        const geo = mesh && mesh.geometry;
        const attr = geo && geo.attributes && geo.attributes.color;
        if (!attr || !attr.array) return false;
        if (!mesh.userData.origVertexColor) {
            mesh.userData.origVertexColor = attr.array.slice ? attr.array.slice() : Array.from(attr.array);
        }
        const src = mesh.userData.origVertexColor;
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
        const prev = wrapper.userData.damageLookMul;
        if (prev === mul) return;
        wrapper.userData.damageLookMul = mul;
        const cfg = getCfg();
        const skipGroup = wrapper.userData.damageVfx && wrapper.userData.damageVfx.group;
        const exhaust = wrapper.userData.exhaust && wrapper.userData.exhaust.group;
        const vMul = mul >= 0.999 ? 1 : (Number(cfg.sootVertexMul) || 0.62);
        wrapper.traverse((c) => {
            if (!c.isMesh || c.isAAA_V3) return;
            if (skipGroup && (c === skipGroup || (c.parent && (c.parent === skipGroup || (c.parent.parent === skipGroup))))) return;
            if (exhaust && (c === exhaust || c.parent === exhaust)) return;
            if (c.name && /damageVfx|condensation/i.test(c.name || '')) return;
            scaleVertexColors(c, vMul);
            eachMaterial(c, (mat) => {
                if (!mat.color) return;
                if (c.userData.origColor === undefined) c.userData.origColor = mat.color.getHex();
                const orig = new THREE.Color(c.userData.origColor);
                // Always tint albedo so maps AND COLOR_0 read as burned, not clean team paint.
                mat.color.setRGB(
                    burnChannel(orig.r, mul),
                    burnChannel(orig.g, mul),
                    burnChannel(orig.b, mul)
                );
                mat.needsUpdate = true;
                if (typeof mat.roughness === 'number') {
                    if (c.userData.origRoughness == null) c.userData.origRoughness = mat.roughness;
                    mat.roughness = mul < 1 ? Math.max(c.userData.origRoughness, 0.86) : c.userData.origRoughness;
                }
                if (typeof mat.metalness === 'number') {
                    if (c.userData.origMetalness == null) c.userData.origMetalness = mat.metalness;
                    mat.metalness = mul < 1 ? c.userData.origMetalness * 0.15 : c.userData.origMetalness;
                }
                if (mat.emissive && mat.emissive.setRGB) {
                    if (mul < 1) mat.emissive.setRGB(0, 0, 0);
                }
            });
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
                const phase = m.userData.phase || 0;
                // Sporadic: ~1/3 of embers lit, the rest flicker in/out. Never a solid fireball.
                const pulse = Math.sin(now * 11.0 + phase * 3.1);
                const gate = (Math.sin(now * 3.4 + phase) * 0.5 + 0.5);
                const always = (i % 3 === 0);
                const on = always ? (pulse > -0.35) : (gate > 0.62 && pulse > 0.15);
                m.visible = on;
                if (!on) continue;
                const s = 0.10 + 0.08 * (0.55 + 0.45 * pulse);
                m.scale.set(s, s, 1);
                m.material.opacity = always ? (0.55 + 0.35 * Math.max(0, pulse)) : (0.35 + 0.45 * Math.max(0, pulse));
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
                const s = 1.55 + 0.45 * wobble + 0.22 * i;
                m.scale.set(s, s, 1);
                m.material.opacity = smokeCfg.smokeOpacity * (0.85 + 0.2 * wobble);
                billboardLocal(m, team.wrapper);
            }
        }
    }

    return {
        getCfg,
        band,
        sootMul,
        burnChannel,
        wakeHex,
        smokeParams,
        visualHp,
        sampleHpTrack,
        updateDamageVfx
    };
});
