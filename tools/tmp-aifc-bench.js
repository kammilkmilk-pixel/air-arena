#!/usr/bin/env node
'use strict';
/**
 * AI Flight-Control retune benchmark (6x 2v2). Measurement-only. Do not commit.
 * Serves working tree on :8084; leaves :8080 alone. Needs dump-ingest :8091.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const MAIN = path.join(__dirname, '..');
const DUMP_ROOT = path.join(__dirname, 'reports', 'dumps');
const AB_ROOT = path.join(__dirname, 'reports', 'ab');
const INGEST_PORT = 8091;
const PORT = 8084;

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.glb': 'model/gltf-binary',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wasm': 'application/wasm'
};

function log(...a) {
    const line = `[aifc ${new Date().toISOString()}] ${a.join(' ')}`;
    console.log(line);
    fs.mkdirSync(AB_ROOT, { recursive: true });
    fs.appendFileSync(path.join(AB_ROOT, 'aifc.log'), line + '\n', 'utf8');
}

function startStatic(root, port) {
    const server = http.createServer((req, res) => {
        try {
            const u = new URL(req.url || '/', 'http://127.0.0.1');
            let rel = decodeURIComponent(u.pathname);
            if (rel === '/' || rel === '') rel = '/index.html';
            const file = path.normalize(path.join(root, rel));
            if (!file.startsWith(path.normalize(root))) {
                res.writeHead(403); res.end('forbidden'); return;
            }
            if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404); res.end('not found'); return;
            }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
            fs.createReadStream(file).pipe(res);
        } catch (err) {
            res.writeHead(500); res.end(String(err && err.message));
        }
    });
    return new Promise((resolve, reject) => {
        server.listen(port, '127.0.0.1', () => resolve(server));
        server.on('error', reject);
    });
}

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
                catch (e) { reject(e); }
            });
        });
        req.on('error', reject);
        req.setTimeout(4000, () => { req.destroy(); reject(new Error('timeout ' + url)); });
    });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function sessionDir(session) { return path.join(DUMP_ROOT, session); }

function buildUrl(session, opts) {
    const q = new URLSearchParams({
        skipSetup: '1', lab: '1', mode: '2v2', arena: opts.arena, map: 'citymap',
        brains: 'test_01', autoExport: '1',
        ingest: `http://127.0.0.1:${INGEST_PORT}/dump`,
        batch: String(opts.n), batchIndex: '1', session, batchFast: '1',
        spawnFormation: 'cross', spawnFacing: 'tangent'
    });
    if (opts.loadout && opts.loadout !== 'standard') q.set('loadout', opts.loadout);
    return `http://127.0.0.1:${PORT}/?${q.toString()}`;
}

async function waitForDumps(session, n, timeoutSec) {
    const deadline = Date.now() + timeoutSec * 1000;
    let last = 0;
    while (Date.now() < deadline) {
        try {
            const st = await fetchJson(`http://127.0.0.1:${INGEST_PORT}/status?session=${encodeURIComponent(session)}`);
            const count = Number(st.count || 0);
            if (count !== last) { last = count; log(`received ${count}/${n} session=${session}`); }
            if (count >= n) return st;
        } catch (_) { /* ingest blip */ }
        await sleep(2000);
    }
    throw new Error(`timeout waiting for ${n} dumps (session ${session})`);
}

function moveSession(session, dest) {
    const src = sessionDir(session);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!fs.existsSync(src)) throw new Error('no dumps at ' + src);
    fs.renameSync(src, dest);
    const files = fs.readdirSync(dest).filter((f) => f.endsWith('.json'));
    log(`moved ${files.length} dumps -> ${dest}`);
    return files.map((f) => path.join(dest, f));
}

