# Asuke_01 vs Rei_04 每日演化評測紀錄

- **對照基準（凍結）**：`Rei_04`（`js/ai/baselines/rei_04-pilot-ai.js`，凍結於 2026-12-13）
- **開發目標（`Asuke_01`）**：嚴守 `building=0 / ground=0` 與 `ai-regression` A–G 全綠生存底線，強化進攻路徑選擇與對人類玩家的壓迫感。

---

## 2026-12-13（初始基準試跑 · Day 0）

### 1. 硬性安全門
- `node tools/ai-regression.js`：**Overall PASS / Safety PASS / Combat PASS**（A–G 全階段通過）
- 2v2 真實瀏覽器對戰（`nyc_theater` · `alt=60 / sep=200 / cross / tangent / T45`）：

| AI 腦 | 回合 | building | ground | midair | airspace | gunQ | fox1Env / fox2Env | illum | shot/prep | kills |
|-------|-----:|---------:|-------:|-------:|---------:|-----:|------------------:|------:|----------:|------:|
| **`Rei_04`（凍結）** | 45 | **0** | **0** | **0** | **0** | 5 | 2 / 6 | 11 | 0/16 (0.000) | 0 |
| **`Asuke_01`（初始）** | 45 | **0** | **0** | **0** | **0** | 5 | 2 / 6 | 11 | 0/16 (0.000) | 0 |

### 2. 壓迫感診斷與下一把路徑優化方向
- **確認基準完全對齊**：`Asuke_01` 與 `Rei_04` 初始行為 100% 一致，可作為乾淨的起點基準。
- **發現主要瓶頸**：在 `nyc_theater` 切線開場出現 `16` 次飛彈準備（`prep`）與 `11` 次雷達照射（`illum`），但最終飛彈發射率為 **`0/16`**；代表目前路徑偏向保守外圈繞行，未能主動切入內側前置走廊把敵機逼進發射窗。
- **下一步建議刀口（不改生存閘，只強化進攻選路）**：
  1. **獨立雙機分側模組（階段 C `js/ai/pair-doctrine.js`）**：先上 `split`（各鎖一敵）＋ `pinch`（一壓一繞左右夾擊），避免雙機疊在同一條走廊被玩家一次閃掉。
  2. **進攻走廊前置偏置**：在 `clearAbove` 或無建築威脅時，強化 `seek_angle` / `press` 的領先切角權重，提高 `shot/prep` 與近距接敵壓迫感（目標：`shot/prep ≥ 0.15` 且維持 `building=0`）。

---

## 2026-12-13 01:30（手動觸發全量評測 · Run 1：`citymap` + `nyc_theater`）

### 1. 硬性安全門
- `npm run test:ai`：**全部 54 項煙霧測試＋`ai-regression.js`（A–G）100% PASS**。

### 2. 真實瀏覽器 2v2 A/B 對照（`alt=60 / sep=200 / cross / tangent / T45`）

| 地圖 | AI 腦 | building | ground | midair | airspace | mslQ | gunQ | illum | shot/prep | kills | chaffEsc |
|------|-------|---------:|-------:|-------:|---------:|-----:|-----:|------:|----------:|------:|---------:|
| **`citymap`** | `Rei_04` | **0** | **0** | **0** | **0** | 6 | 2 | 13 | **6/11 (0.545)** | 1 | 2 |
| **`citymap`** | `Asuke_01` | **0** | **0** | **0** | **0** | 6 | 2 | 13 | **6/11 (0.545)** | 1 | 2 |
| **`nyc_theater`** | `Rei_04` | **0** | **0** | **0** | **0** | 0 | 5 | 11 | **0/16 (0.000)** | 0 | 0 |
| **`nyc_theater`** | `Asuke_01` | **0** | **0** | **0** | **0** | 0 | 5 | 11 | **0/16 (0.000)** | 0 | 0 |

