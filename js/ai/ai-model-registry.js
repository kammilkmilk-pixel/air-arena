// ============================================================================
// ai-model-registry.js - Named PilotAI brains for match-setup A/B
// Rei_03 = legacy control baseline (2026-08-14 mid-term freeze);
// Rei_04 = frozen snapshot of test_01 (2026-12-13, Stage A+B + 4v4);
// Asuke_01 = next live working PilotAI (enhanced path pressure on Rei_04 survival)
// ============================================================================

(function initAirArenaAIRegistry(root) {
    const DEFAULT_MODEL = 'Asuke_01';
    const MODELS = Object.freeze([
        { id: 'Rei_03', label: 'Rei_03', role: 'control' },
        { id: 'Rei_04', label: 'Rei_04', role: 'baseline' },
        { id: 'Asuke_01', label: 'Asuke_01', role: 'live' }
    ]);

    function migrateModelId(id) {
        // Legacy frozen baselines → Rei_03; retired test_01 live alias → Asuke_01.
        if (id === 'Rei_00' || id === 'Rei_01' || id === 'Rei_02' || id === 'ling_0') return 'Rei_03';
        if (id === 'test_01') return 'Asuke_01';
        return id;
    }

    function ensureModels() {
        root.AirArenaAIModels = root.AirArenaAIModels || {};
        if (root.AirArenaAI && !root.AirArenaAIModels.Asuke_01) {
            root.AirArenaAIModels.Asuke_01 = root.AirArenaAI;
        }
        if (root.AirArenaAIModels.Asuke_01) {
            root.AirArenaAIModels.Asuke_01.modelId = 'Asuke_01';
            root.AirArenaAIModels.Asuke_01.modelLabel = 'Asuke_01';
            // Keep legacy test_01 alias pointing to the live brain for scripts/dumps.
            root.AirArenaAIModels.test_01 = root.AirArenaAIModels.Asuke_01;
        }
        return root.AirArenaAIModels;
    }

    function isKnownModel(id) {
        const m = migrateModelId(id);
        return m === 'Rei_03' || m === 'Rei_04' || m === 'Asuke_01';
    }

    /** Parse match-setup control <select> value → { control, aiModel }. */
    function normalizeControlValue(value) {
        const v = migrateModelId(String(value || ''));
        if (v === 'human') return { control: 'human', aiModel: null };
        if (isKnownModel(v)) return { control: 'ai', aiModel: v };
        if (v === 'ai') return { control: 'ai', aiModel: DEFAULT_MODEL };
        return { control: 'human', aiModel: null };
    }

    /** Value to show in the control <select>. */
    function controlSelectValue(seat) {
        if (!seat || seat.control === 'human') return 'human';
        const model = migrateModelId(seat.aiModel);
        if (isKnownModel(model)) return model;
        if (seat.control === 'ai') return DEFAULT_MODEL;
        return 'human';
    }

    function getPilot(modelId) {
        const models = ensureModels();
        const id = isKnownModel(modelId) ? migrateModelId(modelId) : DEFAULT_MODEL;
        return models[id] || models[DEFAULT_MODEL] || root.AirArenaAI || null;
    }

    function getPilotForTeam(teamId) {
        let modelId = DEFAULT_MODEL;
        try {
            if (typeof teams !== 'undefined' && teams && teams[teamId] && teams[teamId].aiModel) {
                modelId = teams[teamId].aiModel;
            }
        } catch (_) { /* ignore */ }
        return getPilot(modelId);
    }

    function listModels() {
        return MODELS.slice();
    }

    const api = {
        DEFAULT_MODEL,
        MODELS,
        migrateModelId,
        normalizeControlValue,
        controlSelectValue,
        getPilot,
        getPilotForTeam,
        listModels,
        isKnownModel,
        ensureModels
    };

    root.AirArenaAIRegistry = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
