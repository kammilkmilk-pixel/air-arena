#!/usr/bin/env node
'use strict';
/** Measurement-only. Do not commit. Serves current HEAD on 8084; leaves :8080 alone. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const MAIN = path.join(__dirname, '..');
const DUMP_ROOT = path.join(MAIN, 'tools', 'reports', 'dumps');
const AB_ROOT = path.join(MAIN, 'tools', 'reports', 'ab');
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
    const line = `[atk-eff ${new Date().toISOString()}] ${a.join(' ')}`;
    console.log(line);
    fs.mkdirSync(AB_ROOT, { recursive: true });
    fs.appendFileSync(path.join(AB_ROOT, 'bench.log'), line + '\n', 'utf8');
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
    if (opts.maxTurns) q.set('maxTurns', String(opts.maxTurns));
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
    log(`moved ${files.length} dumps → ${dest}`);
    return files;
}

async function main() {
    fs.mkdirSync(AB_ROOT, { recursive: true });
    const ingest = await fetchJson(`http://127.0.0.1:${INGEST_PORT}/health`);
    if (!ingest || !ingest.ok) throw new Error('dump-ingest not healthy');
    const server = await startStatic(MAIN, PORT);
    const n = 6;
    const seriesList = [
        { id: 'mop1-std-t150', session: 'atk-mop1-std-v1', loadout: 'standard', arena: 'dense-urban', n, timeoutSec: 240 * n },
        { id: 'mop1-gun-t150', session: 'atk-mop1-gun-v1', loadout: 'gun-priority', arena: 'blank', n, timeoutSec: 240 * n }
    ];
    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio']
    });
    const results = [];
    try {
        for (const series of seriesList) {
            const prior = sessionDir(series.session);
            if (fs.existsSync(prior) && fs.readdirSync(prior).some((f) => f.endsWith('.json'))) {
                throw new Error(`session ${series.session} already has dumps`);
            }
            const url = buildUrl(series.session, series);
            log(`===== ${series.id} n=${series.n} lo=${series.loadout} arena=${series.arena}`);
            log('open', url);
            const page = await browser.newPage();
            page.setDefaultNavigationTimeout(120000);
            try {
                await page.goto(url, { waitUntil: 'domcontentloaded' });
                await waitForDumps(series.session, series.n, series.timeoutSec);
                const files = moveSession(series.session, path.join(AB_ROOT, `pr29-${series.id}`));
                results.push({ series: series.id, files: files.length });
            } finally {
                try { await page.close(); } catch (_) { /* ignore */ }
            }
        }
    } finally {
        try { await browser.close(); } catch (_) { /* ignore */ }
        try { server.close(); } catch (_) { /* ignore */ }
    }
    log('done', JSON.stringify(results));
}

main().catch((err) => {
    log('FATAL', err && err.stack ? err.stack : err);
    process.exit(1);
});