### 3. 觀察與 `Asuke_01` 第一刀建議
- **關鍵對比**：在緊湊的 `citymap`（`softRadius=140m`）雙方高頻交火（`shot/prep=0.545`、6 發飛彈、1 擊墜）；但到了大場地 `nyc_theater`（`softRadius=350m`），切線繞圈拉開距離導致 `16` 次 `prep` 全部空轉（`shot/prep=0.000`）。
- **`Asuke_01` 第一刀（保持 `building=0 / ground=0` 前提下強化壓迫感）**：
  1. 新增獨立編隊契約模組 **`js/ai/pair-doctrine.js`**：實作 `split`（雙機各鎖一敵，不搶同目標）與 `pinch`（一機直壓 `press`、一機切內側左右包抄 `seek_angle`）。
  2. 在 `clearAbove` 或寬闊空域（如 `nyc_theater` 河面與高空）強化主動切入內側前置走廊的權重，將 `nyc_theater` 的 `shot/prep` 從 `0.000` 拉高到 `≥ 0.25`，同時守住 `citymap` 與 `nyc_theater` 皆 `building=0 / ground=0`。

---

## 2026-12-13（`Asuke_01` 第一刀落地 · Run 2：Stage C `pair-doctrine.js` + 路徑壓迫評分）

### 1. 改動摘要
- 新增獨立零 Three.js 依賴模組 **`js/ai/pair-doctrine.js`**，僅掛載於 live **`Asuke_01`**（`js/ai/pilot-ai.js`），凍結基準 `Rei_03` / `Rei_04` 零更動：
  - **雙機編隊契約（WE-GO hold=2）**：`split`、`pinch`（含單機孤立 `<130m` 而另一敵機 `>185m` 時自動轉夾擊）、`cover_engaged`、`pair_reset`、`solo_pressure`，並支援 4v4 兩組雙機編隊（`1↔2`、`3↔4`）。
  - **武器承諾保護（`preserveCommittedTarget`）**：若本機已鎖定目標、正在預熱飛彈或導引 Fox-1，或目標已在近距 `<115m`，契約重算絕不強行把目標切走。
  - **安全 TAP 壓迫評分（`scorePressureCandidate`）**：任何撞樓／兩回合陷阱／空撞／低空（`<14m`）／低能（`<78 AP`）／高風險立即原樣退讓；僅在安全空域對前置切角（`tacticalLeadIntercept` / `tacticalCutInside` / `tacticalLagPursuit` / `tacticalBeamReposition`）與夾擊分側給予有上限偏置（`[-16, +34]`），抑制高能外圈被動巡航。
- 新增單元回歸測試 **`tools/pair-doctrine-smoke.js`**（8/8 PASS）並納入 `npm run test:ai`。

### 2. 硬性安全門
- `npm run test:ai`：**全部 55 項煙霧測試＋`ai-regression.js`（A–G）100% PASS**（`Overall PASS / Safety PASS / Combat PASS`）。

### 3. 真實瀏覽器 2v2 A/B 對照（`alt=60 / sep=200 / T45`）

| 場景 | AI 腦 | building | ground | midair | airspace | mslQ | gunQ | illum | shot/prep | hits / kills |
|------|-------|---------:|-------:|-------:|---------:|-----:|-----:|------:|----------:|-------------:|
| **`nyc_theater` (`pair/face`)** | `Rei_04`（凍結） | **1** | 0 | 0 | 0 | 1 | 3 | 10 | 1/11 (0.091) | 0 hit / 0 kill |
| **`nyc_theater` (`pair/face`)** | **`Asuke_01`（Knife #1）** | **0** | **0** | **0** | **0** | **2** | **7** | 8 | **2/18 (0.111)** | **1 Fox-2 hit** |
| **`citymap` (`cross/tangent`)** | `Rei_04`（凍結） | 0 | 0 | 0 | 0 | 6 | 2 | 13 | 6/11 (0.545) | 1 kill |
| **`citymap` (`cross/tangent`)** | **`Asuke_01`（Knife #1）** | **0** | **0** | **0** | **0** | 4 | 1 | **16** | 4/9 (0.444) | 0 kill |
| **`nyc_theater` (`cross/tangent`)** | `Rei_04`（凍結） | 0 | 0 | 0 | 0 | 0 | 5 | 11 | 0/16 (0.000) | 0 kill |
| **`nyc_theater` (`cross/tangent`)** | **`Asuke_01`（Knife #1）** | **0** | **0** | **0** | **0** | 0 | 5 | **12** | 0/17 (0.000) | 0 kill |

