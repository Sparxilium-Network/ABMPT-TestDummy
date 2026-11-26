# 開發說明

> 最後修改：2026-11-27 ｜ 基於 commit：`aaae462`

## 指令

```powershell
npm run build   # tsc 編譯到 dist/
npm test        # 執行 dist/test/ 下的單元測試（需先 build）
```

MCP 端到端 smoke test（需先 build）：

```powershell
$env:CALLS='[["bot-status",{}],["run-command",{"command":"/help"}]]'; node scripts/smoke.mjs --host 127.0.0.1 --port 25565
```

## 架構

| 檔案 | 職責 |
|------|------|
| `src/main.ts` | 進入點：解析參數、建立 MCP server（stdio）、啟動機器人、處理關閉 |
| `src/stdio-guard.ts` | 把所有 `console.*` 導向 stderr。必須最先 import |
| `src/config.ts` | CLI 參數解析與驗證（`node:util` 的 `parseArgs`） |
| `src/logger.ts` | 只寫 stderr 的 logger |
| `src/bot-manager.ts` | mineflayer 連線生命週期：連線、自動重連、手動斷線/重連、把事件寫進訊息紀錄 |
| `src/message-log.ts` | 有容量上限的訊息紀錄，提供 id 游標查詢與 `waitFor` |
| `src/text.ts` | 把 JSON 字串、chat component、NBT component 轉成純文字，並移除 `§` 色碼 |
| `src/tools.ts` | 所有 MCP 工具的定義 |

### 訊息來源

訊息紀錄收的是 mineflayer 的 `message` 事件，而不是 `chat` 事件。`chat` 只涵蓋玩家公開聊天，`message` 則涵蓋伺服器送來的所有聊天封包：

| `message` 的 position | 紀錄類型 |
|-----------------------|----------|
| `chat` | `chat` |
| `system` | `system`（指令回饋、插件訊息、廣播、私訊） |
| `game_info` | `actionbar` |

另外也會記錄 `title` 事件（`title` / `subtitle`），以及 `event` 類型的機器人事件（spawn、respawn、death、kick、上線後的斷線）。連線失敗只寫 stderr，不寫進訊息紀錄。

### 游標

每筆紀錄都有遞增的 `id`。`send-chat`、`run-command` 會回傳送出前的 `cursor`，把它當 `sinceId` 傳給 `read-chat` 或 `wait-for-message`，就只會看到之後的訊息。

### stdout 規則

stdio 模式下，stdout 只能給 MCP 的 JSON-RPC 使用。新增程式碼時不要直接寫 `process.stdout`；要輸出 log 請用 `Logger`。

## 新增工具

在 `src/tools.ts` 的 `registerTools` 裡呼叫 `server.registerTool`。需要機器人時先 `await manager.waitOnline()`，錯誤用 `fail()` 回傳，讓 client 拿到 `isError: true`。
