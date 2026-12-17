# 開發說明

> 最後修改：2026-12-17 ｜ 基於 commit：`6ed55e6`

[English](../PROJECT-DEV.md) | 繁體中文

相關文件：[設定 AI 用戶端](CLIENT-SETUP.md)、[MCP 工具一覽](MCP-TOOLS.md)。新增或修改工具時，要同步更新 MCP-TOOLS.md。

## 文件

以英文為主：`README.md` 與 `docs/` 下的文件用英文撰寫，每份在 `docs/zh-tw/` 有同名的繁體中文版（中文 README 是 `docs/zh-tw/README.md`），標題下方互相連結。修改文件時兩份要一起更新，並各自更新「最後修改／基於 commit」。

## 架構

單一 Node.js 程序（以 Docker Compose 常駐），可以同時管理多個機器人，所有 AI 用戶端共用：

```
AI 用戶端 ──HTTP（Streamable HTTP，JSON-RPC）──► McpServer（@modelcontextprotocol/sdk）
                                           │  tools*.ts
                                           ▼
                                      BotRegistry（名稱 → 機器人，閒置回收）
                                           │  每個機器人一組
                                           ▼
                              BotManager ──TCP──► Minecraft 伺服器（離線模式）
                                   │  mineflayer 事件 + 原始封包
                                   ▼
                              MessageLog（環形緩衝，id 游標，waitFor）
```

- `http-server.ts` 在 `/mcp` 提供 Streamable HTTP。採**無 session** 模式：每個 POST 都建立新的 `McpServer` 與 transport，請求結束就關閉；機器人存在共用的 `BotRegistry` 裡，不屬於任何 MCP session，所以 AI 重新連線後還能操作原本的機器人。驗證方式是比對 `Authorization: Bearer` 與環境變數 `ABMPT_TESTDUMMY_TOKEN`（雜湊後用 `timingSafeEqual`），token 不會寫進 log。
- AI 用戶端只支援 HTTP，沒有 stdio transport。桌面 GUI 另外使用可選的管理通道：SSH 子系統上的 MCP，有自己的管理金鑰和少數管理工具（`admin-ssh.ts`、`admin-tools.ts`，見 [ADMIN-SSH.md](ADMIN-SSH.md)）。log 寫到 stderr，用 `docker compose logs` 查看。
- 機器人是所有用戶端共用的，所以操作類工具的 `bot` 參數一律必填，避免 AI 誤操作到別人的機器人。
- 機器人使用 `auth: 'offline'` 登入，除非用帳號池的帳號（`src/accounts.ts`）；不處理任何密碼。
- 機器人用名稱識別（不分大小寫）；同一個程序裡名稱不能重複，因為同名的離線帳號連到同一台伺服器會互踢。
- MCP 伺服器回報的名稱與顯示名稱都是 `ABMPT-TestDummy`（`main.ts`）。

## 目錄