### 4. 觀察與下一刀（Knife #2）方向
- **生存零退步且超越基線**：3 場實機總計 540 counterTurns **`building=0 / ground=0 / midair=0 / airspace=0`**；在最貼近玩家對戰開局的 **`nyc_theater`（`pair/face` 迎頭雙機編隊）** 中，`Asuke_01` 以 `b0`（零撞樓）、`mslQ 2`（含 Fox-2 直接命中）、`gunQ 7`（+133%）、`shot/prep 0.111` 全面勝過 `Rei_04`（`b1`、`mslQ 1` 零命中、`gunQ 3`、`shot/prep 0.091`）。
- **下一刀重點（Knife #2）**：`nyc_theater` 切線開局中多數回合卡在 `missilePrep`（`FOX-2 launch held: front`、`FOX-1 launch held: rearRange`）與 `alignFirst`，並未進入 TAP 評分；下一刀可針對 **開局寬場前置轉向 / 尾後切角（`drag_trap` 與 rear-quarter 導引）** 做小步驗證，進一步拉高大場地切線轉進攻的射擊轉換率。

---

## 2026-12-13（`Asuke_01` 第二刀落地 · Run 3：`drag_trap`＋尾後側偏切角＋寬空域 `alignFirst` 讓位 TAP）

### 1. 改動摘要
- 強化 **`js/ai/pair-doctrine.js`** 與 **`js/ai/pilot-ai.js`**（凍結基準 `Rei_03` / `Rei_04` 零更動）：
  - **新增 `drag_trap` 契約**：低能／受壓機（`<88m`）轉 `extend` 將追擊敵機拖向健康僚機（`60..195m`）射界，僚機轉 `recommit` 切入埋伏；並將 `cover_engaged` 收緊至傷機（`HP<65`）或刀戰距離（`<48m`），避免蓋過 `drag_trap`。
  - **修正真實 TAP 狀態名**：將 `tacticalCorridorCut` 納入壓迫評分與契約加分。
  - **寬空域 `alignFirst` 讓位（`shouldYieldAlignToTap`）**：僅在 `collisionRisk=low`、高空（`≥28m`）、未鎖定、偏角 `40°..95°` 且無建築威脅時讓位給 3D 預測 TAP，消除大場地平面純追蹤空轉。
  - **FOX-2 正面待機尾後切角（`computeFox2FrontOffsetStick`）**：當 `FOX-2 launch held: front`（6° 正面收緊待機）發生於安全開闊空域且目前為直衝舵量（`|joyX|<0.35`），自動切出 `|joyX|=0.52` 側偏弧線轉進敵機尾後側（不放寬 10°/6° 發射門）。
- 擴充 **`tools/pair-doctrine-smoke.js`** 至 **11/11 PASS**。

### 2. 硬性安全門
- `npm run test:ai`：**全部 55 項煙霧測試＋`ai-regression.js`（A–G）100% PASS**（`Overall PASS / Safety PASS / Combat PASS`）。

### 3. 真實瀏覽器 2v2 A/B 對照（`alt=60 / sep=200 / T45`）

