# .cowork 索引

| 檔案 | 摘要 | 關鍵字 |
|------|------|--------|
| `decisions/initial-scope.md` | 自製精簡版而非 fork minecraft-mcp-server 的理由與首批工具範圍 | scope, mineflayer, tools, fork |
| `decisions/central-service.md` | 中央服務：多機器人 registry、閒置回收、HTTP（無 session、共用 token、不限制目標）、deploy/ 目錄與設定檔／token 檔（參考 GitStatus）、使用者的取捨與實測 | central, service, http, registry, idle, token, compose, bot-create, deploy, config.conf, secrets |
| `decisions/docker.md` | Docker 映像檔：多階段建置、映像檔內的授權檔（最初的 stdio + docker run -i 版已被 central-service 取代） | docker, image, container, deploy, stdio |
| `decisions/licensing.md` | AGPL-3.0-or-later、第三方授權清單產生與檢查方式、vec3/railroad-diagrams 例外、AGPL §13 | license, agpl, spdx, third-party, notices, vec3 |
| `verification/central-service.md` | 中央服務實測：HTTP 驗證與錯誤處理、多機器人聊天、同時連線、BetterGUI 二級選單、kick 重連、閒置回收、重啟；同名帳號互踢與連線節流 | central, service, http, live, bettergui, idle, kick, throttle, duplicate-name |
| `verification/initial-build.md` | 首版建置、單元測試、MCP smoke test 結果、npm audit | test, smoke, build, audit |
| `verification/live-server.md` | 測試環境規則（專用 testdummy 實例，不用 essentialslite）、實機驗證結果（訊息、zMenu/BetterGUI 二級選單、死亡、kick）、修正的問題與未驗證項目 | live, folia, viaversion, zmenu, bettergui, submenu, luckperms, gui, kick, death, title, actionbar, throttle, testdummy |
