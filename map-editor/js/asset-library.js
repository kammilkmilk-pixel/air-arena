// ============================================================================
// asset-library.js - dynamic building library + legacy models for Map Editor
// ============================================================================

window.MapEditorAssets = (function () {
    const LIBRARY_INDEX_URL = '../assets/models/buildings/index.json';

    const DEFAULT_MODELS = [
        { label: 'city.glb (原版整城)', path: 'assets/models/city.glb', category: 'builtin' },
        { label: 'city1.glb', path: 'assets/models/city1.glb', category: 'builtin' },
        { label: 'city2.glb', path: 'assets/models/city2.glb', category: 'builtin' },
        { label: 'city3.glb', path: 'assets/models/city3.glb', category: 'builtin' },
        { label: 'city4.glb', path: 'assets/models/city4.glb', category: 'builtin' },
        { label: 'city5.glb', path: 'assets/models/city5.glb', category: 'builtin' },
        { label: 'city6.glb', path: 'assets/models/city6.glb', category: 'builtin' },
        { label: 'mig21_red.glb', path: 'assets/models/mig21_red.glb', category: 'builtin' },
        { label: 'mig21_blue.glb', path: 'assets/models/mig21_blue.glb', category: 'builtin' },
        { label: 'fox_two.glb', path: 'assets/models/fox_two.glb', category: 'builtin' }
    ];

    const CATEGORY_LABELS = {
        tower: '摩天大樓 (Towers)',
        brownstone: '褐石街屋 (Brownstones)',
        landmark: '地標／特殊建築 (Landmarks)',
        military: '軍事基地設施 (Military)',
        park: '公園／綠植 (Park)',
        bridge: '橋樑 (Bridge)',
        road: '道路元件 (Road)',
        builtin: '內建／舊版模型 (Built-in)'
    };

    let libraryItems = [];

    function getAllItems() {
        return libraryItems.concat(DEFAULT_MODELS);
    }

    async function loadLibrary() {
        try {
            const res = await fetch(LIBRARY_INDEX_URL, { cache: 'no-store' });
            if (!res.ok) return libraryItems;
            const data = await res.json();
            const rows = Array.isArray(data && data.buildings) ? data.buildings : [];
            libraryItems = rows.map((b) => {
                const dims = (b.width && b.depth && b.height)
                    ? ` (${Math.round(b.width)}×${Math.round(b.depth)}×H${Math.round(b.height)})`
                    : '';
                return {
                    id: b.id,
                    label: `${b.label || b.id}${dims}`,
                    path: b.path,
                    category: b.category || 'landmark',
                    width: b.width,
                    depth: b.depth,
                    height: b.height,
                    polys: b.polys,
                    bytes: b.bytes
                };
            });
        } catch (err) {
            console.warn('[MapEditorAssets] 無法讀取建築元件清單', err);
        }
        return libraryItems;
    }

    function populateSelect(selectEl, filterText) {
        if (!selectEl) return;
        const prev = selectEl.value;
        const q = String(filterText || '').trim().toLowerCase();
        selectEl.innerHTML = '';

        const items = getAllItems().filter((item) => {
            if (!q) return true;
            return (item.label && item.label.toLowerCase().includes(q))
                || (item.path && item.path.toLowerCase().includes(q))
                || (item.category && item.category.toLowerCase().includes(q));
        });

        const order = ['tower', 'brownstone', 'landmark', 'military', 'park', 'bridge', 'road', 'builtin'];
        order.forEach((cat) => {
            const groupItems = items.filter((it) => (it.category || 'builtin') === cat);
            if (!groupItems.length) return;
            const og = document.createElement('optgroup');
            og.label = `${CATEGORY_LABELS[cat] || cat} [${groupItems.length}]`;
            groupItems.forEach((item) => {
                const opt = document.createElement('option');
                opt.value = item.path;
                opt.textContent = item.label;
                og.appendChild(opt);
            });
            selectEl.appendChild(og);
        });

        if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
            selectEl.value = prev;
        }
    }

    /**
     * Normalize user input (Windows absolute / backslash / map-editor relative)
     * into a game-root relative path like assets/models/buildings/bldg_tower_01.glb
     */
    function normalizeGamePath(input) {
        if (!input) return '';
        let p = String(input).trim().replace(/\\/g, '/');

        if (/^(https?:|blob:|data:)/i.test(p)) return p;

        p = p.replace(/^file:\/\//i, '');
        p = p.replace(/^\/([A-Za-z]:\/)/, '$1');

        const assetsIdx = p.toLowerCase().lastIndexOf('/assets/');
        if (assetsIdx >= 0) {
            p = p.slice(assetsIdx + 1);
        } else {
            p = p.replace(/^[A-Za-z]:\//, '');
            p = p.replace(/^\.\.\//, '');
            p = p.replace(/^\.\//, '');
            if (p.toLowerCase().startsWith('map-editor/')) {
                p = p.slice('map-editor/'.length);
            }
            if (!p.toLowerCase().startsWith('assets/') && /\.glb$/i.test(p)) {
                const base = p.split('/').pop();
                p = 'assets/models/' + base;
            }
        }

        return p.replace(/^\/+/, '');
    }

    /** Editor runs under /map-editor/ so game asset paths need ../ prefix for fetch/load. */
    function resolveUrl(gameRelativePath) {
        if (!gameRelativePath) return '';
        if (/^(https?:|blob:|data:)/i.test(gameRelativePath)) return gameRelativePath;
        const normalized = normalizeGamePath(gameRelativePath);
        if (/^(https?:|blob:|data:)/i.test(normalized)) return normalized;
        if (normalized.startsWith('../')) return normalized;
        return '../' + normalized.replace(/^\.\//, '');
    }

    return {
        DEFAULT_MODELS,
        loadLibrary,
        getAllItems,
        populateSelect,
        normalizeGamePath,
        resolveUrl
    };
})();