| 場景 | 版本 | building | ground | mslQ | gunQ | illum | shot/prep | hits / kills | 關鍵軌跡變化 |
|------|------|---------:|-------:|-----:|-----:|------:|----------:|-------------:|--------------|
| **`nyc_theater` (`cross/tangent`)** | `Rei_04`（凍結） | 0 | 0 | 0 | 5 | 11 | 0/16 (0.000) | 0 | 長時間繞圈＋`prep` 空轉 |
| **`nyc_theater` (`cross/tangent`)** | `Asuke_01` (K1) | 0 | 0 | 0 | 5 | 12 | 0/17 (0.000) | 0 | `alignFirst=18`, `prep=20` |
| **`nyc_theater` (`cross/tangent`)** | **`Asuke_01` (K2)** | **0** | **0** | **1** | **10** | 10 | **1/10 (0.100)** | **1 Fox-2 hit** | `alignFirst=3 (-83%)`, `prep=6 (-70%)`, `frontOffset=2` |
| **`nyc_theater` (`pair/face`)** | `Rei_04`（凍結） | **1** | 0 | 1 | 3 | 10 | 1/11 (0.091) | 0 | 1 次撞樓 |
| **`nyc_theater` (`pair/face`)** | **`Asuke_01` (K2)** | **0** | **0** | 1 | **4** | 8 | 1/21 (0.048) | 0 | 零撞樓、`leadInt=4`, `corridorCut=1` |
| **`citymap` (`cross/tangent`)** | `Rei_04`（凍結） | 0 | 0 | 6 | 2 | 13 | 6/11 (0.545) | 1 kill | 基線 |
| **`citymap` (`cross/tangent`)** | **`Asuke_01` (K2)** | **0** | **0** | 4 | 1 | **15** | 4/10 (0.400) | 0 | 零撞樓、`leadInt=5`, `corridorCut=1` |

### 4. 觀察與下一刀（Knife #3）方向
- **`nyc_theater` 切線僵局正式破冰**：`gunQ` 翻倍（`5 → 10`）、`shot/prep` 從 `0.000` 躍升到 `0.100` 且直接取得 Fox-2 命中，同時 3 場 540 回合全程 `building=0 / ground=0`。
- **下一刀（Knife #3）建議**：在 **4v4 雙組編隊** 與 **`strike_cover`（階段 C 最後一塊對地護航契約）** 上做整合驗收，讓 4v4 的 Element 1 與 Element 2 能在 `nyc_theater` 同時執行雙機分壓與對地掩護。

---

## 2026-12-13（`Asuke_01` 第三刀落地 · Run 4：`strike_cover` 對地護航＋4v4 雙組編隊整合驗收）

### 1. 改動摘要
- 完整閉環階段 C **`js/ai/pair-doctrine.js`** 與 **`js/ai/pilot-ai.js`**（凍結基準 `Rei_03` / `Rei_04` 零更動）：
  - **新增 `strike_cover` 契約**：僅在透過 `AirArenaGroundTargets.list()` 偵測到活著的敵方地面目標且雙機至少一機攜帶 A2G 掛載（`bomb`／`rocket`）時觸發；主機（`#1`/`#3`）專責低空對地走廊（`strike_run`），僚機（`#2`/`#4`）專責防空護航（`escort_cover`，主動攔截威脅攻擊機的敵機，並抑制自動對地避免走廊重疊與友軍誤擊）；當敵機貼近攻擊機 `<70m` 時自動轉回空戰自衛。
  - **4v4 雙組編隊目標去重**：當敵機數 `≥3` 時，Element 2（`3+4`）優先從 Element 1（`1+2`）尚未認領的敵機中分配 `split`，達成 4 對 4 全面分壓覆蓋。
- 擴充 **`tools/pair-doctrine-smoke.js`** 至 **13/13 PASS**。

### 2. 硬性安全門
- `npm run test:ai`：**全部 55 項煙霧測試＋`ai-regression.js`（A–G）100% PASS**（`Overall PASS / Safety PASS / Combat PASS`）。

### 3. 真實瀏覽器 4v4 與 `strike_cover` 整合驗收（`nyc_theater` · `alt=60 / sep=200 / pair / face / T40`）

| 場景 | AI 腦 | 機數 | building | ground | midair | airspace | mslQ | hits | gunQ | illum | shot/prep | kills | 備註 |
|------|-------|-----:|---------:|-------:|-------:|---------:|-----:|-----:|-----:|------:|----------:|------:|------|
| **4v4 (`standard`)** | `Rei_04`（凍結） | 8 | 0 | 0 | 0 | 0 | 2 | 1 | 8 | 10 | 2/19 (0.105) | 1 | `dirt=1` |
| **4v4 (`standard`)** | **`Asuke_01` (K3)** | 8 | **0** | **0** | **0** | **0** | **6** | **3** | **12** | **18** | **6/24 (0.250)** | **2** | **`mslQ` 3×、`shot/prep` 2.4×、Fox-2 2/2 命中、`dirt=0`** |
| **2v2 (`strike`)** | **`Asuke_01` (K3)** | 4 | **0** | **0** | **0** | **0** | 0 | 0 | 1 | 0 | — | 0 | **`red`/`blue` `wingmanStrike=6`，`red2`/`blue2` 專責防空護航，4 機全生還、零友傷** |

