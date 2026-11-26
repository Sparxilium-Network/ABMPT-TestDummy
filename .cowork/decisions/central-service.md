# 中央服務（多機器人 + HTTP）

2026-11-27，分支 `dev/docker-depoly`

使用者需求：像 ABMPT 一樣用 Docker 集中部署，AI 自己選要連哪台伺服器，閒置半小時自動回收機器人。

使用者的決定（都選了最簡單的選項，風險寫在 README／CLIENT-SETUP 的警告）：
- 連線目標**不限制**：AI 可以填任意 host:port（不做白名單、不串接 ABMPT）。
- **純 HTTP + token**，先不做 HTTPS。
- **全部共用一個 token**，機器人沒有擁有者，所有 AI 都能看到、操作彼此的機器人。

設計：
- `BotRegistry` 以名稱（不分大小寫）管理多個 `BotManager`，各自有 `MessageLog`。上限 `--max-bots`（預設 10）。
- 閒置回收：任何帶 `bot` 的工具呼叫都會更新 `lastUsed`（`registry.get`）；`bot-list` 不算。每 min(60 s, idle) 檢查一次。預設 30 分鐘。
- `bot-create` 等 spawn 才回傳；逾時就移除，不留下背景重試的機器人。
- HTTP 採 SDK 的**無 session** Streamable HTTP：每個 POST 新建 McpServer + transport，機器人在共用 registry，與 MCP session 無關（AI 重連後仍可操作）。GET/DELETE 回 405。body 上限 1 MB。token 比對用 sha256 + timingSafeEqual，token 不寫 log。`/health` 不需要 token。
- `--listen` 預設 `127.0.0.1:3308`；compose 內用 `0.0.0.0:3308`，對外綁定由 `.env` 的 `ABMBT_BIND` 控制。
- AGPL §13：MCP `instructions` 附原始碼網址。
- 這個分支只做中央服務（使用者決定）：程式碼完全移除 stdio（`stdio-guard.ts`、`--host`／`--port`／`--username`／`--version`／`--http` 參數），`setup.sh`／`setup.ps1` 沒有模式參數，只部署 Compose 服務。
- 機器人共用，所以 `bot` 參數一律必填（原本只有一個機器人時可省略，會讓 AI 誤操作別人的機器人）。
- 部署（2026-11-27 改版，參考 Sparxilium-Network/GitStatus）：全部放在 `deploy/`。設定改為 `deploy/config/config.conf`（`key=value`，帶 `config.version`，setup 負責升級；程式遇到未知設定直接報錯），token 改為 `deploy/secrets/token` 檔案，以唯讀掛在 `/run/secrets`（不再用 `.env` 與環境變數，`docker inspect` 看不到）。容器改用 uid 10001，`setup.sh` 需要 sudo 來 chown。token 只在產生時顯示一次（同 GitStatus 對 webhook secret 的處理）。埠號直接寫在 docker-compose.yml。
- （舊）setup：`.env` 不存在才建立（token 由 OS 亂數產生，不印出），`docker compose up -d --build`，等 `/health`。

實測（testdummy 實例，Folia 26.2 + Via）：
- （stdio 版時期）bot-create 兩個機器人、重名（不分大小寫）拒絕、連不上時自動移除、bot-remove。
- HTTP（compose，綁 127.0.0.1）：無 token 401、`/health`、bot-create + run-command、第二個 MCP 連線看得到同一個機器人、閒置 1 分鐘後被回收。
- setup.sh／setup.ps1（5.1）都能產生 `.env`（64 字元 hex、無 BOM、LF）；已存在時不覆寫。
- 測試用的 `.env` 已刪除，服務已 `docker compose down`。
