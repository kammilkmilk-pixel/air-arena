// ============================================================================
// launch-audio-preload.js — fetch launch WAV/FLAC early; decode after unlock
// ============================================================================
window.AirArenaLaunchAudioPreload = (function () {
    const jobs = Object.create(null);

    function prefetch(url) {
        if (!url) return Promise.resolve(null);
        if (jobs[url] && jobs[url].fetch) return jobs[url].fetch;
        const job = jobs[url] || (jobs[url] = {});
        job.fetch = fetch(url)
            .then((r) => {
                if (!r.ok) throw new Error(url + ' ' + r.status);
                return r.arrayBuffer();
            })
            .then((ab) => {
                job.arrayBuffer = ab;
                return ab;
            })
            .catch((err) => {
                job.fetch = null;
                throw err;
            });
        return job.fetch;
    }

    function decode(ctx, url) {
        if (!ctx || !url) return Promise.resolve(null);
        const job = jobs[url] || (jobs[url] = {});
        if (job.buffer) return Promise.resolve(job.buffer);
        if (job.decode) return job.decode;
        const run = prefetch(url).then((ab) => {
            const copy = ab.slice(0);
            const decoded = ctx.decodeAudioData(copy);
            if (decoded && typeof decoded.then === 'function') return decoded;
            return new Promise((resolve, reject) => {
                ctx.decodeAudioData(copy, resolve, reject);
            });
        }).then((buf) => {
            job.buffer = buf;
            return buf;
        }).catch((err) => {
            job.decode = null;
            throw err;
        });
        job.decode = run;
        return run;
    }

    return { prefetch, decode };
})();