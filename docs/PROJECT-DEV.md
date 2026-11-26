# 開發說明

> 最後修改：2026-11-27 ｜ 基於 commit：`be46d1c`

相關文件：[設定 AI 用戶端](CLIENT-SETUP.md)、[MCP 工具一覽](MCP-TOOLS.md)。新增或修改工具時，要同步更新 MCP-TOOLS.md。

## 架構

單一 Node.js 程序，可以同時管理多個機器人：

```
AI 用戶端 ──stdio 或 HTTP（JSON-RPC）──► McpServer（@modelcontextprotocol/sdk）
                                           │  tools.ts
                                           ▼
                                      BotRegistry（名稱 → 機器人，閒置回收）
                                           │  每個機器人一組
                                           ▼
                              BotManager ──TCP──► Minecraft 伺服器（離線模式）
                                   │  mineflayer 事件 + 原始封包
                                   ▼
                              MessageLog（環形緩衝，id 游標，waitFor）
```

- **stdio 模式**：先連上 stdio transport；有 `--host` 時建立一個初始機器人。stdin 關閉時（用戶端結束）讓所有機器人離線，然後結束程序。stdout 只給 MCP 的 JSON-RPC 使用。`stdio-guard.ts` 會把所有 `console.*` 導向 stderr，必須是第一個 import；要輸出 log 請用 `Logger`，不要直接寫 `process.stdout`。
- **HTTP 模式**（`--http`）：`http-server.ts` 在 `/mcp` 提供 Streamable HTTP。採**無 session** 模式：每個 POST 都建立新的 `McpServer` 與 transport，請求結束就關閉；機器人存在共用的 `BotRegistry` 裡，不屬於任何 MCP session，所以 AI 重新連線後還能操作原本的機器人。驗證方式是比對 `Authorization: Bearer` 與環境變數 `ABMBT_TOKEN`（雜湊後用 `timingSafeEqual`），token 不會寫進 log。
- 不處理任何帳號憑證（固定使用 `auth: 'offline'`）。
- 機器人用名稱識別（不分大小寫）；同一個程序裡名稱不能重複，因為同名的離線帳號連到同一台伺服器會互踢。

## 目錄

| 路徑 | 內容 |
|---|---|
| `src/` | 程式碼（見下表） |
| `src/test/` | 單元測試（`node:test`） |
| `scripts/smoke.mjs` | MCP 端到端 smoke test：以 stdio 啟動 `dist/main.js`（或 `SMOKE_CMD` 指定的指令），或以 `SMOKE_URL` 連到 HTTP 服務，依序呼叫 `CALLS` 環境變數中的工具 |
| `setup.sh`、`setup.ps1` | 安裝腳本：stdio（Node.js 或 Docker 映像檔）或中央服務（產生 `.env`、`docker compose up`），最後印出 MCP 設定範例；兩支腳本的選項與行為要保持一致 |
| `.gitattributes` | 讓 `*.sh` 一律以 LF 換行 |
| `compose.yaml`、`.env.example` | 中央服務的 Docker Compose 設定；實際設定在 `.env`（含 token，不進版本控制） |
| `Dockerfile`、`.dockerignore` | Docker 映像檔：建置階段編譯並跑單元測試，執行階段只含正式相依與 `dist/` |
| `scripts/licenses.mjs` | 從 `package-lock.json` 產生第三方授權清單，並檢查授權允許清單 |
| `licenses/THIRD_PARTY_LICENSES.md` | 產生出來的第三方授權清單與授權全文（不要手動修改） |
| `THIRD_PARTY_NOTICES.md` | 手寫的第三方聲明：發布形式、需要特別說明的套件、設計參考、商標 |
| `dist/` | 編譯輸出（不進版本控制） |

## 模組

| 檔案 | 職責 |
|---|---|
| `src/main.ts` | 進入點：解析參數、建立 `BotRegistry`、依模式啟動 stdio 或 HTTP、處理關閉；MCP `instructions`（含原始碼位置） |
| `src/bot-registry.ts` | 多個機器人的建立、查找（只有一個時可省略名稱）、移除、數量上限、閒置回收 |
| `src/http-server.ts` | HTTP 模式：`/mcp`（token 驗證、無 session）、`/health` |
| `src/stdio-guard.ts` | 把所有 `console.*` 導向 stderr |
| `src/config.ts` | CLI 參數解析與驗證（使用 `node:util` 的 `parseArgs`） |
| `src/logger.ts` | 只寫 stderr 的 logger |
| `src/bot-manager.ts` | 單一機器人的 mineflayer 連線生命週期（連線、自動重連、手動斷線與重連），並把收到的訊息與事件寫進 `MessageLog` |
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