| 路徑 | 內容 |
|---|---|
| `src/` | 程式碼（見下表） |
| `src/test/` | 單元測試（`node:test`） |
| `scripts/smoke.mjs` | MCP 端到端 smoke test：以 HTTP 連到執行中的服務（token 取自 `ABMPT_TESTDUMMY_TOKEN`），依序呼叫 `CALLS` 環境變數中的工具 |
| `deploy/` | 部署目錄：`docker-compose.yml`、`docker-compose.ssh.yml`（管理 SSH 通道，由 setup 加上）、`setup.sh`（Linux／macOS）、`setup.ps1`（Windows）、`config/config.conf.example`；setup 產生的 `config/config.conf`、`secrets/token`、`.env` 與 `ssh/` 不進版本控制，也不進 build context（`.dockerignore`）。見 [DEPLOY.md](DEPLOY.md) |
| `patches/` | `patches` 設定使用的 mineflayer plugin 修正複本（見[修正上游問題的 patch](#修正上游問題的-patch)） |
| `assets/` | README 使用的專案圖示 |
| `.gitattributes` | 讓 `*.sh`、`deploy/docker-compose.yml`、`deploy/config/*.example` 一律以 LF 換行 |
| `Dockerfile`、`.dockerignore` | Docker 映像檔：建置階段編譯並跑單元測試，執行階段只含正式相依、`dist/` 與 `patches/` |
| `scripts/licenses.mjs` | 從 `package-lock.json` 產生第三方授權清單，並檢查授權允許清單 |
| `licenses/THIRD_PARTY_LICENSES.md` | 產生出來的第三方授權清單與授權全文（不要手動修改） |
| `THIRD_PARTY_NOTICES.md` | 手寫的第三方聲明：發布形式、需要特別說明的套件、設計參考、商標 |
| `dist/` | 編譯輸出（不進版本控制） |

## 模組

| 檔案 | 職責 |
|---|---|
| `src/main.ts` | 進入點：解析參數、建立 `BotRegistry`、啟動 HTTP 服務、處理關閉（SIGTERM）；MCP `instructions`（含原始碼位置） |
| `src/admin-ssh.ts` | 桌面 GUI 用的管理 SSH 通道（ssh2）：只用 ML-KEM 金鑰交換、Ed25519 主機金鑰、以 `admin_keys` 驗證公鑰登入（每次登入都重新讀取）、只允許 `testdummy-admin` 子系統，每個 channel 用 stdio 形式的 transport 跑一個新的 `McpServer`。沒有管理金鑰時不啟動 |
| `src/accounts.ts` | 帳號池：`AccountStore` 保存索引 `accounts.json` 與每個帳號（以 UUID 區分）的 prismarine-auth token 快取（檔案 600、資料夾 700）；裝置代碼登入先寫到暫存資料夾，成功才取代舊 token；給機器人的登入選項裡 `onMsaCode` 會丟出錯誤，所以機器人不會自己開始登入（錯誤含 `NEEDS_LOGIN`，BotManager 會停止重連） |
| `src/admin-tools.ts` | 管理通道的工具：`bot-list`、`bot-log`、`bot-remove`、`account-list`、`account-add`、`account-remove`。bot 相關工具使用 `BotRegistry.peek`，不會更新 `lastUsed` |
| `src/bot-registry.ts` | 多個機器人的建立、依名稱查找、移除、數量上限、閒置回收 |
| `src/http-server.ts` | HTTP 服務：`/mcp`（token 驗證、無 session）、`/health` |
| `src/config.ts` | 參數解析與驗證（`node:util` 的 `parseArgs`）。`--config` 讀 `key=value` 設定檔（未知的設定直接報錯；`config.version` 比 `CONFIG_VERSION` 新時拒絕啟動），命令列參數優先；token 取自 `--token-file`，沒有時取自環境變數 `ABMPT_TESTDUMMY_TOKEN`（本機開發用）。參數：`--listen`（預設 `127.0.0.1:3400`）、`--max-bots`、`--idle-timeout`（分鐘）、`--max-messages`、`--reconnect-delay`、`--log-level`、`--patches`、`--admin-ssh-listen` 與 `--admin-ssh-dir`（也可以用環境變數 `TESTDUMMY_ADMIN_SSH_LISTEN`／`TESTDUMMY_ADMIN_SSH_DIR`；有監聽位址時才開啟管理通道）；部署時由映像檔的預設 `CMD` 指定 `--config`、`--token-file` |
| `src/logger.ts` | 只寫 stderr 的 logger |
| `src/patches.ts` | 修正上游問題的可選 patch：解析 `patches` 設定，並依已安裝的 mineflayer 版本載入修正後的 plugin 複本（見[修正上游問題的 patch](#修正上游問題的-patch)） |
| `src/bot-manager.ts` | 單一機器人的 mineflayer 連線生命週期（連線、自動重連、手動斷線與重連），並把收到的訊息與事件寫進 `MessageLog`；也記錄 HUD 狀態、最後打開的告示牌編輯器與商人報價 |
| `src/hud.ts` | 從原始封包追蹤計分板、隊伍、boss bar、Tab header／footer，並照客戶端的方式組出側邊欄。不依賴 bot，單元測試在 `src/test/hud.test.ts` |
| `src/message-log.ts` | 有容量上限的訊息紀錄：id 游標查詢、`waitFor` |
| `src/text.ts` | 把 JSON 字串、chat component、NBT component 轉成純文字或 JSON，並去掉 `§` 色碼；`toTagged` 轉成帶標記的文字 |
| `src/payload.ts` | 點擊事件上保存原始 custom payload NBT 的屬性名稱（`text.ts` 寫入、`click.ts` 讀取） |
| `test-plugin/click-probe/` | 驗證 `click-chat`（Paper callback 與 custom 點擊）與 `click-window`（記錄伺服器看到的每次背包點擊與拖曳）用的測試插件，見其 README；不隨服務發布 |
| `src/click.ts` | 從 chat component 找出按鈕（點擊、懸停、`insertion`，含繼承），並產生按鈕說明。純函式，單元測試在 `src/test/click.test.ts` |
| `src/window-click.ts` | `click-window` 的點擊方式：對應到原版 container_click 的 mode 與 button（純函式，單元測試在 `src/test/window-click.test.ts`），並送出 mineflayer 沒實作的點擊（副手、雙擊、拖曳），用不可能的 stateId 讓伺服器送回完整視窗 |
| `src/format.ts` | `format: "tagged"` 的轉換：把 chat component（含翻譯、`§` 色碼）轉成類似 MiniMessage 的標記。純函式，不依賴 bot，單元測試在 `src/test/format.test.ts` |
| `src/tool-kit.ts` | 工具共用的參數 schema 與輔助函式：回傳格式、訊息收集、物品與視窗描述、Minecraft 角度換算、觸及距離檢查 |
| `src/tools.ts` | `registerTools`：機器人管理、狀態、聊天、聊天按鈕、背包與 GUI、連線，並呼叫下列各檔的註冊函式 |
| `src/tools-hud.ts` | `get-hud` |
| `src/tools-items.ts` | `hold-item`、`use-item`、`toss-item`、`look`、`set-settings` |
| `src/tools-world.ts` | 方塊工具：`block-info`、`find-blocks`、`interact-block`、`dig-block`、`place-block`、`place-entity`、`edit-sign` |
| `src/tools-entities.ts` | 實體工具：`list-entities`、`interact-entity`、`trade`、`fish` |

## 建置與測試

```sh
npm run build   # tsc 編譯到 dist/
npm test        # 執行 dist/test/ 下的單元測試（需要先 build）
```

不用 Docker、直接在本機跑服務（需要先 build）：

```sh
ABMPT_TESTDUMMY_TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))") node dist/main.js
```

smoke test 見下方「測試中央服務」。

部署腳本（`deploy/setup.sh`、`deploy/setup.ps1`）的注意事項，做法參考 Sparxilium-Network/GitStatus：

- 兩支腳本的流程要保持一致：建立或升級 `config/config.conf` → 產生 token → 權限 → `docker compose up -d --build --force-recreate` → 等 `/health`。只做部署，不修改 `.mcp.json` 或任何用戶端設定。
- **設定檔格式升級**：增加或改名設定時，同時調高 `src/config.ts` 的 `CONFIG_VERSION`、兩支腳本的 `CONFIG_VERSION`／`$ConfigVersion`，並在升級迴圈加一個步驟直接修改既有的 `config.conf`。
- 設定檔還不存在就執行 `docker compose up` 時，Docker 會在掛載位置建立空目錄；腳本只在目錄是空的（或只有範例複本）時自動移除。
- token 用作業系統的亂數產生（`/dev/urandom`、`RandomNumberGenerator`），寫成不含換行的檔案，只在產生的那一次顯示。`setup.sh` 以 `umask 077` 寫入，再設成 uid 10001、chmod 400（需要 root）；Windows 沒有對應的擁有者設定。
- 偵測到容器狀態是 `restarting`／`exited` 時立刻停下並顯示 log，不要等到逾時。
- `setup.ps1` 要相容 Windows PowerShell 5.1：檔案存成 UTF-8 **含 BOM**；不用三元運算子、`&&`；傳給原生程式的引數不要含雙引號（5.1 會吃掉）；`ErrorActionPreference=Stop` 時原生程式的 stderr 會變成例外，呼叫 docker 時要暫時放寬（`Invoke-Quiet`）；參數上的 `ValidateSet` 會一直綁在變數上，不要把參數變數重新賦值成清單以外的值。
- `setup.sh` 的訊息與註解一律使用英文（只含 ASCII）。
- `setup.sh` 的畫面用 gum，函式（`ask_yes`、`ask_text`、`choose`、gum 的安裝與 SHA-256 檢查）照 ABMPT 的 `deploy/setup.sh`；要更新 gum 版本時兩邊一起改。`$(...)` 裡呼叫的提示函式，說明文字一律寫到 stderr，stdout 只留答案。
- 綁定位址與埠號存在 `deploy/.env`（`TESTDUMMY_BIND_IP`、`TESTDUMMY_PORT`），只影響 `docker-compose.yml` 的 `ports`；容器內固定監聽 3400，健康檢查也用 3400。`docker compose up` 之前先檢查埠號沒有被其他容器或程式占用，避免舊容器已移除、新容器卻起不來。
- PowerShell 字串裡變數後面緊接中文字時要寫成 `${變數}`：中文字可以是變數名稱的一部分。
- 寫給容器讀的檔案（`config.conf`、`token`）用不含 BOM 的 UTF-8 與 LF。

測試中央服務（在 `deploy/` 部署後，在專案根目錄執行；測試閒置回收時可以把 `config.conf` 的 `idle-timeout` 改成 1，再 `setup upgrade`）：

```sh
export ABMPT_TESTDUMMY_TOKEN=$(sudo cat deploy/secrets/token)
CALLS='[["bot-create",{"host":"<主機>","port":<遊戲埠>,"username":"TestDummy_9"}],["run-command",{"bot":"TestDummy_9","command":"/help"}]]' node scripts/smoke.mjs
```

在 Windows 上測 `setup.sh`：用 `docker:cli` 容器掛 Docker socket，並把專案掛在 Docker Desktop daemon 看得到的路徑（`/run/desktop/mnt/host/c/...`），compose 的相對路徑掛載才會對應到主機上的檔案。

Docker 映像檔的注意事項：

- 執行階段用 `npm ci --omit=dev --ignore-scripts` 安裝，`dist/test/` 不放進去。
- 映像檔會連同 `node_modules` 一起散布，所以 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`licenses/` 都要複製進去（見下方「授權」）。
- 以專用的 uid 10001 執行，不要改回 root；`deploy/setup.sh` 依這個 uid 設定 `secrets/` 的擁有者。預設 `CMD` 就是部署用的參數（`--listen 0.0.0.0:3400 --config /config/config.conf --token-file /run/secrets/token`），映像檔也帶 `HEALTHCHECK`。`main.ts` 會處理 SIGTERM，`docker stop` 不需要等逾時。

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
- **AGPL §13**：服務讓其他人透過網路使用本程式，所以必須提供取得原始碼的方式。目前在 MCP 的 `instructions` 裡附上原始碼網址（`main.ts` 的 `SOURCE_URL`），映像檔也有 OCI label。修改程式後對外提供服務時，網址要指向修改後的原始碼。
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

## 修正上游問題的 patch

`src/patches.ts` 列出可選用的 patch，用來修正 mineflayer 上游已修好、但還沒發佈的問題；config.conf 的 `patches`（或 `--patches`）決定要套用哪些。每個 patch 是 mineflayer 某個內部 plugin 修正後的複本，放在 `patches/<名稱>/`，透過 `createBot` 的 `plugins` 選項傳入，取代同名的內部 plugin。不會修改 node_modules。

- patch 記錄了它從哪個 mineflayer 版本複製而來，只對那個版本生效；版本不同時會略過並警告，因為複本會蓋掉新版的其他改動。
- `src/test/patches.test.ts` 會比對複本和已安裝的原始檔，預定改動以外有任何不同就失敗，所以升級相依套件時就能知道 patch 還適不適用。
- 新增 patch：把 plugin 複製到 `patches/<名稱>/`，相對路徑的 `require` 改成 `mineflayer/lib/...`，套用上游的修正；再加進 `src/patches.ts` 的 `PATCHES`、`deploy/setup.sh` 的 `PATCH_NAMES`／`PATCH_INFO`、`deploy/setup.ps1` 的 `$PatchList`、設定範例與 DEPLOY.md，並補上測試。
- mineflayer 發佈包含修正的版本後，就移除對應的 patch。

| patch | 檔案 | 上游 |
|---|---|---|
| `tick-end` | `patches/mineflayer-tick-end/physics.cjs`（mineflayer 4.39.0 的 `lib/plugins/physics.js`） | [mineflayer#4137](https://github.com/PrismarineJS/mineflayer/pull/4137)；問題回報 [mineflayer#4189](https://github.com/PrismarineJS/mineflayer/issues/4189) |

## 新增工具

依功能放進對應的 `src/tools*.ts`，在該檔的註冊函式裡呼叫 `server.registerTool`（新的檔案要在 `tools.ts` 的 `registerTools` 裡呼叫）。共用的 schema 與輔助函式放在 `src/tool-kit.ts`：

- 操作某個機器人的工具，加上 `bot: botSchema` 參數，並用 `registry.get(botName)` 取得 `{ manager, log }`；`get` 會更新最後操作時間，閒置回收以此為準。只列出資訊、不算操作的工具（例如 `bot-list`）不要呼叫 `get`。
- 需要機器人在線時，先 `await manager.waitOnline()`。
- 錯誤用 `fail()` 回傳，讓用戶端收到 `isError: true`。
- 會引發伺服器回應的操作，先記下 `log.lastId` 當游標，回傳之後收到的訊息。
- 機器人不會走路，需要移動的操作讓使用者先用 `tp`；要對方塊或實體動作時，先用 `checkReach` 檢查真人玩家的觸及距離。
- mineflayer 不處理 `set_cursor_item`（1.21.2 以後），所以 `bot-manager.ts` 自己更新游標物品；否則被插件 GUI 取消的拿取，物品會一直留在 bot 的游標上。
- 判斷結果要以伺服器送回的資料為準。mineflayer 有些操作會先改本地狀態（例如挖完方塊就把本地方塊設成空氣），伺服器拒絕時不一定會再送更新，`dig-block` 因此改看 `block_change` 封包。
- 完成後同步更新 [MCP-TOOLS.md](MCP-TOOLS.md)。
