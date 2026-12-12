# 專案範圍

2026-11-27

- ABMPT-TestDummy 是以 Docker 部署的**中央 MCP 服務**：AI 透過 HTTP 連線，自行建立、操作、移除 Minecraft 測試機器人。只有這一種執行方式，沒有 stdio 模式（使用者決定，見 `central-service.md`）。
- 專案名稱為 ABMPT-TestDummy（2026-11-27 使用者更正，原本誤寫為 ABMBT）。token 的環境變數用 `ABMPT_TESTDUMMY_TOKEN`，避免與 ABMPT 自己的 `ABMPT_TOKEN` 撞名（使用者決定）。compose 服務與容器使用者名稱為 `testdummy`。
- 定位：大規模插件測試用，不適合一般使用者；README 推薦一般使用者改用 yuniko-software/minecraft-mcp-server（使用者指示）。
- 不 fork yuniko-software/minecraft-mcp-server，改為自製精簡版。理由：原版 read-chat 只監聽 `chat` 事件，讀不到系統訊息；原版還依賴 pathfinder、crafting 等插件開發用不到的功能，升級 mineflayer 時容易壞。
- 訊息來源用 `message` 事件（涵蓋 chat/system/game_info），另外直接監聽 title／action bar 原始封包與 bot 事件；不同時監聽 `chat`，避免重複。
- 工具以插件測試為主，共 32 個（清單與用法見 docs/MCP-TOOLS.md）：機器人管理、狀態、聊天／指令／訊息、GUI、HUD、物品、方塊、實體、交易、釣魚、重連／斷線。工具依功能分檔：`tools.ts`（機器人、訊息、GUI）、`tools-hud.ts`、`tools-items.ts`、`tools-world.ts`、`tools-entities.ts`，共用的輔助函式在 `tool-kit.ts`。
- 擴充互動工具（2026-12-09 使用者指定清單，分段實作）：`get-hud`、手持與使用物品、丟物品、轉頭、用戶端設定、方塊查詢／尋找／右鍵／挖掘／放置／放置實體、寫告示牌、實體列表／右鍵／攻擊、交易、釣魚；`bot-status` 加上經驗、氧氣、時間、天氣。**走路與尋路不做，改用 `tp`，並在使用文件中說明**（使用者指示）。不選擇改寫成 Rust（使用者詢問後決定繼續用 TypeScript），改為把工具依功能拆成多個檔案。
- HUD 自己讀原始封包（`src/hud.ts`）：mineflayer 的計分板會丟掉 1.20.3 以後每行的顯示名稱與數字格式。互動照真人玩家的觸及距離（方塊 4.5、實體 3，創造模式 5）。`dig-block` 以伺服器的 `block_change` 判斷結果，因為 mineflayer 挖完會先把本地方塊設成空氣，被保護擋下時會誤報成功。`place-entity` 不用 mineflayer 的 `placeEntity`（只支援少數物品，1.21.2 以後的船名也對不上），改為對方塊使用手上物品並觀察新出現的實體。交易不用 `openVillager`（只接受村民），改為讀 `trade_list` 封包、送 `select_trade` 並點結果格，同時補上 mineflayer 點擊交易視窗需要的 `window.selectedTrade`。26.1 起實體互動只有一種封包，右鍵只送一次（舊版照原版送 interact_at 與 interact）。
- Folia 停用計分板、隊伍與 boss bar 的指令與 Bukkit API，HUD 改在 Paper 26.2 實例上實測（使用者提供 Paper 核心）。保護插件測試用 Residence，經濟由使用者自己的 NextEco（需要 EssentialsI18N）加 VaultUnlocked 提供（使用者指示）。
- 顏色與格式（2026-12-09 使用者要求解決）：訊息與物品文字工具加上 `format`（`plain` 預設／`tagged`），`tagged` 輸出類似 MiniMessage 的標記，方便和插件設定檔比對。漸層不還原成 `<gradient>`；文字中的 `<` 寫成 `\<`；物品名稱與 lore 套用客戶端預設樣式（自訂名稱斜體、lore 暗紫色斜體），反映玩家實際看到的樣子。點擊／懸停事件不在 tagged 裡，仍用 `includeJson`。轉換在 `src/format.ts`，是純函式。
- 聊天按鈕（2026-12-09 使用者決定範圍）：`click-chat` 支援 `run_command`（含 Paper callback）、`custom`、`suggest_command`、Shift 點擊 `insertion`，`open_url`／`copy_to_clipboard` 只回報；`open_file`、`change_page`、`show_dialog` 不做（使用者指示）。有按鈕的訊息在讀取類工具中預設列出 `button [n]` 行。`custom_click_action` 封包手動組成：payload 是加長度前綴的 optional 網路 NBT（沒有時為 TAG_End），minecraft-data 的定義（option + NBT）會被伺服器拒絕。payload 要照原始 NBT 送回：prismarine-chat 轉 JSON 時會把 int array 變成 hex 字串（Paper callback 的 id 就是 int array），所以 `text.ts` 在轉換時把原始 payload 標籤以不可列舉屬性掛在 click event 上。
- 測試插件 `test-plugin/click-probe`（2026-12-09 使用者同意自製小插件測試）：只用於開發驗證，不隨服務發布，測完從實例移除。
- GUI 點擊（2026-12-13 使用者要求全部加上）：`click-window` 的 `click` 支援左右鍵、Shift、中鍵、數字鍵、F 換副手、Q／Ctrl+Q、雙擊、拖曳，以及 `slot: -999` 點視窗外；保留舊的 `button` + `shift`。中鍵照原版客戶端只在創造模式送出（反組譯 26.3 客戶端 `AbstractContainerScreen.mouseClicked`：中鍵需要 `hasInfiniteMaterials()`），其他模式回錯誤，`force: true` 才強制送出。mineflayer 沒實作的模式（副手、雙擊、拖曳）以及 2–4 模式由 `window-click.ts` 直接送 container_click，stateId 用 -1 讓伺服器回送完整視窗。雙擊照原版：先左鍵，游標若被伺服器清空（插件取消）再左鍵一次，最後 PICKUP_ALL。
- 只支援離線模式（`auth: 'offline'`），不接受密碼或 Microsoft 帳號，避免處理 secret。
- setup 印出與文件中的 MCP 伺服器名稱預設為 `ABMPT-TestDummy`（使用者指示）。
- 相依版本：mineflayer 4.39.0、@modelcontextprotocol/sdk 1.32.x、zod 4、TypeScript 7。座標與物品型別直接用 `vec3`、`prismarine-item`（與 mineflayer 用的版本相同，列為直接相依以免依賴間接安裝）。CLI 解析用 `node:util` 的 `parseArgs`。
- 連線失敗不寫入訊息紀錄（只寫 stderr），避免伺服器沒開時重連迴圈洗掉真正的訊息。
- 文件語言（2026-12-12 使用者指示）：README 與 docs 以英文為主，繁體中文版放在 `docs/zh-tw/` 同名檔案（中文 README 為 `docs/zh-tw/README.md`），兩份互相連結、一起更新。README 開頭比照 ABMPT-AdvancedDummy：置中的專案圖示（`assets/ABMPT-TestDummy.png`，使用者提供）、標題與語言切換。`setup.ps1` 是中文，所以指向中文的 CLIENT-SETUP；`setup.sh` 是英文，指向英文版。測試插件 `test-plugin/click-probe/README.md` 仍為中文（只供開發驗證）。
- README 警告比照 ABMPT，定位為類似 XAMPP 的開發用工具（2026-12-10 使用者指示）。MCP 伺服器回報的名稱與 title 為 `ABMPT-TestDummy`。

## 修正上游問題的 patch（2026-12-13）

- 使用者指示：先只做 `tick-end` 一個 patch；setup 要詢問要啟用哪些 patch，或維持純預設。
- 做法：不改 node_modules。patch 是 mineflayer 內部 plugin 修正後的複本（`patches/<名稱>/`），用 `createBot` 的 `plugins` 選項取代同名 plugin；只對製作它的 mineflayer 版本生效，版本不同就略過並警告。config.conf 的 `patches` 設定（config.version 升到 2）。新安裝時 setup 預設建議啟用，舊安裝升級後維持不套用。
- `tick-end`：mineflayer 4.39.0 的 `physics.js` 加上 mineflayer#4137（每個 client tick 結束送 `tick_end`）。等 mineflayer 發佈包含 #4137 的版本後移除。
