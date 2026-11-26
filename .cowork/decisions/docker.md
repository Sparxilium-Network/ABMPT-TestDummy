# Docker 部署

2026-11-27，分支 `dev/docker-depoly`

- （已被 `central-service.md` 取代：這個分支改成只以 Compose 部署中央服務。以下為最初 stdio 版的紀錄。）
- 維持 stdio：AI 用戶端以 `docker run -i --rm <image> <參數>` 啟動，容器不開連接埠。不加 HTTP transport，避免觸發 AGPL §13 與額外的存取控制問題。
- 多階段建置：建置階段 `npm ci` + `tsc` + 單元測試；執行階段 `npm ci --omit=dev --ignore-scripts`，只放 `dist/`（去掉 `dist/test/`）。基底映像檔 `node:26-alpine`（可用 `NODE_VERSION` build arg 更換），以 `node` 使用者執行。
- 映像檔會重新散布 node_modules、Node.js 與 Alpine 套件，所以 LICENSE、THIRD_PARTY_NOTICES.md、licenses/ 都複製進映像檔，並加上 OCI label。目前不發布預建映像檔；要發布前需要另外確認 Node.js 與 Alpine 的授權義務。
- `.dockerignore` 排除 `.mcp.json`、`.env*`、agent 目錄，避免 token 進入 build context。
- 映像檔約 900 MB（node_modules 約 565 MB，主要是 minecraft-data）。沒有裁剪 minecraft-data，因為版本自動偵測需要對應版本的資料。
- 驗證：`SMOKE_CMD` 讓 smoke.mjs 改用 docker 啟動；對 testdummy 實例（Folia 26.2 + Via）執行 bot-status、run-command `/plugins`、list-inventory 都正常，stdin 關閉後容器自動結束。`docker stop` 1 秒內結束（main.ts 處理 SIGTERM）。
