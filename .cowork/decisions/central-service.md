# 中央服務設計

2026-11-27

使用者需求：像 ABMPT 一樣用 Docker 集中部署，類似 MySQL 讓 AI 自取服務；AI 自己用 MCP 選要連哪台伺服器；閒置半小時自動回收機器人。

使用者的決定（都選最簡單的選項，風險寫在 README 與 docs/DEPLOY.md 的警告）：
- 連線目標**不限制**：AI 可以填任意 host:port（不做白名單、不串接 ABMPT）。
- **純 HTTP + token**，不做 HTTPS。
- **全部共用一個 token**，機器人沒有擁有者，所有 AI 都能看到、操作彼此的機器人。
- 只做中央服務，程式碼完全移除 stdio 模式。

設計：
- `BotRegistry` 以名稱（不分大小寫）管理多個 `BotManager`，各自有 `MessageLog`。上限 `max-bots`（預設 10）。
- 閒置回收：任何帶 `bot` 的工具呼叫都會更新 `lastUsed`；`bot-list` 不算。每 min(60 s, idle) 檢查一次，預設 30 分鐘。`reapIdle(now)` 可注入時間，供單元測試使用。
- 機器人共用，所以操作類工具的 `bot` 參數一律必填，避免 AI 誤操作別人的機器人。
- `bot-create` 等 spawn 與附近區塊載入（最多 5 秒）才回傳；失敗或逾時就移除，不留下背景重試的機器人。說明文字提醒同名離線帳號會互踢。
- HTTP 採 SDK 的**無 session** Streamable HTTP：每個 POST 新建 McpServer + transport，機器人放在共用 registry，與 MCP 連線無關（AI 重連後仍可操作）。GET/DELETE 回 405、壞 JSON 400、未知路徑 404。
- body 上限 1 MB；超過時丟棄剩餘內容並回 413，超過 16 MB 直接斷線。
- token 比對用 sha256 + timingSafeEqual，token 不寫 log。`/health` 不需要 token。
- 設定：`--config` 讀 `key=value` 設定檔（未知設定直接報錯；`config.version` 比程式新時拒絕啟動），命令列參數優先；token 取自 `--token-file`（沒有時取環境變數 `ABMPT_TESTDUMMY_TOKEN`，本機開發用），至少 16 字元。
- `--listen` 預設 `127.0.0.1:3400`（2026-12-08 使用者指示由 3308 改為 3400）；映像檔預設參數為 `0.0.0.0:3400`，對外綁定由 docker-compose.yml 的 `ports` 控制。
- AGPL §13：MCP `instructions` 附原始碼網址（見 `licensing.md`）。
- 部署方式見 `deploy.md`。