function analyzeDump(filePath) {
    const j = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const units = j.units || {};
    const roster = j.rosterSummary || [];
    const out = {
        file: path.basename(filePath),
        turn: Number(j.turn) || 0,
        arena: j.arenaMode || '',
        winner: j.winner || null,
        endReason: j.endReason || null,
        timeout: j.endReason === 'turn_limit',
        combatDeaths: roster.filter((r) => r && r.isDestroyed && r.deathCause === 'combat').length,
        destroyed: roster.filter((r) => r && r.isDestroyed).length,
        gunQ: 0, mslQ: 0, rocketQ: 0, rocketVt: 0, rocketImpact: 0, bombQ: 0,
        gunHitSteps: 0, gunHp: 0,
        dmgGun: 0, dmgFox1: 0, dmgFox2: 0, dmgRocket: 0, dmgBomb: 0,
        combatKills: 0, killsGun: 0, killsF1: 0, killsF2: 0,
        shotF1: 0, shotF2: 0, hitF1: 0, hitF2: 0,
        shotF1Front: 0, hitF1Front: 0, shotF1Rear: 0, hitF1Rear: 0,
        fox1Why: {}, fox2Why: {},
        rocketShots: 0, rocketHits: 0,
        gunAttackTurns: 0, gunHoldTurns: 0,
        killedBy: {}
    };
    const bump = (map, k) => { map[k] = (map[k] || 0) + 1; };
    for (const id of Object.keys(units)) {
        const u = units[id];
        if (!u) continue;
        const wc = u.weaponCounters || {};
        out.gunQ += Number(wc.gunQ) || 0;
        out.mslQ += Number(wc.mslQ) || 0;
        out.rocketQ += Number(wc.rocketQ) || 0;
        out.rocketVt += Number(wc.rocketVt) || 0;
        out.rocketImpact += Number(wc.rocketImpact) || 0;
        out.bombQ += Number(wc.bombQ) || 0;
        out.gunHitSteps += Number(wc.gunHitSteps) || Number(u.gunHitSteps) || 0;
        const dmg = (wc.damageDealtByWeapon || u.damageDealtByWeapon || {});
        out.dmgGun += Number(dmg.gun) || 0;
        out.dmgFox1 += Number(dmg.fox1) || 0;
        out.dmgFox2 += Number(dmg.fox2) || 0;
        out.dmgRocket += Number(dmg.rocket) || 0;
        out.dmgBomb += Number(dmg.bomb) || 0;
        out.combatKills += Number(u.combatKills) || 0;
        out.killsGun += Number(u.combatKillsGun != null ? u.combatKillsGun : wc.killsGun) || 0;
        out.killsF1 += Number(u.combatKillsFox1 != null ? u.combatKillsFox1 : wc.killsFox1) || 0;
        out.killsF2 += Number(u.combatKillsFox2 != null ? u.combatKillsFox2 : wc.killsFox2) || 0;
        const shots = Array.isArray(u.missileShots) ? u.missileShots : [];
        for (const s of shots) {
            if (!s) continue;
            const hit = s.outcome === 'hit' || s.why === 'hit';
            if (s.type === 'fox1') {
                out.shotF1 += 1;
                if (hit) out.hitF1 += 1;
                if (s.aspect === 'front') {
                    out.shotF1Front += 1;
                    if (hit) out.hitF1Front += 1;
                } else {
                    out.shotF1Rear += 1;
                    if (hit) out.hitF1Rear += 1;
                }
                if (s.why) bump(out.fox1Why, s.why);
            } else {
                out.shotF2 += 1;
                if (hit) out.hitF2 += 1;
                if (s.why) bump(out.fox2Why, s.why);
            }
        }
        const rks = Array.isArray(u.rocketShots) ? u.rocketShots : [];
        out.rocketShots += rks.length;
        out.rocketHits += rks.filter((r) => r && r.hit).length;
        const tlogs = Array.isArray(u.turnLogs) ? u.turnLogs : (Array.isArray(u.turns) ? u.turns : []);
        for (const tl of tlogs) {
            if (!tl) continue;
            const st = tl.aiState || tl.state || '';
            const rsn = String(tl.aiReason || tl.reason || '');
            if (st === 'gunAttack' || st === 'hybridPress' || st === 'hybridBlitz') {
                if (st === 'gunAttack') out.gunAttackTurns += 1;
                if (rsn.includes('hold gun: boresight miss')) out.gunHoldTurns += 1;
            }
        }
        const kb = u.killedBy;
        const row = roster.find((r) => r && r.id === id);
        if (kb && kb.weapon && row && row.deathCause === 'combat') bump(out.killedBy, kb.weapon);
    }
    out.gunHp = Number(out.dmgGun.toFixed(2));
    return out;
}

function summarizeSeries(id, loadout, arena, rows) {
    const n = rows.length;
    const sum = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const mergeMaps = (key) => {
        const m = {};
        rows.forEach((r) => {
            const src = r[key] || {};
            Object.keys(src).forEach((k) => { m[k] = (m[k] || 0) + src[k]; });
        });
        return m;
    };
    return {
        id, loadout, arena, n,
        avgTurn: n ? Number((sum('turn') / n).toFixed(1)) : 0,
        timeouts: rows.filter((r) => r.timeout).length,
        eliminations: rows.filter((r) => r.endReason === 'elimination').length,
        combatKills: sum('combatKills'),
        killsGun: sum('killsGun'),
        killsF1: sum('killsF1'),
        killsF2: sum('killsF2'),
        gunQ: sum('gunQ'),
        gunHitSteps: sum('gunHitSteps'),
        gunHp: Number(sum('gunHp').toFixed(2)),
        gunAttackTurns: sum('gunAttackTurns'),
        gunHoldTurns: sum('gunHoldTurns'),
        mslQ: sum('mslQ'),
        shotF1: sum('shotF1'), hitF1: sum('hitF1'),
        shotF1Front: sum('shotF1Front'), hitF1Front: sum('hitF1Front'),
        shotF1Rear: sum('shotF1Rear'), hitF1Rear: sum('hitF1Rear'),
        shotF2: sum('shotF2'), hitF2: sum('hitF2'),
        fox1Why: mergeMaps('fox1Why'),
        fox2Why: mergeMaps('fox2Why'),
        rocketQ: sum('rocketQ'), rocketVt: sum('rocketVt'), rocketImpact: sum('rocketImpact'),
        rocketShots: sum('rocketShots'), rocketHits: sum('rocketHits'),
        dmgFox1: Number(sum('dmgFox1').toFixed(1)),
        dmgFox2: Number(sum('dmgFox2').toFixed(1)),
        dmgRocket: Number(sum('dmgRocket').toFixed(1)),
        killedBy: mergeMaps('killedBy'),
        matches: rows
    };
}

