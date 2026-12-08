# .cowork 索引

| 檔案 | 摘要 | 關鍵字 |
|------|------|--------|
| `decisions/scope.md` | 專案定位（Docker 中央服務、不給一般使用者）、不 fork 的理由、工具範圍與分檔、互動工具的實作取捨（HUD 封包、挖掘判斷、交易、tp 代替走路）、format／click-chat、未實作項目、相依版本 | scope, mineflayer, tools, fork, gui, hud, dig, trade, entity, tp, format, click-chat |
| `decisions/central-service.md` | 中央服務設計：使用者的取捨（不限目標、純 HTTP、共用 token、無 stdio）、BotRegistry、閒置回收、無 session HTTP、設定檔與 token 來源 | central, service, http, registry, idle, token, bot-create, config |
| `decisions/deploy.md` | `deploy/` 部署（參考 GitStatus）：compose、config.conf、secrets/token、setup.sh（英文）／setup.ps1、映像檔建置與 uid 10001 | deploy, docker, compose, setup, secrets, config.conf, image, uid |
| `decisions/licensing.md` | AGPL-3.0-or-later、第三方授權清單產生與檢查方式、vec3/railroad-diagrams 例外、AGPL §13 | license, agpl, spdx, third-party, notices, vec3 |
| `verification/central-service.md` | 服務實測：單元測試、HTTP 驗證與錯誤處理、多機器人、同時連線、閒置回收、MCP 實連、setup 腳本、修正的問題、同名互踢與節流 | central, service, http, live, setup, idle, kick, throttle, duplicate-name, mcp |
| `verification/bot-behavior.md` | 測試環境規則（專用實例，不用 essentialslite；HUD 用 Paper）、訊息／GUI／事件的實機行為、互動工具實測（Folia：NPC、交易、釣魚；Paper：HUD、Residence 保護）、修正的問題與未驗證項目 | live, folia, paper, viaversion, zmenu, bettergui, gui, kick, death, title, actionbar, hud, residence, fancynpcs, trade, fish |
