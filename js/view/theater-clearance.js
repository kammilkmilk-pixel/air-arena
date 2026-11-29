// theater-clearance.js — typewriter intro when the battlefield first appears
(function initTheaterClearance(root) {
    const TEXT = 'AIRSPACE CLEARANCE GRANTED.\n            ENTER THE THEATER.';
    const TYPE_MS = 1000;
    const HOLD_MS = 1000;
    const FADE_MS = 200;
    const ROOT_ID = 'theater-clearance';
    const TEXT_ID = 'theater-clearance-text';
    const CARET = '\u258c';

    let charRaf = null;
    let holdTimer = null;
    let hideTimer = null;
    let index = 0;
    let overlay = null;
    let textEl = null;

    function els() {
        if (!overlay) overlay = document.getElementById(ROOT_ID);
        if (!textEl) textEl = document.getElementById(TEXT_ID);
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
    }

    function paint(done) {
        if (!textEl) return;
        const slice = TEXT.slice(0, index);
        textEl.textContent = done ? slice : slice + CARET;
    }

    function hideNow() {
        clearTimers();
        if (!els()) return;
        overlay.classList.remove('is-on', 'is-leaving');
        overlay.setAttribute('aria-hidden', 'true');
        textEl.textContent = '';
        index = 0;
    }

    function finishAndHold() {
        clearTimers();
        paint(true);
        holdTimer = setTimeout(() => {
            holdTimer = null;
            if (!overlay) return;
            overlay.classList.add('is-leaving');
            overlay.classList.remove('is-on');
            hideTimer = setTimeout(() => {
                hideTimer = null;
                hideNow();
            }, FADE_MS);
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
        play: play,
        cancel: cancel
    };
})(typeof window !== 'undefined' ? window : globalThis);
