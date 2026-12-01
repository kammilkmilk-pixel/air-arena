// ============================================================================
// flare-vfx.js — heat-flare pellet look (visual only)
// Spawn small, grow + feather over ~1 turn, color yellow → orange → brown.
// ============================================================================
(function initAirArenaFlareVfx(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.AirArenaFlareVfx = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const DEFAULT_CFG = {
        spawnScale: 0.16,
        growScale: 1.45,
        emberScale: 1.85,
        growSteps: 100,
        colors: [0xffff00, 0xff8800, 0x886655],
        opacities: [1.0, 0.82, 0.36]
    };

    function getCfg() {
        const vis = (typeof CONFIG !== 'undefined' && CONFIG.visuals && CONFIG.visuals.flare)
            ? CONFIG.visuals.flare
            : {};
        const wvis = (typeof CONFIG !== 'undefined' && CONFIG.weapons && CONFIG.weapons.flare
            && CONFIG.weapons.flare.visual)
            ? CONFIG.weapons.flare.visual
            : {};
        return Object.assign({}, DEFAULT_CFG, wvis, vis);
    }

    function stepsPerTurn() {
        if (typeof CONFIG !== 'undefined' && CONFIG && typeof CONFIG.getStepsPerTurn === 'function') {
            const n = Number(CONFIG.getStepsPerTurn());
            if (Number.isFinite(n) && n > 0) return n;
        }
        const n = (typeof CONFIG !== 'undefined' && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn));
        return Number.isFinite(n) && n > 0 ? n : 100;
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function lerpHex(a, b, t) {
        t = Math.max(0, Math.min(1, t));
        const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
        const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
        const r = Math.round(lerp(ar, br, t));
        const g = Math.round(lerp(ag, bg, t));
        const bl = Math.round(lerp(ab, bb, t));
        return (r << 16) | (g << 8) | bl;
    }

    function smoothstep(t) {
        const u = Math.max(0, Math.min(1, t));
        return u * u * (3 - 2 * u);
    }

    /** Life in combat steps from spawn. Prefer ageSteps; fall back to turn age. */
    function ageStepsOf(flare, spt) {
        if (!flare) return 0;
        if (Number.isFinite(Number(flare.ageSteps))) return Math.max(0, Number(flare.ageSteps));
        const turns = Math.max(0, Number(flare.age) || 0);
        return turns * (spt || stepsPerTurn());
    }

    /**
     * @returns {{ scale: number, color: number, opacity: number, tTurns: number }}
     */
    function look(ageSteps, overrideCfg) {
        const c = overrideCfg ? Object.assign({}, getCfg(), overrideCfg) : getCfg();
        const spt = Number(c.growSteps) > 0 ? Number(c.growSteps) : stepsPerTurn();
        const t = Math.max(0, Number(ageSteps) || 0) / spt;
        const cols = c.colors || DEFAULT_CFG.colors;
        const ops = c.opacities || DEFAULT_CFG.opacities;
        const yellow = cols[0] != null ? cols[0] : 0xffff00;
        const orange = cols[1] != null ? cols[1] : 0xff8800;
        const brown = cols[2] != null ? cols[2] : 0x886655;
        const o0 = ops[0] != null ? ops[0] : 1;
        const o1 = ops[1] != null ? ops[1] : 0.82;
        const o2 = ops[2] != null ? ops[2] : 0.36;
        let scale;
        let color;
        let opacity;
        if (t <= 1) {
            const u = smoothstep(t);
            scale = lerp(c.spawnScale, c.growScale, u);
            color = lerpHex(yellow, orange, t);
            opacity = lerp(o0, o1, t);
        } else {
            const u = smoothstep(Math.min(1, t - 1));
            scale = lerp(c.growScale, c.emberScale, u);
            color = lerpHex(orange, brown, Math.min(1, t - 1));
            opacity = lerp(o1, o2, Math.min(1, t - 1));
        }
        return { scale, color, opacity, tTurns: t };
    }

    function genTexture() {
        if (typeof document === 'undefined') return null;
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        g.addColorStop(0.0, 'rgba(255,255,240,1)');
        g.addColorStop(0.18, 'rgba(255,230,80,0.95)');
        g.addColorStop(0.42, 'rgba(255,140,30,0.55)');
        g.addColorStop(0.72, 'rgba(120,70,40,0.16)');
        g.addColorStop(1.0, 'rgba(40,20,10,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 64, 64);
        if (typeof THREE === 'undefined') return canvas;
        const tex = new THREE.CanvasTexture(canvas);
        tex.needsUpdate = true;
        return tex;
    }

    return {
        DEFAULT_CFG,
        getCfg,
        ageStepsOf,
        look,
        genTexture,
        lerpHex
    };
});