測試 Docker 映像檔（先 `docker build -t abmbt-testdummy:dev .`）：

```powershell
$env:SMOKE_CMD='["docker","run","-i","--rm","abmbt-testdummy:dev"]'; $env:CALLS='[["bot-status",{}]]'; node scripts/smoke.mjs --host <主機> --port <遊戲埠> --username TestDummy_9
```

安裝腳本的注意事項：

- 只做安裝與建置，不修改 `.mcp.json` 或任何用戶端設定；設定只印到畫面上，讓使用者自己貼。
- `setup.ps1` 要相容 Windows PowerShell 5.1：不用三元運算子、`&&`；檔案存成 UTF-8 **含 BOM**，否則 5.1 會把中文讀成亂碼；傳給原生程式的引數不要含雙引號（5.1 會吃掉）。
- 印進 JSON 的值要先驗證：`setup.sh` 擋掉引號、反斜線與空白，`setup.ps1` 用 `ConvertTo-Json` 產生。
- `--service`：`.env` 已存在就不覆寫。token 用作業系統的亂數產生（`/dev/urandom`、`RandomNumberGenerator`），只寫進 `.env`（`setup.sh` 以 `umask 077` 建立），不印到畫面上。`setup.ps1` 寫 `.env` 時用不含 BOM 的 UTF-8 與 LF 換行。讀 `.env` 時只解析 `KEY=value`，不 `source` 它。

測試中央服務（只綁本機，閒置時間縮短成 1 分鐘；shell 的環境變數優先於 `.env`）：

```sh
ABMBT_BIND=127.0.0.1 ABMBT_IDLE_TIMEOUT=1 ./setup.sh --service
export ABMBT_TOKEN=$(sed -n 's/^ABMBT_TOKEN=//p' .env)
SMOKE_URL=http://127.0.0.1:3308/mcp CALLS='[["bot-list",{}]]' node scripts/smoke.mjs
docker compose down
```

Docker 映像檔的注意事項：

- 執行階段用 `npm ci --omit=dev --ignore-scripts` 安裝，`dist/test/` 不放進去。
- 映像檔會連同 `node_modules` 一起散布，所以 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`licenses/` 都要複製進去（見下方「授權」）。
- 以 `node` 使用者執行，不要改回 root。`main.ts` 會處理 SIGTERM，`docker stop` 不需要等逾時。

## 授權

- 本專案以 `AGPL-3.0-or-later` 授權，`package.json` 的 `license` 欄位也是這個值。
- 每個原始碼檔案的開頭都要有 `// SPDX-License-Identifier: AGPL-3.0-or-later`；有 shebang 的檔案，放在 shebang 的下一行。
- 新增、移除或升級相依套件（只要 `package-lock.json` 有變動）後，執行：

  ```sh
  npm run licenses         # 重新產生 licenses/THIRD_PARTY_LICENSES.md
  npm run licenses:check   # 檢查授權允許清單，以及檔案是否已更新
  ```

- 允許的授權定義在 `scripts/licenses.mjs` 的 `ALLOWED`，都與 AGPL v3 相容。授權不在清單內的套件，要先人工審查：確認相容時加進 `EXCEPTIONS` 並附上說明，同時更新 `THIRD_PARTY_NOTICES.md`；不相容就不能使用。
- Docker 映像檔和原始碼不同，裡面包含 Node.js 執行環境、Alpine 套件和 `node_modules`，散布映像檔就等於重新散布這些第三方元件。映像檔裡要保留 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`licenses/`，並以 OCI label 標明授權與原始碼位置。要公開發布映像檔前，先確認 Node.js 與基底映像檔的授權義務。
- **AGPL §13**：HTTP 模式讓其他人透過網路使用本程式，所以必須提供取得原始碼的方式。目前在 MCP 的 `instructions` 裡附上原始碼網址（`main.ts` 的 `SOURCE_URL`），映像檔也有 OCI label。修改程式後對外提供服務時，網址要指向修改後的原始碼。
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

- 操作某個機器人的工具，加上 `bot: botSchema` 參數，並用 `registry.get(botName)` 取得 `{ manager, log }`；`get` 會更新最後操作時間，閒置回收以此為準。只列出資訊、不算操作的工具（例如 `bot-list`）不要呼叫 `get`。
- 需要機器人在線時，先 `await manager.waitOnline()`。
- 錯誤用 `fail()` 回傳，讓用戶端收到 `isError: true`。
- 會引發伺服器回應的操作，先記下 `log.lastId` 當游標，回傳之後收到的訊息。
- 完成後同步更新 [MCP-TOOLS.md](MCP-TOOLS.md)。