function fmtWhy(map) {
    return Object.keys(map).filter((k) => map[k] > 0).map((k) => `${k}:${map[k]}`).join(',') || '-';
}

const TAG = process.env.BENCH_TAG || 'gdmg1';
const SERIES = [
    { id: 'standard-urban-6x', session: `${TAG}-std-v1`, loadout: 'standard', arena: 'dense-urban', n: 6, timeoutSec: 1200 },
    { id: 'gun-blank-6x', session: `${TAG}-gun-v1`, loadout: 'gun-priority', arena: 'blank', n: 6, timeoutSec: 1200 },
    { id: 'fox1-urban-6x', session: `${TAG}-f1-v1`, loadout: 'fox1-priority', arena: 'dense-urban', n: 6, timeoutSec: 1200 }
];

async function main() {
    const filter = process.argv[2] || '';
    const parts = filter ? filter.split(',').map((p) => p.trim()).filter(Boolean) : [];
    const runSeries = parts.length
        ? parts.flatMap((p) => SERIES.filter((s) => s.id.includes(p)))
        : SERIES;
    fs.mkdirSync(AB_ROOT, { recursive: true });
    let ownedIngest = null;
    try {
        const ingest = await fetchJson(`http://127.0.0.1:${INGEST_PORT}/health`);
        if (!ingest || !ingest.ok) throw new Error('not ok');
    } catch (_) {
        ownedIngest = await require('./dump-ingest.js').start(INGEST_PORT, '127.0.0.1');
        log('started embedded dump-ingest on :' + INGEST_PORT);
    }
    const server = await startStatic(MAIN, PORT);
    log('static :8084 working-tree files, ingest ok');
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio']
    });
    const summaries = [];
    try {
        for (const series of runSeries) {
            const dest = path.join(AB_ROOT, `${TAG}-${series.id}`);
            const prior = sessionDir(series.session);
            if (fs.existsSync(prior)) fs.rmSync(prior, { recursive: true, force: true });
            const url = buildUrl(series.session, series);
            log(`===== ${series.id} n=${series.n} lo=${series.loadout} arena=${series.arena}`);
            log('open', url);
            const page = await browser.newPage();
            page.setDefaultNavigationTimeout(120000);
            try {
                await page.goto(url, { waitUntil: 'domcontentloaded' });
                await waitForDumps(series.session, series.n, series.timeoutSec);
                const files = moveSession(series.session, dest);
                const rows = files.map(analyzeDump);
                const s = summarizeSeries(series.id, series.loadout, series.arena, rows);
                summaries.push(s);
                log(`SCORE ${series.id} kills=${s.combatKills}(g${s.killsGun}/f1 ${s.killsF1}/f2 ${s.killsF2}) timeout=${s.timeouts}/${s.n} avgT=${s.avgTurn} gunQ=${s.gunQ} hitSteps=${s.gunHitSteps} gunHp=${s.gunHp} gunHold=${s.gunHoldTurns}/${s.gunAttackTurns} f1=${s.hitF1}/${s.shotF1}(F:${s.hitF1Front}/${s.shotF1Front} R:${s.hitF1Rear}/${s.shotF1Rear}) f2=${s.hitF2}/${s.shotF2}`);
            } finally {
                try { await page.close(); } catch (_) { /* ignore */ }
            }
        }
    } finally {
        try { await browser.close(); } catch (_) { /* ignore */ }
        try { server.close(); } catch (_) { /* ignore */ }
        try { if (ownedIngest) ownedIngest.close(); } catch (_) { /* ignore */ }
    }
    const summaryPath = path.join(AB_ROOT, `${TAG}-summary.json`);
    fs.writeFileSync(summaryPath, JSON.stringify({
        when: new Date().toISOString(),
        branch: 'cursor/gun-hit-damage-e951',
        brains: 'test_01',
        mode: '2v2',
        series: summaries
    }, null, 2));
    log('SUMMARY', summaryPath);
    summaries.forEach((s) => {
        log([
            s.id.padEnd(18),
            `Tavg=${s.avgTurn}`,
            `to=${s.timeouts}/${s.n}`,
            `kills=${s.combatKills}(g${s.killsGun}/f1 ${s.killsF1}/f2 ${s.killsF2})`,
            `gunQ=${s.gunQ} steps=${s.gunHitSteps} hp=${s.gunHp} hold=${s.gunHoldTurns}/${s.gunAttackTurns}`,
            `F1 ${s.hitF1}/${s.shotF1}(F:${s.hitF1Front}/${s.shotF1Front} R:${s.hitF1Rear}/${s.shotF1Rear}) ${fmtWhy(s.fox1Why)}`,
            `F2 ${s.hitF2}/${s.shotF2} ${fmtWhy(s.fox2Why)}`
        ].join(' | '));
    });
    log('done');
}

main().catch((err) => {
    log('FATAL', err && err.stack ? err.stack : err);
    process.exit(1);
});
