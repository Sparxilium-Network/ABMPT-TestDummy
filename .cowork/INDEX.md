# .cowork 索引

| 檔案 | 摘要 | 關鍵字 |
|------|------|--------|
| `decisions/scope.md` | 專案定位（Docker 中央服務、不給一般使用者）、不 fork 的理由、工具範圍與分檔、互動工具的實作取捨（HUD 封包、挖掘判斷、交易、tp 代替走路）、format／click-chat、未實作項目、相依版本 | scope, mineflayer, tools, fork, gui, hud, dig, trade, entity, tp, format, click-chat |
| `decisions/central-service.md` | 中央服務設計：使用者的取捨（不限目標、純 HTTP、共用 token、無 stdio）、BotRegistry、閒置回收、無 session HTTP、設定檔與 token 來源 | central, service, http, registry, idle, token, bot-create, config |
| `decisions/deploy.md` | `deploy/` 部署（參考 GitStatus）：compose、config.conf、secrets/token、setup.sh（英文）／setup.ps1、映像檔建置與 uid 10001 | deploy, docker, compose, setup, secrets, config.conf, image, uid |
| `decisions/admin-ssh.md` | 桌面 GUI 的管理 SSH 通道：與 ABMPT 的分工、照 ABMPT 的安全規則（只用 ML-KEM）、預設關閉、compose 覆寫、第一版工具；ssh2 鎖定 GitHub commit 的原因與改回正式版的步驟、GUI 由 ABMPT-GUI 接管 | admin, ssh, gui, ml-kem, mlkem, ssh2, pin, compose, admin_keys |
| `decisions/accounts.md` | 帳號池（正版帳號）：使用者的決定（AI 可列出、不加鎖、只在 GUI 管理、不限伺服器、明文 token 放 volume）、AccountStore 設計、bot 不會自己開始登入、一個帳號一個 bot | account, pool, microsoft, online-mode, prismarine-auth, token, volume, needs-login |
| `decisions/licensing.md` | AGPL-3.0-or-later、第三方授權清單產生與檢查方式、vec3/railroad-diagrams 例外、AGPL §13 | license, agpl, spdx, third-party, notices, vec3 |
| `verification/central-service.md` | 服務實測：單元測試、HTTP 驗證與錯誤處理、多機器人、同時連線、閒置回收、MCP 實連、setup 腳本、修正的問題、同名互踢與節流 | central, service, http, live, setup, idle, kick, throttle, duplicate-name, mcp |
| `verification/admin-ssh.md` | 管理 SSH 通道實測：OpenSSH 10.6 各種拒絕情境、協商結果、實際 bot 的管理工具、單元測試、Docker 與 compose、ABMPT-GUI 連線回報、setup 金鑰清單、未驗證項目 | admin, ssh, ml-kem, openssh, docker, setup |
| `verification/accounts.md` | 帳號池實測：單元測試（假登入）、Docker volume 權限、未驗證項目（真帳號登入） | account, pool, test, docker, volume |
| `verification/bot-behavior.md` | 測試環境規則（專用實例，不用 essentialslite；HUD 用 Paper）、訊息／GUI／事件的實機行為、互動工具實測（Folia：NPC、交易、釣魚；Paper：HUD、Residence 保護）、修正的問題與未驗證項目 | live, folia, paper, viaversion, zmenu, bettergui, gui, kick, death, title, actionbar, hud, residence, fancynpcs, trade, fish |
