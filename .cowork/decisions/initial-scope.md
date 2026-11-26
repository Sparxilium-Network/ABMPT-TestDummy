# 首版範圍決策

2026-11-27

- 不 fork yuniko-software/minecraft-mcp-server（2.0.4），改為自製精簡版，只參考它的連線與 stdio 處理方式。理由：原版 read-chat 只監聽 `chat` 事件，讀不到系統訊息；原版還依賴 pathfinder、crafting 等插件開發用不到的功能，升級 mineflayer 時容易壞。
- 訊息來源改用 `message` 事件（涵蓋 chat/system/game_info），另外收 `title` 事件與 bot 事件。沒有同時監聽 `chat`，避免重複。
- 首批工具以插件測試為主：狀態、聊天/指令、訊息讀取與等待、背包、GUI 操作、重連/斷線。移動、挖掘、放置、手持物品使用延後實作。
- 只支援離線模式（`auth: 'offline'`），不接受密碼或 Microsoft 帳號，避免處理 secret。
- 只提供 stdio transport，不開任何 port。（2026-11-27 `dev/docker-depoly` 分支改為只提供 HTTP 中央服務，見 `central-service.md`。）
- 相依版本：mineflayer 4.39.0、@modelcontextprotocol/sdk 1.32.x、zod 4、TypeScript 7。CLI 解析用 `node:util` 的 `parseArgs`，不使用 yargs。
- 連線失敗不寫入訊息紀錄（只寫 stderr），避免伺服器沒開時重連迴圈洗掉真正的訊息。
