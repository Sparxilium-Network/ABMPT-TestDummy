# 專案範圍

2026-11-27

- ABMPT-TestDummy 是以 Docker 部署的**中央 MCP 服務**：AI 透過 HTTP 連線，自行建立、操作、移除 Minecraft 測試機器人。只有這一種執行方式，沒有 stdio 模式（使用者決定，見 `central-service.md`）。
- 專案名稱為 ABMPT-TestDummy（2026-11-27 使用者更正，原本誤寫為 ABMBT）。token 的環境變數用 `ABMPT_TESTDUMMY_TOKEN`，避免與 ABMPT 自己的 `ABMPT_TOKEN` 撞名（使用者決定）。compose 服務與容器使用者名稱為 `testdummy`。
- 定位：大規模插件測試用，不適合一般使用者；README 推薦一般使用者改用 yuniko-software/minecraft-mcp-server（使用者指示）。
- 不 fork yuniko-software/minecraft-mcp-server，改為自製精簡版。理由：原版 read-chat 只監聽 `chat` 事件，讀不到系統訊息；原版還依賴 pathfinder、crafting 等插件開發用不到的功能，升級 mineflayer 時容易壞。
- 訊息來源用 `message` 事件（涵蓋 chat/system/game_info），另外直接監聽 title／action bar 原始封包與 bot 事件；不同時監聽 `chat`，避免重複。
- 工具以插件測試為主：建立／列出／移除機器人、狀態、聊天／指令、訊息讀取與等待、背包、GUI 操作、重連／斷線。移動、挖掘、放置、手持物品使用尚未實作。
- GUI 點擊只支援左鍵、右鍵與 Shift；中鍵、數字鍵換快捷欄、雙擊收集、拖曳、丟棄尚未實作。
- 只支援離線模式（`auth: 'offline'`），不接受密碼或 Microsoft 帳號，避免處理 secret。
- setup 印出與文件中的 MCP 伺服器名稱預設為 `ABMPT-TestDummy`（使用者指示）。
- 相依版本：mineflayer 4.39.0、@modelcontextprotocol/sdk 1.32.x、zod 4、TypeScript 7。CLI 解析用 `node:util` 的 `parseArgs`。
- 連線失敗不寫入訊息紀錄（只寫 stderr），避免伺服器沒開時重連迴圈洗掉真正的訊息。
