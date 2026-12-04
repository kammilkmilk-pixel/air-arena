// ============================================================================
// sfx-hud-controls.js — Top bar SFX on/off + volume (persists in localStorage)
// ============================================================================
window.AirArenaSfxHud = (function () {
    const ENABLED_KEY = 'airArenaSfxEnabled';
    const VOLUME_KEY = 'airArenaSfxVolume';
    const DEFAULT_ENABLED = true;
    const DEFAULT_VOLUME = 0.7;

    let storedVolume = DEFAULT_VOLUME;
    let sfxEnabled = DEFAULT_ENABLED;

    function readEnabled() {
        try {
            const v = localStorage.getItem(ENABLED_KEY);
            if (v === null) return DEFAULT_ENABLED;
            return v === '1';
        } catch (e) {
            return DEFAULT_ENABLED;
        }
    }

    function readVolume() {
        try {
            const raw = localStorage.getItem(VOLUME_KEY);
            if (raw === null) return DEFAULT_VOLUME;
            const n = Number(raw);
            if (!Number.isFinite(n)) return DEFAULT_VOLUME;
            return Math.max(0, Math.min(1, n));
        } catch (e) {
            return DEFAULT_VOLUME;
        }
    }

    function persistEnabled(on) {
        sfxEnabled = !!on;
        try { localStorage.setItem(ENABLED_KEY, sfxEnabled ? '1' : '0'); } catch (e) { /* ignore */ }
    }

    function persistVolume(level) {
        storedVolume = Math.max(0, Math.min(1, Number(level)));
        try { localStorage.setItem(VOLUME_KEY, String(storedVolume)); } catch (e) { /* ignore */ }
    }

    function applyToMixer() {
        if (!window.AirArenaAudio || typeof AirArenaAudio.setVolume !== 'function') return;
        const eff = sfxEnabled ? storedVolume : 0;
        AirArenaAudio.setVolume('sfx', eff);
    }

    function updateUiState() {
        const wrap = document.getElementById('sfx-hud-controls');
        const slider = document.getElementById('sfx-volume-slider');
        if (wrap) wrap.classList.toggle('is-muted', !sfxEnabled);
        if (slider) slider.disabled = !sfxEnabled;
    }

    function bind() {
        const toggle = document.getElementById('sfx-enable-toggle');
        const slider = document.getElementById('sfx-volume-slider');
        if (!toggle || !slider) return;

        sfxEnabled = readEnabled();
        storedVolume = readVolume();
        toggle.checked = sfxEnabled;
        slider.value = String(Math.round(storedVolume * 100));
        updateUiState();
        applyToMixer();

        toggle.addEventListener('change', () => {
            persistEnabled(toggle.checked);
            updateUiState();
            applyToMixer();
        });

        slider.addEventListener('input', () => {
            persistVolume(Number(slider.value) / 100);
            if (sfxEnabled) applyToMixer();
        });
    }

    if (typeof document !== 'undefined') {
        const boot = () => bind();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', boot);
        } else {
            boot();
        }
    }

    return {
        isEnabled() { return sfxEnabled; },
        getStoredVolume() { return storedVolume; }
    };
})();