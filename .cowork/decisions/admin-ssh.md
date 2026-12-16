# 桌面 GUI 的管理 SSH 通道

2026-12-17

## 背景與分工

- 使用者決定把 ABMPT 的 GUI 拆成獨立 repo（ABMPT-GUI），之後同時管理多個 ABMPT 與 TestDummy 來源。
- TestDummy 自己提供只給管理者用的通道；使用者要求加密等級和 ABMPT 相同（ML-KEM 混合金鑰交換），做不到時要先回報由使用者決定。
- 分工（與 ABMPT-MCP session 協調）：ABMPT 端拆 GUI、加 TestDummy 類型的佔位；TestDummy 端決定通道、定義協定與工具清單。
- 使用者決定（2026-12-17）：GUI 部分從 ABMPT 移除，桌面 GUI 全部由 ABMPT-GUI 負責；ABMPT 只負責 API（含它的管理 SSH 通道）。ABMPT-GUI 的文件連到本 repo 的 `docs/ADMIN-SSH.md` 與 `docs/zh-tw/ADMIN-SSH.md`，改路徑時要先通知 GUI 那邊。

## 設計

- 照 ABMPT：SSH 子系統上跑 MCP（以換行分隔的 JSON-RPC，和 stdio transport 相同），GUI 可以沿用同一個 MCP 用戶端。子系統名稱 `testdummy-admin`。
- 安全規則照 ABMPT `src/ssh.rs`：金鑰交換只有 `mlkem768x25519-sha256`；主機金鑰 Ed25519；加密 chacha20-poly1305／aes256-gcm；用戶端金鑰只收 Ed25519、ECDSA P-384／P-521；`admin_keys` 每次登入都重讀；最多 8 條連線、3 次驗證、拒絕後延遲 1 秒、15 分鐘閒置關閉；shell／exec／pty／轉送一律拒絕。
- 預設關閉。沒有管理金鑰時不監聽；setup 只在有選金鑰時才加上 `docker-compose.ssh.yml`（發布埠號、唯讀掛載 `deploy/ssh/`、設定 `TESTDUMMY_ADMIN_SSH_LISTEN`）。用環境變數而不是覆寫 `command`，因為 Compose 合併 `command` 清單時會重複參數。
- 主機金鑰由 setup 用 `ssh-keygen` 產生（ABMPT 是服務自己產生；這裡讓 `/ssh` 保持唯讀）。
- setup 的管理金鑰以一份編號清單一次勾選（gum 時用多選清單；純文字輸入編號、all 或 none，Enter 保留目前的金鑰），不逐把詢問。
- 第一版工具：`bot-list`、`bot-log`、`bot-remove`。管理工具用 `BotRegistry.peek`，不更新 `lastUsed`，GUI 查看不會讓 bot 免於閒置移除。

## ssh2 鎖定在 GitHub commit

- Node 端只有 ssh2 可用。ML-KEM 在 2026-12-15 才進 ssh2 `master`（commit `965339b4`），npm 最新的 1.17.0（2026-05）沒有。ML-KEM 本身用 Node 內建的 `crypto.encapsulate`（OpenSSL 3.5），映像檔 `node:26-alpine` 可用。
- 使用者決定（2026-12-17）：先鎖定 master commit，等正式版包含 ML-KEM 再改回 npm 版本。
- 實際鎖定在 `341e034eef701d7f4264406b2c55e5fc2258fdb0`（2026-12-16 的 master），不是 `965339b4`：後者的 ML-KEM 用戶端有拼字錯誤（`mklem`），ssh2 自己當用戶端連線會失敗，`e38189c3` 修正。伺服器端兩者都能和 OpenSSH 10.6 正常連線。
- 改回正式版時：把 package.json 的 ssh2 換成 npm 版本、重跑 `npm run licenses`、更新 THIRD_PARTY_NOTICES 與本檔，並重跑 `src/test/admin-ssh.test.ts` 和 OpenSSH 實測（見 verification/admin-ssh.md）。

## 之後

- 帳號池（正版帳號，透過管理通道管理）尚未實作，需要使用者另外確認 token 的保存方式。
