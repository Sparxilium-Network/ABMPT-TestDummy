# 開發說明

> 最後修改：2026-11-27 ｜ 基於 commit：`0e652a0`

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

新版協定（1.17+）把 action bar 和 title 拆成獨立的封包，mineflayer 不處理 `action_bar`，`title` 事件也會把 NBT component 弄壞。所以這些都直接監聽原始封包：

| 封包 | 紀錄類型 |
|------|----------|
| `action_bar` | `actionbar` |
| `set_title_text` | `title` |
| `set_title_subtitle` | `subtitle` |

1.17 以前的舊伺服器才會改用 mineflayer 的 `title` 事件。

`json` 欄位：prismarine-chat 會丟掉它不認得的 key（例如 1.21.5+ 的 `click_event`、`hover_event`），所以系統訊息的 `json` 取自原始的 `system_chat` 封包（NBT 會先轉成 JSON），保留伺服器送來的所有欄位。這個監聽器用 `prependListener` 註冊，才會比 mineflayer 發出 `message` 事件更早執行。

另外還會記錄 `event` 類型的機器人事件：spawn、respawn、death、kick、上線後的斷線。連線失敗只寫到 stderr，不寫進訊息紀錄。

### 自動重連

斷線後會依 `--reconnect-delay` 指數退避，最長 60 秒，另外加上隨機延遲，spawn 成功後歸零。之所以不用固定間隔，是因為 Paper 預設同一個 IP 的兩次連線至少要間隔 4 秒，每次被拒的連線都會重新計時；多個機器人從同一台機器連線時，固定間隔可能永遠進不去。

### 游標

每筆紀錄都有遞增的 `id`。`send-chat`、`run-command` 會回傳送出前的 `cursor`，把它當 `sinceId` 傳給 `read-chat` 或 `wait-for-message`，就只會看到之後的訊息。

### stdout 規則

stdio 模式下，stdout 只能給 MCP 的 JSON-RPC 使用。新增程式碼時不要直接寫 `process.stdout`；要輸出 log 請用 `Logger`。

## 新增工具

在 `src/tools.ts` 的 `registerTools` 裡呼叫 `server.registerTool`。需要機器人時先 `await manager.waitOnline()`，錯誤用 `fail()` 回傳，讓 client 拿到 `isError: true`。
