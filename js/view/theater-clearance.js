// theater-clearance.js — typewriter intro when the battlefield first appears
(function initTheaterClearance(root) {
    const TEXT = 'AIRSPACE CLEARANCE GRANTED.\n            ENTER THE THEATER.';
    const CHAR_MS = 42;
    const HOLD_MS = 1800;
    const FADE_MS = 420;
    const ROOT_ID = 'theater-clearance';
    const TEXT_ID = 'theater-clearance-text';
    const CARET = '\u258c';

    let charTimer = null;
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
        if (charTimer) {
            clearInterval(charTimer);
            charTimer = null;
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
        charTimer = setInterval(() => {
            index += 1;
            if (index >= TEXT.length) {
                finishAndHold();
                return;
            }
            paint(false);
        }, CHAR_MS);
    }

    root.AirArenaTheaterClearance = {
        TEXT: TEXT,
        CHAR_MS: CHAR_MS,
        HOLD_MS: HOLD_MS,
        play: play,
        cancel: cancel
    };
})(typeof window !== 'undefined' ? window : globalThis);
