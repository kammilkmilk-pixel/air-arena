// ============================================================================
// main.js - wire map editor modules
// ============================================================================

(function () {
    const canvas = document.getElementById('viewport');
    const assetSelect = document.getElementById('asset-select');
    window.MapEditorAssets.populateSelect(assetSelect);
    window.MapEditorScene.init(canvas);
    window.MapEditorInspector.bind();
    window.MapEditorTools.bind();
    window.MapEditorIO.bind();

    window.MapDocument.onChange((doc, reason) => {
        window.MapEditorScene.syncFromDoc(doc, reason);
        if (reason !== 'live' && reason !== 'live-target' && reason !== 'terrain-live' && reason !== 'live-road') {
            window.MapEditorInspector.refresh();
        } else if (reason === 'live') {
            const obj = window.MapDocument.getObject(window.MapDocument.selectedId);
            if (obj) {
                const x = document.getElementById('obj-x');
                const y = document.getElementById('obj-y');
                const z = document.getElementById('obj-z');
                if (x) x.value = obj.x;
                if (y) y.value = obj.y;
                if (z) z.value = obj.z;
            }
        } else if (reason === 'live-target') {
            const gt = window.MapDocument.getGroundTarget(window.MapDocument.selectedTargetId);
            if (gt) {
                const x = document.getElementById('gt-x');
                const z = document.getElementById('gt-z');
                if (x) x.value = gt.x;
                if (z) z.value = gt.z;
            }
        }
        if (reason === 'select') {
            if (window.MapDocument.selectedId) {
                window.MapEditorTools.setStatus(`已選取物件 ${window.MapDocument.selectedId}`);
            } else if (window.MapDocument.selectedTargetId) {
                window.MapEditorTools.setStatus(`已選取對地目標 ${window.MapDocument.selectedTargetId}`);
            } else if (window.MapDocument.selectedRoadId) {
                const r = window.MapDocument.getRoad(window.MapDocument.selectedRoadId);
                window.MapEditorTools.setStatus(`已選取貝茲道路 ${r ? r.name : window.MapDocument.selectedRoadId}`);
            } else {
                window.MapEditorTools.setStatus('未選取');
            }
        }
    });

    async function boot() {
        const items = await window.MapEditorAssets.loadLibrary();
        window.MapEditorAssets.populateSelect(assetSelect);
        if (window.MapDocument.loadDraft()) {
            window.MapEditorTools.setStatus(`已還原本機草稿（元件庫已載入 ${items.length} 棟建築）`);
            return;
        }
        try {
            await window.MapEditorIO.loadDefault();
            if (items.length) {
                window.MapEditorTools.setStatus(`已載入預設地圖 · 建築元件庫 ${items.length} 棟就緒`);
            }
        } catch (err) {
            window.MapDocument.loadQuiet(window.MapDocument.emptyDoc());
            window.MapEditorTools.setStatus(`無預設地圖，使用空白文件（${err.message}）`);
        }
    }

    boot();
})();
