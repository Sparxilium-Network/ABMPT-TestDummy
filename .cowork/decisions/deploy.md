# 部署與映像檔

2026-11-27

部署方式參考 Sparxilium-Network/GitStatus（使用者指示），全部放在 `deploy/`：

- `docker-compose.yml`：固定 `name: abmpt-testdummy`（否則專案名稱會取目錄名 `deploy`）；`ports` 為 `${TESTDUMMY_BIND_IP:-0.0.0.0}:${TESTDUMMY_PORT:-3400}:3400`；`host.docker.internal` 指向主機；`mem_limit: 1g`；`restart: unless-stopped`。
- 設定：`config/config.conf`（`key=value`，帶 `config.version`），由 setup 從 `config.conf.example` 建立，格式改版時由 setup 升級既有檔案。以唯讀掛在 `/config/config.conf`。
- token：`secrets/token` 檔案，以唯讀掛在 `/run/secrets`。不用 `.env` 或環境變數，所以 `docker inspect` 看不到。只在產生時顯示一次（同 GitStatus 對 webhook secret 的處理）。
- 產生的 `config.conf` 與 `secrets/` 不進版本控制，`deploy/` 整個不進 build context。
- `setup.sh`（Linux/macOS，需要 sudo 來 chown）與 `setup.ps1`（Windows）流程相同：建立或升級 config → 產生 token → 權限 → `docker compose up -d --build --force-recreate` → 等 `/health`，容器 restarting／exited 時立刻停下並顯示 log。已有安裝時問「1) 升級 2) 設定」；`upgrade` 參數不問任何問題。不執行 git pull，不修改 AI 用戶端設定。
- 綁定位址與埠號（2026-12-08 使用者指示：可以自己選，最後要顯示埠號，參考 ABMPT）：存在 `deploy/.env`（不進版本控制），setup 的「設定」中詢問，預設 `0.0.0.0` 與 3400；容器內固定 3400。埠號被其他容器或程式占用時拒絕使用；`docker compose up` 前再檢查一次，避免舊容器移除後新容器起不來。setup 最後（含 `upgrade`）顯示埠號、綁定位址與 MCP 網址。
- `setup.sh` 的畫面照 ABMPT 改用 gum（使用者確認）：缺少時安裝，系統套件庫優先，否則詢問用 Charm 的 APT 套件庫或 GitHub 固定版本（比對 SHA-256）；`TESTDUMMY_SETUP_PLAIN=1`、無法安裝或非終端機時用純文字。`setup.ps1` 不用 gum。
- `setup.sh` 一律英文、只含 ASCII（使用者指示）；`setup.ps1` 維持中文，存成 UTF-8 含 BOM 以相容 Windows PowerShell 5.1。
- Windows 上 token 檔可能帶 ReadOnly 屬性（`setup.sh` 的 chmod 400 經 Docker Desktop 掛載後會變成這個屬性），`setup.ps1` 重新產生 token 前先清除、寫完設回唯讀。

映像檔：
- 多階段建置：建置階段 `npm ci` + `tsc` + 單元測試；執行階段 `npm ci --omit=dev --ignore-scripts`，只放 `dist/`（去掉 `dist/test/`）。基底 `node:26-alpine`。
- 以專用的 uid 10001 執行（`setup.sh` 依這個 uid 設定 `secrets/` 擁有者）。預設 `CMD` 即部署參數，帶 `HEALTHCHECK`。
- 映像檔重新散布 node_modules、Node.js 與 Alpine 套件，所以 LICENSE、THIRD_PARTY_NOTICES.md、licenses/ 都複製進去，並加上 OCI label。目前不發布預建映像檔；要發布前需另外確認 Node.js 與 Alpine 的授權義務。
- 約 880 MB，主要是 minecraft-data。沒有裁剪，因為版本自動偵測需要對應版本的資料。
- 桌面 GUI 的管理 SSH 通道（2026-12-17）：可選的 `docker-compose.ssh.yml` 由 setup 透過 `.env` 的 `COMPOSE_FILE` 加上，金鑰放在 `deploy/ssh/`（不進版本控制）。細節見 `admin-ssh.md`。
