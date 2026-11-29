// theater-clearance.js — typewriter intro when the battlefield first appears
(function initTheaterClearance(root) {
    const TEXT = 'AIRSPACE CLEARANCE GRANTED\nENTER THE THEATER';
    const TYPE_MS = 2000;
    const HOLD_MS = 2000;
    const FADE_MS = 1000;
    const ROOT_ID = 'theater-clearance';
    const TEXT_ID = 'theater-clearance-text';
    const CYAN_ID = 'theater-clearance-cyan';
    const RED_ID = 'theater-clearance-red';
    const CARET = '\u258c';

    let charRaf = null;
    let fadeRaf = null;
    let holdTimer = null;
    let hideTimer = null;
    let index = 0;
    let overlay = null;
    let textEl = null;
    let cyanEl = null;
    let redEl = null;

    function els() {
        if (!overlay) overlay = document.getElementById(ROOT_ID);
        if (!textEl) textEl = document.getElementById(TEXT_ID);
        if (!cyanEl) cyanEl = document.getElementById(CYAN_ID);
        if (!redEl) redEl = document.getElementById(RED_ID);
        return overlay && textEl;
    }

    function clearTimers() {
        if (charRaf) {
            cancelAnimationFrame(charRaf);
            charRaf = null;
        }
        if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
        }
        if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = null;
        }
        if (fadeRaf) {
            cancelAnimationFrame(fadeRaf);
            fadeRaf = null;
        }
    }

    function paint(done) {
        const slice = TEXT.slice(0, index);
        const shown = done ? slice : slice + CARET;
        if (textEl) textEl.textContent = shown;
        if (cyanEl) cyanEl.textContent = shown;
        if (redEl) redEl.textContent = shown;
    }

    function hideNow() {
        clearTimers();
        if (!els()) return;
        overlay.style.transition = '';
        overlay.style.opacity = '';
        overlay.classList.remove('is-on', 'is-leaving');
        overlay.setAttribute('aria-hidden', 'true');
        if (textEl) textEl.textContent = '';
        if (cyanEl) cyanEl.textContent = '';
        if (redEl) redEl.textContent = '';
        index = 0;
    }

    function startFade() {
        if (!overlay) return;
        overlay.classList.add('is-leaving');
        overlay.classList.remove('is-on');
        overlay.style.transition = 'none';
        overlay.style.opacity = '1';
        const fadeStarted = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        function fadeStep(now) {
            fadeRaf = null;
            const t = Math.min(1, (now - fadeStarted) / FADE_MS);
            const eased = 1 - Math.pow(1 - t, 3);
            overlay.style.opacity = String(1 - eased);
            if (t < 1) {
                fadeRaf = requestAnimationFrame(fadeStep);
                return;
            }
            hideNow();
        }
        hideTimer = setTimeout(() => {
            hideTimer = null;
            hideNow();
        }, FADE_MS);
        fadeRaf = requestAnimationFrame(fadeStep);
    }

    function finishAndHold() {
        clearTimers();
        paint(true);
        holdTimer = setTimeout(() => {
            holdTimer = null;
            startFade();
        }, HOLD_MS);
    }

    function cancel() {
        hideNow();
    }

    function play() {
        if (root.AirArenaBatchRun && typeof AirArenaBatchRun.isActive === 'function' && AirArenaBatchRun.isActive()) {
            return;
        }
        if (!els()) return;
        clearTimers();
        index = 0;
        overlay.style.transition = 'none';
        overlay.style.opacity = '1';
        overlay.classList.remove('is-leaving');
        overlay.classList.add('is-on');
        overlay.setAttribute('aria-hidden', 'false');
        paint(false);
        const started = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        function step(now) {
            const elapsed = now - started;
            if (elapsed >= TYPE_MS) {
                index = TEXT.length;
                finishAndHold();
                return;
            }
            index = Math.round((elapsed / TYPE_MS) * TEXT.length);
            paint(false);
            charRaf = requestAnimationFrame(step);
        }
        charRaf = requestAnimationFrame(step);
    }

    root.AirArenaTheaterClearance = {
        TEXT: TEXT,
        TYPE_MS: TYPE_MS,
        HOLD_MS: HOLD_MS,
        FADE_MS: FADE_MS,
        play: play,
        cancel: cancel
    };
})(typeof window !== 'undefined' ? window : globalThis);
