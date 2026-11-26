# 開發說明

> 最後修改：2026-11-27 ｜ 基於 commit：`a499f0e`

相關文件：[設定 AI 用戶端](CLIENT-SETUP.md)、[MCP 工具一覽](MCP-TOOLS.md)。新增或修改工具時，要同步更新 MCP-TOOLS.md。

## 架構

單一 Node.js 程序，一個程序對應一個機器人：

```
AI 用戶端 ──stdio（JSON-RPC）──► McpServer（@modelcontextprotocol/sdk）
                                   │  tools.ts
                                   ▼
                              BotManager ──TCP──► Minecraft 伺服器（離線模式）
                                   │  mineflayer 事件 + 原始封包
                                   ▼
                              MessageLog（環形緩衝，id 游標，waitFor）
```

- 程序啟動後，先連上 MCP transport，再讓機器人自動連線。stdin 關閉時（用戶端結束）會讓機器人離線，然後結束程序。
- stdout 只給 MCP 的 JSON-RPC 使用。`stdio-guard.ts` 會把所有 `console.*` 導向 stderr，必須是第一個 import；要輸出 log 請用 `Logger`，不要直接寫 `process.stdout`。
- 不開任何連接埠，也不處理任何帳號憑證（固定使用 `auth: 'offline'`）。

## 目錄

| 路徑 | 內容 |
|---|---|
| `src/` | 程式碼（見下表） |
| `src/test/` | 單元測試（`node:test`） |
| `scripts/smoke.mjs` | MCP 端到端 smoke test：以 stdio 啟動 `dist/main.js`，依序呼叫 `CALLS` 環境變數中的工具 |
| `scripts/licenses.mjs` | 從 `package-lock.json` 產生第三方授權清單，並檢查授權允許清單 |
| `licenses/THIRD_PARTY_LICENSES.md` | 產生出來的第三方授權清單與授權全文（不要手動修改） |
| `THIRD_PARTY_NOTICES.md` | 手寫的第三方聲明：發布形式、需要特別說明的套件、設計參考、商標 |
| `dist/` | 編譯輸出（不進版本控制） |

## 模組

| 檔案 | 職責 |
|---|---|
| `src/main.ts` | 進入點：解析參數、建立 MCP server、啟動機器人、處理關閉 |
| `src/stdio-guard.ts` | 把所有 `console.*` 導向 stderr |
| `src/config.ts` | CLI 參數解析與驗證（使用 `node:util` 的 `parseArgs`） |
| `src/logger.ts` | 只寫 stderr 的 logger |
| `src/bot-manager.ts` | mineflayer 連線生命週期（連線、自動重連、手動斷線與重連），並把收到的訊息與事件寫進 `MessageLog` |
| `src/message-log.ts` | 有容量上限的訊息紀錄：id 游標查詢、`waitFor` |
| `src/text.ts` | 把 JSON 字串、chat component、NBT component 轉成純文字或 JSON，並去掉 `§` 色碼 |
| `src/tools.ts` | 所有 MCP 工具的定義 |

## 建置與測試

```sh
npm run build   # tsc 編譯到 dist/
npm test        # 執行 dist/test/ 下的單元測試（需要先 build）
```

smoke test（需要先 build）：

```powershell
$env:CALLS='[["bot-status",{}],["run-command",{"command":"/help"}]]'; node scripts/smoke.mjs --host <主機> --port <遊戲埠> --username TestDummy_9
```

## 授權

- 本專案以 `AGPL-3.0-or-later` 授權，`package.json` 的 `license` 欄位也是這個值。
- 每個原始碼檔案的開頭都要有 `// SPDX-License-Identifier: AGPL-3.0-or-later`；有 shebang 的檔案，放在 shebang 的下一行。
- 新增、移除或升級相依套件（只要 `package-lock.json` 有變動）後，執行：

  ```sh
  npm run licenses         # 重新產生 licenses/THIRD_PARTY_LICENSES.md
  npm run licenses:check   # 檢查授權允許清單，以及檔案是否已更新
  ```

- 允許的授權定義在 `scripts/licenses.mjs` 的 `ALLOWED`，都與 AGPL v3 相容。授權不在清單內的套件，要先人工審查：確認相容時加進 `EXCEPTIONS` 並附上說明，同時更新 `THIRD_PARTY_NOTICES.md`；不相容就不能使用。
- 參考其他專案的設計時，不要直接複製程式碼。如果真的需要引入第三方程式碼，要保留原本的版權與授權聲明，並記錄在 `THIRD_PARTY_NOTICES.md`。

## 訊息來源

訊息紀錄使用 mineflayer 的 `message` 事件，而不是 `chat` 事件。`chat` 只涵蓋玩家的公開聊天，`message` 則涵蓋伺服器送來的所有聊天封包：

| `message` 的 position | 紀錄類型 |
|---|---|
| `chat` | `chat` |
| `system` | `system` |
| `game_info` | `actionbar` |

1.17 以後的協定把 action bar 和 title 拆成獨立的封包。mineflayer 不處理 `action_bar`，而 `title` 事件會把 NBT component 弄壞，所以這些直接監聽原始封包：

| 封包 | 紀錄類型 |
|---|---|
| `action_bar` | `actionbar` |
| `set_title_text` | `title` |
| `set_title_subtitle` | `subtitle` |

只有 1.17 以前的伺服器才會用 mineflayer 的 `title` 事件。

`json` 欄位：prismarine-chat 的 `_sanitizeJson` 會丟掉它不認得的欄位（例如 1.21.5 以後的 `click_event`、`hover_event`），所以系統訊息的 `json` 是從原始 `system_chat` 封包取出的，NBT 會先轉成 JSON。這個監聽器用 `prependListener` 註冊，確保它比 mineflayer 發出 `message` 事件更早執行。

連線失敗只寫到 stderr，不寫進訊息紀錄，避免伺服器沒開時，重連循環把真正的訊息洗掉。

## 自動重連

斷線後，從 `--reconnect-delay` 開始指數退避，最長 60 秒，另外加上隨機延遲；spawn 成功後歸零。不用固定間隔是因為 Paper 預設同一個 IP 的兩次連線至少要隔 4 秒，而且每次被拒的連線都會重新計時，多個機器人從同一台機器連線時，固定間隔可能永遠連不進去。

`bot.quit` 要等 mineflayer 的內部插件載入後才會存在，所以斷線時一律透過 `endBot()`，在還沒載入時改用 `bot._client.end`。

## 新增工具

在 `src/tools.ts` 的 `registerTools` 裡呼叫 `server.registerTool`：

- 需要機器人在線時，先 `await manager.waitOnline()`。
- 錯誤用 `fail()` 回傳，讓用戶端收到 `isError: true`。
- 會引發伺服器回應的操作，先記下 `log.lastId` 當游標，回傳之後收到的訊息。
- 完成後同步更新 [MCP-TOOLS.md](MCP-TOOLS.md)。
