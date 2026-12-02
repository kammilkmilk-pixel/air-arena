// ============================================================================
// missile-hit-vfx.js — FOX-1 / FOX-2 fuselage impact (visual only)
// Flash + short fireball + sparks + shards + airframe jolt. Camera shake is
// triggered when the victim is the followed seat. Smoke puffs hand off to AAE-47.
// ============================================================================
(function initAirArenaMissileHit(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.AirArenaMissileHit = api;
        root.updateMissileHitVfx = api.updateMissileHitVfx;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    'use strict';

    const DEFAULT_CFG = {
        flashScale: 0.95,
        flashLife: 8,
        fireballScale: 1.4,
        fireballLife: 22,
        sparkCount: 28,
        sparkPower: 0.7,
        sparkLife: 14,
        puffScale: 0.9,
        puffOpacity: 0.3,
        puffLife: 48,
        missileSmokeColor: 0x121316,
        missileSmokeScale: 1.05,
        missileSmokeOpacity: 0.84,
        missileSmokeLife: 64,
        shardCount: 7,
        shardLife: 26,
        joltSteps: 12,
        joltRotAmp: 0.09,
        joltPosAmp: 0.05,
        camAmp: 0.3,
        camMs: 170
    };

    const hitShards = [];
    const hitShardPool = [];
    let glowFlash = null;
    let glowBall = null;
    let glowTex = null;
    let sharedShardGeo = null;

    function ensureShardGeo() {
        if (!sharedShardGeo && typeof THREE !== 'undefined' && THREE.BoxGeometry) {
            sharedShardGeo = new THREE.BoxGeometry(1, 1, 1);
        }
        return sharedShardGeo;
    }

    function ensureGlow() {
        if (typeof THREE === 'undefined' || typeof scene === 'undefined' || !scene) return;
        if (!glowTex && typeof document !== 'undefined') {
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
            g.addColorStop(0.0, 'rgba(255,255,240,1)');
            g.addColorStop(0.18, 'rgba(255,210,80,0.95)');
            g.addColorStop(0.45, 'rgba(255,90,20,0.65)');
            g.addColorStop(1.0, 'rgba(40,0,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 64, 64);
            glowTex = new THREE.CanvasTexture(canvas);
            glowTex.needsUpdate = true;
        }
        if (!glowFlash) {
            const mat = new THREE.MeshBasicMaterial({
                map: glowTex, color: 0xffffff, transparent: true, opacity: 0,
                blending: THREE.AdditiveBlending, depthTest: true, depthWrite: false, side: THREE.DoubleSide
            });
            glowFlash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
            glowFlash.name = 'missileHitFlash';
            glowFlash.visible = false;
            glowFlash.renderOrder = 8;
            scene.add(glowFlash);
        }
        if (!glowBall) {
            const mat = new THREE.MeshBasicMaterial({
                map: glowTex, color: 0xffaa44, transparent: true, opacity: 0,
                blending: THREE.AdditiveBlending, depthTest: true, depthWrite: false, side: THREE.DoubleSide
            });
            glowBall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat.clone());
            glowBall.name = 'missileHitFireball';
            glowBall.visible = false;
            glowBall.renderOrder = 7;
            scene.add(glowBall);
        }
    }

    function billboard(mesh) {
        if (!mesh || typeof camera === 'undefined' || !camera) return;
        mesh.quaternion.copy(camera.quaternion);
    }

    function latestHit() {
        const log = currentLog();
        if (!log || !Array.isArray(log.vfxTriggers)) return null;
        const step = currentTrackIdx();
        let best = null;
        for (let i = 0; i < log.vfxTriggers.length; i++) {
            const t = log.vfxTriggers[i];
            if (!t || t.type !== 'missile_hit') continue;
            const age = step - Number(t.step);
            if (age < 0) continue;
            if (!best || age < best.age) best = { trigger: t, age };
        }
        return best;
    }

    function updateGlow() {
        ensureGlow();
        if (!glowFlash || !glowBall) return;
        const hit = latestHit();
        const c = getCfg();
        if (!hit || !hit.trigger.pos) {
            glowFlash.visible = false;
            glowBall.visible = false;
            return;
        }
        const age = hit.age;
        const pos = hitAnchor(hit.trigger);
        if (!pos) {
            glowFlash.visible = false;
            glowBall.visible = false;
            return;
        }
        const flashU = c.flashLife > 0 ? age / c.flashLife : 1;
        if (flashU < 1) {
            const k = 1 - flashU * flashU;
            glowFlash.visible = true;
            glowFlash.position.set(pos.x, pos.y, pos.z);
            const s = c.flashScale * (0.45 + 0.35 * k);
            glowFlash.scale.set(s, s, 1);
            glowFlash.material.opacity = 0.55 * k;
            billboard(glowFlash);
        } else {
            glowFlash.visible = false;
        }
        const ballU = c.fireballLife > 0 ? age / c.fireballLife : 1;
        if (ballU < 1) {
            const k = 1 - Math.pow(ballU, 1.35);
            glowBall.visible = true;
            glowBall.position.set(pos.x, pos.y + 0.05, pos.z);
            const s = c.fireballScale * (0.7 + 0.55 * ballU);
            glowBall.scale.set(s * 1.05, s * 1.05, 1);
            glowBall.material.opacity = 0.72 * k;
            billboard(glowBall);
        } else {
            glowBall.visible = false;
        }
    }

    function getCfg() {
        const user = (typeof CONFIG !== 'undefined' && CONFIG && CONFIG.visuals && CONFIG.visuals.missileHit)
            ? CONFIG.visuals.missileHit
            : null;
        return user ? Object.assign({}, DEFAULT_CFG, user) : Object.assign({}, DEFAULT_CFG);
    }

    /** Single-pulse envelope: 0 at impact, peak ~0.3 of duration, 0 at end. */
    function joltEnvelope(ageSteps, dur) {
        const d = Math.max(1, Number(dur) || 12);
        const a = Number(ageSteps);
        if (!Number.isFinite(a) || a < 0 || a > d) return 0;
        const u = a / d;
        return Math.sin(u * Math.PI) * (1 - u);
    }

    function clonePos(pos) {
        if (!pos) return pos;
        if (pos.clone) return pos.clone();
        if (typeof THREE !== 'undefined') return new THREE.Vector3(pos.x || 0, pos.y || 0, pos.z || 0);
        return { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 };
    }

    function cloneVec(v) {
        if (!v) return null;
        if (v.clone) return v.clone();
        if (typeof THREE === 'undefined') return { x: v.x || 0, y: v.y || 0, z: v.z || 0 };
        return new THREE.Vector3(v.x || 0, v.y || 0, v.z || 0);
    }

    function currentAnimProgress() {
        if (typeof GameContext === 'undefined') return 1;
        if (GameContext.isReplayMode && GameContext.isReplayMode()) {
            const val = Number(GameContext.state && GameContext.state.virtualReplayTime) || 1;
            return val - Math.floor(val);
        }
        if (GameContext.isAnimating && GameContext.isAnimating()) {
            return Math.max(0, Math.min(1, Number(GameContext.state && GameContext.state.animProgress) || 0));
        }
        return 1;
    }

    function isFlightNow() {
        if (typeof GameContext === 'undefined') return false;
        if (GameContext.isAnimating && GameContext.isAnimating()) return true;
        if (GameContext.isReplayMode && GameContext.isReplayMode()) return true;
        return !!(typeof window !== 'undefined' && window.replayMode);
    }

    /** Victim airframe at the current cursor — not the missile fuse point. */
    function hitAnchor(trigger) {
        const id = trigger && trigger.victimId;
        if (id && typeof getPosAt === 'function') {
            const log = currentLog();
            if (log && log[id] && Array.isArray(log[id].pts) && log[id].pts.length >= 2) {
                return getPosAt(currentAnimProgress(), log[id].pts, log[id].quats);
            }
        }
        if (id && typeof teams !== 'undefined' && teams[id] && teams[id].wrapper && teams[id].wrapper.visible) {
            return teams[id].wrapper.position.clone();
        }
        return clonePos(trigger && trigger.pos);
    }

    /** World-space missile fuse point — stays where the missile detonated as the jet flies on. */
    function missileSmokeAnchor(trigger) {
        if (!trigger) return null;
        if (trigger.missilePos) return clonePos(trigger.missilePos);
        return clonePos(trigger.pos);
    }

    function makeVec(x, y, z) {
        if (typeof THREE !== 'undefined' && THREE.Vector3) return new THREE.Vector3(x, y, z);
        return { x, y, z };
    }

    /**
     * Expand a missile_hit trigger into existing render.js primitives
     * (flash / spark_explosion / puff). Airframe flash/sparks/grey puffs AND
     * missilePos black puffs always emit together — smoke does not replace fire.
     * Fireball glow is updateGlow() on hitAnchor. Does not change damage.
     */
    function expand(trigger) {
        const c = getCfg();
        if (!trigger) return [];
        const step = trigger.step;
        const pos = hitAnchor(trigger);
        if (!pos) return [];
        const rot = Number(trigger.rot) || 0;
        const out = [];
        out.push({ type: 'flash', step, pos: clonePos(pos), rot, scale: c.flashScale, life: c.flashLife });
        out.push({
            type: 'flash',
            step,
            pos: clonePos(pos),
            rot: rot + 1.2,
            scale: c.flashScale * 0.55,
            life: Math.max(4, c.flashLife - 2)
        });
        // No pool `explosion`: that 8×8 atlas billboard is the magenta HUD square.
        // Fireball is the circular glow sprite in updateGlow(), anchored to the victim.
        if (typeof sparkBurstTrigger === 'function') {
            const inc = cloneVec(trigger.incoming);
            if (inc && inc.normalize && inc.lengthSq && inc.lengthSq() > 1e-8) {
                inc.normalize().multiplyScalar(c.sparkPower * 0.55);
            } else if (inc && inc.x != null) {
                inc.x *= c.sparkPower * 0.55;
                inc.y *= c.sparkPower * 0.55;
                inc.z *= c.sparkPower * 0.55;
            }
            const carry = cloneVec(trigger.victimVel);
            out.push(sparkBurstTrigger(step, pos, c.sparkCount, c.sparkPower, {
                fountain: false,
                windForce: 0,
                life: c.sparkLife,
                streak: 0.7,
                bias: inc || undefined,
                carry: carry || undefined
            }));
        }
        const aft = makeVec(0, 0.015, -0.012);
        const up = makeVec(0, 0.02, 0);
        out.push({
            type: 'puff', step, pos: clonePos(pos), rot,
            scale: c.puffScale, opacity: c.puffOpacity, life: c.puffLife, drift: up
        });
        out.push({
            type: 'puff', step, pos: clonePos(pos), rot: rot + 0.8,
            scale: c.puffScale * 1.15, opacity: c.puffOpacity * 0.75, life: c.puffLife + 8, drift: aft
        });

        // Separate dark/black warhead smoke burst at the missile world position at fuse/hit time.
        const mPos = missileSmokeAnchor(trigger);
        if (mPos) {
            let ix = 0, iy = 0, iz = 0;
            if (trigger.incoming) {
                const rx = Number(trigger.incoming.x) || 0;
                const ry = Number(trigger.incoming.y) || 0;
                const rz = Number(trigger.incoming.z) || 0;
                const len = Math.hypot(rx, ry, rz);
                if (len > 1e-8) {
                    ix = rx / len;
                    iy = ry / len;
                    iz = rz / len;
                }
            }
            const smokeColor = c.missileSmokeColor !== undefined ? c.missileSmokeColor : 0x121316;
            const smokeScale = Number(c.missileSmokeScale) > 0 ? Number(c.missileSmokeScale) : 1.05;
            const smokeOpacity = Number(c.missileSmokeOpacity) > 0 ? Number(c.missileSmokeOpacity) : 0.84;
            const smokeLife = Math.max(20, Number(c.missileSmokeLife) || 64);
            const burstLife = Math.max(18, Math.round(smokeLife * 0.45));
            out.push({
                type: 'puff',
                step,
                pos: clonePos(mPos),
                rot: rot + 0.4,
                color: smokeColor,
                scale: smokeScale * 1.18,
                opacity: Math.min(1, smokeOpacity * 1.05),
                life: burstLife,
                drift: makeVec(ix * 0.022, iy * 0.022 + 0.008, iz * 0.022)
            });
            out.push({
                type: 'puff',
                step,
                pos: clonePos(mPos),
                rot: rot + 1.9,
                color: smokeColor,
                scale: smokeScale,
                opacity: smokeOpacity,
                life: smokeLife,
                drift: makeVec(ix * 0.012, iy * 0.012 + 0.012, iz * 0.012)
            });
            out.push({
                type: 'puff',
                step,
                pos: makeVec((mPos.x || 0) - ix * 0.26, (mPos.y || 0) - iy * 0.26 + 0.06, (mPos.z || 0) - iz * 0.26),
                rot: rot + 3.5,
                color: 0x1d1f24,
                scale: smokeScale * 0.86,
                opacity: smokeOpacity * 0.82,
                life: smokeLife + 12,
                drift: makeVec(ix * 0.006, 0.015, iz * 0.006)
            });
        }
        return out;
    }

    function acquireHitShard() {
        let mesh = hitShardPool.pop();
        if (mesh) return mesh;
        const unitGeo = ensureShardGeo();
        mesh = new THREE.Mesh(
            unitGeo || new THREE.BoxGeometry(1, 1, 1),
            new THREE.MeshBasicMaterial({
                color: 0x444444,
                transparent: true,
                opacity: 0.92,
                depthTest: true,
                depthWrite: false
            })
        );
        mesh.name = 'missileHitShard';
        mesh.frustumCulled = true;
        mesh.renderOrder = 3;
        mesh.userData.pooledShard = true;
        mesh.userData.vel = new THREE.Vector3();
        mesh.userData.spin = new THREE.Vector3();
        return mesh;
    }

    function releaseHitShard(m) {
        if (!m) return;
        if (m.parent) m.parent.remove(m);
        else if (typeof scene !== 'undefined' && scene) scene.remove(m);
        m.visible = false;
        if (m.userData) {
            m.userData.life = 0;
            if (m.userData.vel) m.userData.vel.set(0, 0, 0);
            if (m.userData.spin) m.userData.spin.set(0, 0, 0);
        }
        if (m.userData && m.userData.pooledShard) {
            hitShardPool.push(m);
            return;
        }
        if (m.geometry && m.geometry !== sharedShardGeo) m.geometry.dispose();
        if (m.material) m.material.dispose();
    }

    function spawnHitShards(pos, colorHex, wrapper) {
        if (!pos || typeof THREE === 'undefined' || typeof scene === 'undefined') return;
        const c = getCfg();
        const base = (typeof colorHex === 'string') ? new THREE.Color(colorHex) : new THREE.Color(colorHex || 0x444444);
        const n = Math.max(3, Math.min(12, Number(c.shardCount) || 7));
        const unitGeo = ensureShardGeo();
        const local = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
            const sx = 0.03 + Math.random() * 0.04;
            const sy = 0.012 + Math.random() * 0.018;
            const sz = 0.025 + Math.random() * 0.04;
            const mesh = acquireHitShard();
            mesh.material.color.copy(base).offsetHSL(0, 0, (Math.random() - 0.5) * 0.2);
            mesh.material.opacity = 0.92;
            if (unitGeo && mesh.scale && typeof mesh.scale.set === 'function') {
                mesh.scale.set(sx, sy, sz);
            }
            const sxr = (Math.random() - 0.5) * 0.22;
            const syr = (Math.random() - 0.5) * 0.14;
            const szr = (Math.random() - 0.5) * 0.22;
            if (wrapper && wrapper.worldToLocal) {
                local.copy(pos);
                wrapper.worldToLocal(local);
                mesh.position.set(local.x + sxr, local.y + syr, local.z + szr);
                wrapper.add(mesh);
                mesh.userData.vel.set(
                    (Math.random() - 0.5) * 0.035,
                    0.008 + Math.random() * 0.02,
                    (Math.random() - 0.5) * 0.035
                );
            } else {
                mesh.position.set(pos.x + sxr, pos.y + syr, pos.z + szr);
                scene.add(mesh);
                mesh.userData.vel.set(
                    (Math.random() - 0.5) * 0.16,
                    0.04 + Math.random() * 0.1,
                    (Math.random() - 0.5) * 0.16
                );
            }
            mesh.userData.spin.set(
                (Math.random() - 0.5) * 0.28,
                (Math.random() - 0.5) * 0.28,
                (Math.random() - 0.5) * 0.28
            );
            mesh.userData.life = c.shardLife;
            mesh.userData.maxLife = c.shardLife;
            mesh.visible = true;
            hitShards.push(mesh);
        }
    }

    function clearHitShards() {
        for (let i = hitShards.length - 1; i >= 0; i--) {
            releaseHitShard(hitShards[i]);
            hitShards.splice(i, 1);
        }
    }

    function updateHitShards() {
        for (let i = hitShards.length - 1; i >= 0; i--) {
            const m = hitShards[i];
            if (!m) {
                hitShards.splice(i, 1);
                continue;
            }
            m.userData.life -= 1;
            if (m.userData.life <= 0) {
                releaseHitShard(m);
                hitShards.splice(i, 1);
                continue;
            }
            if (m.userData.vel) m.position.add(m.userData.vel);
            if (m.userData.spin) {
                m.rotation.x += m.userData.spin.x;
                m.rotation.y += m.userData.spin.y;
                m.rotation.z += m.userData.spin.z;
            }
            if (m.material && m.userData.maxLife) {
                m.material.opacity = Math.max(0, m.userData.life / m.userData.maxLife);
            }
        }
    }

    function currentTrackIdx() {
        const spt = (typeof CONFIG !== 'undefined' && CONFIG.rules && Number(CONFIG.rules.stepsPerTurn)) || 100;
        if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) {
            const val = Number(GameContext.state && GameContext.state.virtualReplayTime) || 1.0;
            const prog = val - Math.floor(val);
            return Math.min(spt, Math.floor(Math.max(0, prog) * spt));
        }
        if (typeof GameContext !== 'undefined' && GameContext.isAnimating && GameContext.isAnimating()) {
            const prog = Math.max(0, Math.min(1, Number(GameContext.state && GameContext.state.animProgress) || 0));
            return Math.min(spt, Math.floor(prog * spt));
        }
        return spt;
    }

    function currentLog() {
        if (typeof battleLog === 'undefined' || !Array.isArray(battleLog) || !battleLog.length) return null;
        if (typeof GameContext !== 'undefined' && GameContext.isReplayMode && GameContext.isReplayMode()) {
            const val = Number(GameContext.state && GameContext.state.virtualReplayTime) || 1.0;
            let tIdx = Math.max(0, Math.min(battleLog.length - 1, Math.floor(val) - 1));
            return battleLog[tIdx] || null;
        }
        return battleLog[battleLog.length - 1] || null;
    }

    function hitAgeFor(id) {
        const log = currentLog();
        if (!log || !Array.isArray(log.vfxTriggers)) return null;
        const step = currentTrackIdx();
        let best = null;
        for (let i = 0; i < log.vfxTriggers.length; i++) {
            const t = log.vfxTriggers[i];
            if (!t || t.type !== 'missile_hit' || t.victimId !== id) continue;
            const age = step - Number(t.step);
            if (age >= 0 && (best == null || age < best)) best = age;
        }
        return best;
    }

    const _shook = Object.create(null);
    const _shardSpawned = Object.create(null);

    function noteHit(trigger, ageFrames) {
        if (!trigger || trigger.type !== 'missile_hit') return;
        const c = getCfg();
        const age = Number(ageFrames);
        const key = String(trigger.victimId || '') + ':' + String(trigger.step);
        if (age >= 0 && age <= 1 && !_shook[key]) {
            _shook[key] = 1;
            if (trigger.victimId && typeof window !== 'undefined' && typeof window.triggerViewCameraShake === 'function') {
                window.triggerViewCameraShake(trigger.victimId, c.camAmp, c.camMs);
            }
        }
        if (age >= 0 && age <= 2 && !_shardSpawned[key]) {
            _shardSpawned[key] = 1;
            const team = (typeof teams !== 'undefined' && trigger.victimId) ? teams[trigger.victimId] : null;
            spawnHitShards(
                hitAnchor(trigger),
                (team && team.colorMain) || 0x555555,
                team && team.wrapper
            );
        }
    }

    function applyJolt(team, id) {
        const pivot = team && team.wrapper && team.wrapper.userData && team.wrapper.userData.modelPivot;
        if (!pivot) return;
        const age = hitAgeFor(id);
        const c = getCfg();
        const env = joltEnvelope(age, c.joltSteps);
        if (env <= 0) return;
        const dir = (String(id).length % 2) ? 1 : -1;
        pivot.rotation.z += env * c.joltRotAmp * dir;
        pivot.rotation.x += env * c.joltRotAmp * 0.35 * -dir;
        pivot.position.y += env * c.joltPosAmp;
        pivot.position.x += env * c.joltPosAmp * 0.45 * dir;
    }

    function updateMissileHitVfx() {
        if (!isFlightNow()) {
            clearHitShards();
            if (glowFlash) {
                glowFlash.visible = false;
                glowFlash.scale.set(0.001, 0.001, 0.001);
                if (glowFlash.material) glowFlash.material.opacity = 0;
            }
            if (glowBall) {
                glowBall.visible = false;
                glowBall.scale.set(0.001, 0.001, 0.001);
                if (glowBall.material) glowBall.material.opacity = 0;
            }
            if (typeof window !== 'undefined' && typeof window.hideCombatVfxPools === 'function') {
                window.hideCombatVfxPools();
            }
            return;
        }
        updateGlow();
        updateHitShards();
        if (typeof teams === 'undefined') return;
        const ids = (typeof GameContext !== 'undefined' && GameContext.getActiveMatchIds)
            ? GameContext.getActiveMatchIds()
            : ['red', 'blue'];
        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const team = teams[id];
            if (!team || !team.wrapper) continue;
            applyJolt(team, id);
        }
    }

    function warmup() {
        ensureGlow();
        ensureShardGeo();
        if (glowFlash) glowFlash.visible = false;
        if (glowBall) glowBall.visible = false;
        const warmed = [];
        const n = Math.max(3, Math.min(12, Number(getCfg().shardCount) || 7));
        for (let i = 0; i < n; i++) {
            const shard = acquireHitShard();
            shard.visible = false;
            shard.position.set(0, -9999, 0);
            warmed.push(shard);
            hitShardPool.push(shard);
        }
        return {
            textures: glowTex ? [glowTex] : [],
            meshes: [glowFlash, glowBall].filter(Boolean),
            transientMeshes: warmed
        };
    }

    return {
        getCfg,
        joltEnvelope,
        expand,
        hitAnchor,
        missileSmokeAnchor,
        noteHit,
        spawnHitShards,
        clearHitShards,
        updateMissileHitVfx,
        warmup
    };
});