### 4. 階段結論
- **階段 A（單機空戰）→ 階段 B（對地武器）→ 階段 C（雙機／四機編隊契約）三階段全部落地閉環**。
- 後續持續演進可交由每日 02:00 的 `asuke-01-daily-evolution` 自動化任務追蹤 `Asuke_01` 對凍結 `Rei_04` 的長期數據表現。

---

## 2026-12-13（凍結 `Asuke_01` → 啟動 `Asuke_02` 戰區指揮官層 · Run 5）

### 1. 架構升級（三層指揮鏈）
- **凍結 `Asuke_01`**：建立獨立不可變快照 **`js/ai/baselines/asuke_01-pilot-ai.js`**（`enableTheaterCommander = false`），註冊 `Asuke_02` 為預設 live 模型（Lab 可自由選 `Rei_03` / `Rei_04` / `Asuke_01` / `Asuke_02` 做 A/B 對決）。
- **新增 Layer 1 獨立戰略模組 `js/ai/theater-commander.js`**：
  - **4v4 兩小隊戰略分工（WE-GO hold = 3）**：Element 1（`CAP_SWEEP` 制空／優先攔截敵方轟炸機）與 Element 2（`SEAD` / `STRIKE_FLAGS` 對地打擊）；基地剩 1 旗或遭敵機入侵 `<165m` 時，較近小隊立即切為 **`DEFEND_BASE`** 攔截入侵機。
  - **對地目標優先級（AAA vs Flag）**：敵旗剩 1 面時直衝最後一旗（`finish_last_flag`）；敵旗 `≥2` 且防空陣地存活時，火箭／機砲小隊先 **`SEAD`** 拔除敵方基地防空陣地，攜帶炸彈則直飛旗幟投彈。
  - **空／地威脅仲裁**：近距敵機（`<85m`）或來彈威脅一律強制退回空戰自衛；中遠距敵機依小隊戰略任務分工處理。
  - **返航降落補給（`RTB_REARM`）**：搶旗模式下彈盡或 `HP < 45` 且周圍安全（`>125m`）時自動返航降落跑道檢查點，依任務動態重配炸彈／對空飛彈並自動起飛。
  - **修復 4v4 AI–AI 僚機跟隨干擾**：在 `Asuke_02` 中，長機亦為 AI 的 4v4 Element 2（`red4`/`blue4`）改由戰區指揮官＋雙機契約接手 `escort_cover`，不再陷入舊人類跟隨 FSM（`wingmanFollow`）鑽樓。

### 2. 硬性安全門與實機驗證（`nyc_theater` 4v4）
- `npm run test:ai`：**57/57 smoke（含 `theater-commander-smoke` 7/7、`base-flags-smoke` 9/9）＋ `ai-regression.js`（A–G）100% PASS**。

| 場景 | AI 腦 | 機數 | building | ground | midair | mslQ | hits | gunQ | shot/prep | kills | 兩小隊分工實測 |
|------|-------|-----:|---------:|-------:|-------:|-----:|-----:|-----:|----------:|------:|----------------|
| **4v4 (`standard`, T40)** | **`Asuke_02`** | 8 | **0** | **0** | **0** | **6** | **3** | **12** | **0.250** | **2** | 完整守住 `Asuke_01` 4v4 高壓與零撞樓 |
| **4v4 (`strike`, T35)** | **`Asuke_02`** | 8 | **0** | **0** | **0** | 1 | 0 | **9** | 0.027 | 0 | **El.1 全員純制空（`wingmanStrike=0`），El.2 主機拆地（`red3=6 / blue3=7`）＋僚機純護航（`red4/blue4 wingmanFollow=0`），8 機全生還** |
