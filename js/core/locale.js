// ============================================================================
// locale.js - boot splash + catalog chrome 中/英
// Product tab title is always ACTIVE THEATER (exact casing).
// ============================================================================
(function initAirArenaLocale(root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AirArenaLocale = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
    const STORAGE_KEY = 'airArenaLocale';
    const PRODUCT_TITLE = 'ACTIVE THEATER';
    const STRINGS = {
        zh: {
            'boot.enter': '進入',
            'boot.subtitle': '戰術空域',
            'boot.langAria': '語言',
            'boot.qrAlt': 'QR 碼',
            'hud.gunTooltip': '機砲準星，不是搖桿',
            'sms.pylonPowering': '⚡ PYLON {id} 通電中',
            'sms.pylonCut': '⚡ PYLON {id} 已斷電',
            'sms.pylonArmed': '⚡ PYLON {id} 已通電（不可斷電）',
            'help.pylonStates': '掛架。灰是待命，黃是通電中，綠是可以發射，暗掉表示已經打空。',
            'help.pylonClick': '點這個掛架開始通電。橙色是通電中，再點可斷電。綠色已通電後不可斷電。',
            'help.pylonRing': '這個掛架。橙色通電中再點可斷電；綠色已通電不可斷電。',
            'catalog.title': '目錄',
            'catalog.labTitle': 'MATCH SETUP',
            'catalog.playModeAria': '對戰類型',
            'catalog.playModePvp': 'PVP',
            'catalog.playModePve': 'PVE',
            'catalog.playModeCoop': '協作',
            'catalog.playModeLab': '測試',
            'catalog.coopLayoutLabel': '協作陣型',
            'catalog.coopLayoutAria': '協作陣型',
            'catalog.coopLayoutWing': '同隊雙機',
            'catalog.coopLayoutDuo': '紅藍各一',
            'catalog.coopHintWing': '2v2 固定：兩位玩家同陣對 AI；房主操隊長、訪客操同隊翼機。敵隊鏡像掛載。',
            'catalog.coopHintDuo': '紅-1／藍-1 各一玩家、互不鎖鎖敵；敵方 RED-2／BLUE-2 為 AI 並鏡像掛載。',
            'catalog.hintCoop2v2': '協作 2v2：兩位人工對 AI。可本機雙席 Ready，或建立房間讓第二人加入。',
            'catalog.challengeLabel': '目錄 · 挑戰',
            'catalog.challengeAria': '挑戰',
            'catalog.modeLabel': '對戰模式',
            'catalog.modeAria': '對戰模式',
            'catalog.factionAria': '本機陣營',
            'catalog.faction': '本機陣營',
            'catalog.factionRed': '紅',
            'catalog.factionBlue': '藍',
            'catalog.mapLabel': '選擇地圖',
            'catalog.mapAria': '選擇地圖',
            'catalog.mapAdd': '加入',
            'catalog.mapDelete': '刪除',
            'catalog.mapAddTitle': '匯入編輯器匯出的 JSON',
            'catalog.mapDeleteTitle': '刪除選中的自訂地圖',
            'catalog.spawnAlt': '起始高度',
            'catalog.spawnSep': '相對距離',
            'catalog.crewLabel': '機組配置',
            'catalog.randomCallsign': '隨機呼號',
            'catalog.engage': 'ENGAGE',
            'catalog.netHost': '建立房間',
            'catalog.netJoin': '加入',
            'catalog.netQueue': '快速配對',
            'catalog.netReconnect': '重連',
            'catalog.netLink': '連線',
            'catalog.netModeAria': '連線模式',
            'catalog.netLan': 'LAN（電腦開服）',
            'catalog.netCloud': '雲端 BaaS（Supabase）',
            'catalog.netCloudCfg': '雲端設定',
            'catalog.netInvitePlaceholder': '邀請碼',
            'catalog.netInviteAria': '房間邀請碼',
            'catalog.netCopy': '複製連結',
            'catalog.hostTitle': '建立私人房間',
            'catalog.joinTitle': '用下方邀請碼加入',
            'catalog.queueTitle': '公開 1v1 排隊配對',
            'catalog.reconnectTitle': '用上次 seat token 重連',
            'catalog.cloudCfgTitle': '設定 Supabase URL／anon key',
            'catalog.copyTitle': '複製給手機開啟的邀請連結',
            'spawn.alt28': '28m 街谷',
            'spawn.alt45': '45m 戰鬥帶',
            'spawn.alt60': '60m 高空',
            'spawn.alt80': '80m 屋頂帶',
            'spawn.alt92': '92m 屋頂上',
            'spawn.sep60': '60m 近',
            'spawn.sep100': '100m 標準',
            'spawn.sep140': '140m 遠',
            'spawn.sep200': '200m 超遠',
            'spawn.sep283': '283m 斜鄰200',
            'catalog.mapHint': '內建地圖可直接選用（含預烘焙 AI 摘要）。自訂圖：先用 Map Editor 匯出 JSON，再按「加入」；僅存於本機瀏覽器。起始高度／相對距離在 ENGAGE 時套用雙方起飛位置。',
            'catalog.hint1v1': '1v1：紅藍各一架。控制＝人工／AI。僅 RED-1 與 BLUE-1 參戰。AI 調整請選目錄「測試」以還原 Rei_03／test_01。',
            'catalog.hint2v2': '2v2：紅藍各兩架。控制＝人工／AI（現行 test_01）。玩家語音 NORI；AI 為 REI／HAWK／FOX／KITE。要 A/B（Rei_03／test_01）請選目錄「測試」。翼機可收僚機令。',
            'catalog.hint3v3': '3v3：紅藍各三架三機楔形編隊（長機＋左右僚機）。頂部窗口只顯示己方隊伍。',
            'catalog.hint4v4': '4v4：紅藍各四架，由兩組雙機編隊組成（1號雙機：1+2、2號雙機：3+4）。頂部窗口只顯示己方四機。',
            'catalog.hintPve1v1': 'PVE 1v1：只設定本隊掛載；敵隊自動套用相同武器。無 AI 腦選單。',
            'catalog.hintPve2v2': 'PVE 2v2：只設定本隊兩機掛載；敵隊逐席鏡像相同掛載（test_01 僚機／敵機）。',
            'catalog.hintPve3v3': 'PVE 3v3：只設定本隊三機掛載（1 長機＋2 AI 僚機）；敵隊三機逐席鏡像相同掛載。',
            'catalog.hintPve4v4': 'PVE 4v4：由兩組雙機編隊組成（1號雙機 1+2、2號雙機 3+4）；只設定本隊四機掛載，敵隊四機鏡像編組。',
            'catalog.hintPvp1v1': 'PVP 1v1：只設定本機掛載與陣營；對手在連線端自行設定。無 AI 選項。',
            'catalog.hintPvp2v2': 'PVP 2v2：只設定本隊兩機掛載；連線對手各自設定。無 AI 選項。',
            'catalog.hintPvp3v3': 'PVP 3v3：只設定本隊三機掛載；連線對手各自設定。無 AI 選項。',
            'catalog.hintPvp4v4': 'PVP 4v4：兩組雙機編隊對抗（1號雙機 1+2、2號雙機 3+4）；只設定本隊四機掛載。',
            'catalog.hintLab1v1': '測試目錄：紅藍各一架。控制＝人工／Rei_03（舊基準）／Rei_04（凍結基準）／Asuke_01（現行主力）。改回「自由交戰」可離開測試。',
            'catalog.hintLab2v2': '測試目錄：紅藍各兩架。控制＝人工／Rei_03／Rei_04（凍結基準）／Asuke_01（現行主力）。改回「自由交戰」可離開測試。',
            'catalog.hintLab3v3': '測試目錄：紅藍各三架三機編隊。控制＝人工／Rei_03／Rei_04／Asuke_01。',
            'catalog.hintLab4v4': '測試目錄：紅藍各四架（兩組雙機編隊：1+2 與 3+4）。控制＝人工／Rei_03／Rei_04／Asuke_01。',
            'seat.element1': '1號雙機編隊（Element 1）',
            'seat.element2': '2號雙機編隊（Element 2）',
            'seat.human': '人工',
            'seat.ai': 'AI',
            'seat.loadoutStandard': '標準',
            'seat.loadoutFox2Rocket': 'FOX-2+火箭',
            'seat.loadoutStrike': '對地打擊',
            'seat.loadoutGun': '機砲',
            'seat.loadoutFox2': 'FOX-2',
            'seat.loadoutFox1': 'FOX-1',
            'seat.pylonEmpty': '空',
            'seat.pylonRocket': '火箭',
            'seat.pylonBomb': '炸彈',
            'catalog.a2gGroup': '對地掛載',
            'catalog.a2gRocket': '多管火箭',
            'catalog.a2gBomb': '炸彈',
            'catalog.a2gSeatHint': '各席位在下方掛載列前可勾選多管火箭與炸彈。',
            'seat.inactive': '此座位尚未啟用',
            'challenge.lab.name': '測試',
            'challenge.lab.hint': '原本 Match Setup：人工／Rei_03（對照）／test_01（現行）。供 AI A/B，不改挑戰規則。',
            'challenge.skirmish.name': '自由交戰',
            'challenge.skirmish.hint': '自選地圖與模式，無額外勝負條件。',
            'challenge.city-1v1.name': '城區單挑',
            'challenge.city-1v1.hint': '1v1 · 原版／城區圖 · 擊墜對方。',
            'challenge.city-2v2.name': '城區 2v2',
            'challenge.city-2v2.hint': '2v2 · 城區 · 陣營全滅。',
            'challenge.survive-t80.name': '存活挑戰 T80',
            'challenge.survive-t80.hint': '2v2 城區，撐到第 80 回合仍有己方存活（提示條件，尚未強制裁判）。',
            'challenge.coop-2v2.name': '協作 2v2',
            'challenge.coop-2v2.hint': '兩位玩家對抗 AI；掛載鏡像。連線或本機雙人 Ready。',
            'help.joystickZone': '這是操縱環：中心點改指向，外圈調油門，左右握把上下拖來滾轉。瞄準環／準星可以連動操縱環。',
            'help.ghostSteer': '拖曳中心點改變機頭指向。外圈拖曳調油門。左右握把上下拖來滾轉。瞄準環／準星可以連動操縱環。'
        },
        en: {
            'boot.enter': 'ENTER',
            'boot.subtitle': 'Tactical Airspace',
            'boot.langAria': 'Language',
            'boot.qrAlt': 'QR code',
            'hud.gunTooltip': 'Gun reticle on the aim ring — not the flight stick.',
            'sms.pylonPowering': '⚡ PYLON {id} powering',
            'sms.pylonCut': '⚡ PYLON {id} power off',
            'sms.pylonArmed': '⚡ PYLON {id} armed (cannot power off)',
            'help.pylonStates': 'Pylon: grey standby, yellow powering, green ready to fire, dark empty.',
            'help.pylonClick': 'Click to start power-up. Orange = powering (click again to cut). Green armed cannot be cut.',
            'help.pylonRing': 'This pylon: orange powering can be cut; green armed cannot.',
            'catalog.title': 'CATALOG',
            'catalog.labTitle': 'MATCH SETUP',
            'catalog.playModeAria': 'Play type',
            'catalog.playModePvp': 'PVP',
            'catalog.playModePve': 'PVE',
            'catalog.playModeCoop': 'Co-op',
            'catalog.playModeLab': 'Lab',
            'catalog.coopLayoutLabel': 'Co-op layout',
            'catalog.coopLayoutAria': 'Co-op layout',
            'catalog.coopLayoutWing': 'Same wing',
            'catalog.coopLayoutDuo': 'Red + Blue',
            'catalog.coopHintWing': '2v2: two humans same faction vs AI; host leads, guest wingmate. Enemy loadouts mirror.',
            'catalog.coopHintDuo': 'RED-1 + BLUE-1 humans allied vs AI RED-2/BLUE-2 with mirrored loadouts.',
            'catalog.hintCoop2v2': 'Co-op 2v2: two humans vs AI. Local dual Ready or host + join.',
            'catalog.challengeLabel': 'Catalog · Challenge',
            'catalog.challengeAria': 'Challenge',
            'catalog.modeLabel': 'Match mode',
            'catalog.modeAria': 'Match mode',
            'catalog.factionAria': 'Local faction',
            'catalog.faction': 'Local faction',
            'catalog.factionRed': 'RED',
            'catalog.factionBlue': 'BLUE',
            'catalog.mapLabel': 'Map',
            'catalog.mapAria': 'Map',
            'catalog.mapAdd': 'Add',
            'catalog.mapDelete': 'Delete',
            'catalog.mapAddTitle': 'Import a JSON map exported from the editor',
            'catalog.mapDeleteTitle': 'Delete the selected custom map',
            'catalog.spawnAlt': 'Spawn altitude',
            'catalog.spawnSep': 'Separation',
            'catalog.crewLabel': 'Crew',
            'catalog.randomCallsign': 'Random callsigns',
            'catalog.engage': 'ENGAGE',
            'catalog.netHost': 'Host',
            'catalog.netJoin': 'Join',
            'catalog.netQueue': 'Quick match',
            'catalog.netReconnect': 'Reconnect',
            'catalog.netLink': 'Link',
            'catalog.netModeAria': 'Link mode',
            'catalog.netLan': 'LAN (local server)',
            'catalog.netCloud': 'Cloud BaaS (Supabase)',
            'catalog.netCloudCfg': 'Cloud setup',
            'catalog.netInvitePlaceholder': 'Invite code',
            'catalog.netInviteAria': 'Room invite code',
            'catalog.netCopy': 'Copy link',
            'catalog.hostTitle': 'Create a private room',
            'catalog.joinTitle': 'Join with the invite code below',
            'catalog.queueTitle': 'Public 1v1 matchmaking',
            'catalog.reconnectTitle': 'Reconnect with the last seat token',
            'catalog.cloudCfgTitle': 'Set Supabase URL / anon key',
            'catalog.copyTitle': 'Copy the invite link for a phone',
            'spawn.alt28': '28m street',
            'spawn.alt45': '45m combat',
            'spawn.alt60': '60m high',
            'spawn.alt80': '80m rooftop',
            'spawn.alt92': '92m above roof',
            'spawn.sep60': '60m close',
            'spawn.sep100': '100m standard',
            'spawn.sep140': '140m far',
            'spawn.sep200': '200m extra far',
            'spawn.sep283': '283m diagonal 200',
            'catalog.mapHint': 'Built-in maps are ready (including pre-baked AI summaries). Custom maps: export JSON from Map Editor, then Add; stored in this browser only. Altitude / separation apply to both spawns on ENGAGE.',
            'catalog.hint1v1': '1v1: one aircraft per side. Control = human / AI. Only RED-1 and BLUE-1 fly. Use catalog Lab to restore Rei_03 / test_01.',
            'catalog.hint2v2': '2v2: two per side. Control = human / AI (test_01). Player callsign NORI; AI REI / HAWK / FOX / KITE. For A/B (Rei_03 / test_01) pick catalog Lab. Wingmen take wing orders.',
            'catalog.hint3v3': '3v3: three per side in Vic formation. Top roster bar shows friendly flight only.',
            'catalog.hint4v4': '4v4: four per side in two 2-ship elements (Element 1: 1+2, Element 2: 3+4). Top roster bar shows friendly flight only.',
            'catalog.hintPve1v1': 'PVE 1v1: configure your loadout only; enemy mirrors the same pylons automatically. No AI brain picker.',
            'catalog.hintPve2v2': 'PVE 2v2: configure your wing loadouts; enemy seats mirror yours (test_01).',
            'catalog.hintPve3v3': 'PVE 3v3: configure your 3-ship flight loadouts; enemy 3-ship mirrors yours (test_01).',
            'catalog.hintPve4v4': 'PVE 4v4: two 2-ship elements per side (1+2 & 3+4); configure your 4-ship flight, enemy mirrors yours.',
            'catalog.hintPvp1v1': 'PVP 1v1: your loadout and faction only; opponent configures on their client. No AI options.',
            'catalog.hintPvp2v2': 'PVP 2v2: your 2-ship loadouts only; opponents configure remotely. No AI options.',
            'catalog.hintPvp3v3': 'PVP 3v3: your 3-ship loadouts only; opponents configure remotely. No AI options.',
            'catalog.hintPvp4v4': 'PVP 4v4: two 2-ship elements (1+2 & 3+4); configure your 4-ship flight only.',
            'catalog.hintLab1v1': 'Lab catalog: one per side. Control = human / Rei_03 / Rei_04 (frozen) / Asuke_01 (live). Switch back to Skirmish to leave lab.',
            'catalog.hintLab2v2': 'Lab catalog: two per side. Control = human / Rei_03 / Rei_04 (frozen) / Asuke_01 (live). Switch back to Skirmish to leave lab.',
            'catalog.hintLab3v3': 'Lab catalog: three per side. Control = human / Rei_03 / Rei_04 / Asuke_01.',
            'catalog.hintLab4v4': 'Lab catalog: four per side in two 2-ship elements (1+2 & 3+4). Control = human / Rei_03 / Rei_04 / Asuke_01.',
            'seat.element1': 'Element 1 (2-Ship Pair)',
            'seat.element2': 'Element 2 (2-Ship Pair)',
            'seat.human': 'Human',
            'seat.ai': 'AI',
            'seat.loadoutStandard': 'Standard',
            'seat.loadoutFox2Rocket': 'FOX-2+rockets',
            'seat.loadoutStrike': 'Strike',
            'seat.loadoutGun': 'Gun',
            'seat.loadoutFox2': 'FOX-2',
            'seat.loadoutFox1': 'FOX-1',
            'seat.pylonEmpty': 'empty',
            'seat.pylonRocket': 'rocket',
            'seat.pylonBomb': 'bomb',
            'catalog.a2gGroup': 'Air-to-ground stores',
            'catalog.a2gRocket': 'Multi-tube rockets',
            'catalog.a2gBomb': 'Bomb',
            'catalog.a2gSeatHint': 'Per seat: check rockets/bombs below, then fine-tune pylons.',
            'seat.inactive': 'This seat is not active yet',
            'challenge.lab.name': 'Lab',
            'challenge.lab.hint': 'Original Match Setup: human / Rei_03 (baseline) / test_01 (current). For AI A/B; does not change challenge rules.',
            'challenge.skirmish.name': 'Skirmish',
            'challenge.skirmish.hint': 'Pick map and mode; no extra win condition.',
            'challenge.city-1v1.name': 'City 1v1',
            'challenge.city-1v1.hint': '1v1 · original / city map · shoot down the other side.',
            'challenge.city-2v2.name': 'City 2v2',
            'challenge.city-2v2.hint': '2v2 · city · faction wipe.',
            'challenge.survive-t80.name': 'Survive T80',
            'challenge.survive-t80.hint': '2v2 city: still have a living teammate at turn 80 (hint only; not enforced).',
            'challenge.coop-2v2.name': 'Co-op 2v2',
            'challenge.coop-2v2.hint': 'Two humans vs AI with mirrored loadouts. Netplay or local dual Ready.',
            'help.joystickZone': 'This is the control ring: center aims the nose, outer ring is throttle, side grips bank. The aiming ring / reticle can drive the control ring.',
            'help.ghostSteer': 'Drag the center to aim the nose. Drag the outer ring for throttle. Drag the side grips up or down to bank. The aiming ring / reticle can drive this control ring.'
        }
    };

    let current = 'zh';
    const listeners = [];

    function sanitize(raw) {
        return String(raw || '').toLowerCase() === 'en' ? 'en' : 'zh';
    }

    function readStored() {
        try {
            if (typeof localStorage === 'undefined') return null;
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw == null || raw === '') return null;
            return sanitize(raw);
        } catch (_) {
            return null;
        }
    }

    function persist(lang) {
        try {
            if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, lang);
        } catch (_) { /* ignore quota / private mode */ }
    }

    function t(key, lang) {
        const L = sanitize(lang || current);
        const dict = STRINGS[L] || STRINGS.zh;
        if (dict[key] != null) return dict[key];
        if (STRINGS.zh[key] != null) return STRINGS.zh[key];
        return key;
    }

    function tf(key, vars, lang) {
        let s = t(key, lang);
        if (!vars || typeof vars !== 'object') return s;
        Object.keys(vars).forEach((k) => {
            s = s.split('{' + k + '}').join(String(vars[k]));
        });
        return s;
    }

    function applyDom(scope) {
        if (typeof document === 'undefined') return;
        document.documentElement.lang = current === 'en' ? 'en' : 'zh-Hant';
        document.title = PRODUCT_TITLE;
        const root = scope || document;
        root.querySelectorAll('[data-i18n]').forEach((el) => {
            const key = el.getAttribute('data-i18n');
            if (key) el.textContent = t(key);
        });
        root.querySelectorAll('[data-i18n-title]').forEach((el) => {
            const key = el.getAttribute('data-i18n-title');
            if (key) el.setAttribute('title', t(key));
        });
        root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
            const key = el.getAttribute('data-i18n-aria');
            if (key) el.setAttribute('aria-label', t(key));
        });
        root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (key) el.setAttribute('placeholder', t(key));
        });
        root.querySelectorAll('.boot-lang-btn, .catalog-lang-btn').forEach((btn) => {
            const on = btn.getAttribute('data-lang') === current;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const qr = document.getElementById('boot-qr');
        if (qr) qr.setAttribute('alt', t('boot.qrAlt'));
    }

    function apply(scope) {
        applyDom(scope);
        listeners.slice().forEach((fn) => {
            try { fn(current); } catch (_) { /* listener errors must not break locale */ }
        });
    }

    function get() {
        return current;
    }

    function set(lang) {
        current = sanitize(lang);
        persist(current);
        apply();
        return current;
    }

    function init() {
        current = readStored() || 'zh';
        applyDom();
        return current;
    }

    function onChange(fn) {
        if (typeof fn === 'function') listeners.push(fn);
        return function off() {
            const i = listeners.indexOf(fn);
            if (i >= 0) listeners.splice(i, 1);
        };
    }

    if (typeof document !== 'undefined') {
        current = readStored() || 'zh';
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () { applyDom(); });
        } else {
            applyDom();
        }
    }

    return {
        STORAGE_KEY: STORAGE_KEY,
        PRODUCT_TITLE: PRODUCT_TITLE,
        STRINGS: STRINGS,
        get: get,
        set: set,
        t: t,
        tf: tf,
        apply: apply,
        applyDom: applyDom,
        init: init,
        onChange: onChange
    };
});
