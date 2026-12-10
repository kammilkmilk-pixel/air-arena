// ============================================================================
// io.js - import / export map JSON & GLB-aware .ai-map.json sidecar
// ============================================================================

window.MapEditorIO = (function () {
    const DEFAULT_URL = '../assets/maps/default.json';
    const CITYMAP_URL = '../assets/maps/citymap.json';
    const NYC_URL = '../assets/maps/nyc_theater.json';

    function setStatus(msg) {
        if (window.MapEditorTools) window.MapEditorTools.setStatus(msg);
    }

    function downloadFile(filename, jsonObj, pretty) {
        const text = pretty ? JSON.stringify(jsonObj, null, 2) : JSON.stringify(jsonObj);
        const blob = new Blob([text], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    function safeBaseName(doc) {
        return String((doc && doc.name) || 'map').replace(/[^\w\-]+/g, '_');
    }

    function downloadJson(doc) {
        const fname = `${safeBaseName(doc)}.json`;
        downloadFile(fname, doc, true);
        setStatus(`已匯出 ${fname} — 請放到 assets/maps/ 並在 index.json 註冊`);
    }

    function exportAiMap() {
        try {
            const doc = window.MapDocument.toJSON();
            const res = window.MapEditorScene.bakeAiMapFromScene(doc, 10);
            const fname = `${safeBaseName(doc)}.ai-map.json`;
            downloadFile(fname, res.json, false);
            const warn = res.pendingGlbs > 0 ? `（注意：尚有 ${res.pendingGlbs} 個 GLB 未載入完成）` : '';
            const terrInfo = res.terrainCells > 0 ? ` + 地形 ${res.terrainCells} 格` : '';
            setStatus(
                `已烘焙並匯出 ${fname}（${res.cols}×${res.rows} 格，BOX ${res.boxCount} + GLB ${res.glbCount}${terrInfo}，最高屋頂 ${res.maxRoofY}m）${warn}`
            );
        } catch (err) {
            setStatus(`烘焙 AI Map 失敗：${err.message}`);
        }
    }

    async function loadFromUrl(url) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        window.MapDocument.loadQuiet(json);
        setStatus(`已載入 ${url}`);
    }

    function loadDefault() {
        return loadFromUrl(DEFAULT_URL);
    }

    function loadCityMap() {
        return loadFromUrl(CITYMAP_URL);
    }

    function loadNycMap() {
        return loadFromUrl(NYC_URL);
    }

    function bind() {
        document.getElementById('btn-export').addEventListener('click', () => {
            downloadJson(window.MapDocument.toJSON());
        });

        const btnAiMap = document.getElementById('btn-export-aimap');
        if (btnAiMap) {
            btnAiMap.addEventListener('click', () => exportAiMap());
        }

        document.getElementById('btn-load-default').addEventListener('click', () => {
            loadDefault().catch((err) => setStatus(`載入預設失敗：${err.message}`));
        });

        const btnCity = document.getElementById('btn-load-citymap');
        if (btnCity) {
            btnCity.addEventListener('click', () => {
                loadCityMap().catch((err) => setStatus(`載入 City Map 失敗：${err.message}`));
            });
        }

        const btnNyc = document.getElementById('btn-load-nyc');
        if (btnNyc) {
            btnNyc.addEventListener('click', () => {
                loadNycMap().catch((err) => setStatus(`載入紐約戰區失敗：${err.message}`));
            });
        }

        const fileInput = document.getElementById('file-import');
        document.getElementById('btn-import').addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => {
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const json = JSON.parse(String(reader.result));
                    window.MapDocument.setDoc(json, 'import');
                    setStatus(`已匯入 ${file.name}`);
                } catch (err) {
                    setStatus(`匯入失敗：${err.message}`);
                }
            };
            reader.readAsText(file);
            fileInput.value = '';
        });
    }

    return { bind, loadDefault, loadCityMap, loadNycMap, downloadJson, exportAiMap };
})();
