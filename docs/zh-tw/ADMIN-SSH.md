# 桌面 GUI 用的管理通道（SSH）

> 最後修改：2026-12-17 ｜ 基於 commit：`6ed55e6`

[English](../ADMIN-SSH.md) | 繁體中文

相關文件：[部署與維運](DEPLOY.md)、[MCP 工具一覽](MCP-TOOLS.md)、[開發說明](PROJECT-DEV.md)。

桌面 GUI（ABMPT-GUI）透過獨立的管理通道管理 TestDummy，不使用 AI 的 token。這個通道是跑在 SSH 上的 MCP，設計和 ABMPT 的管理 SSH 通道相同，所以 GUI 用同一個 MCP 用戶端就能連兩邊。通道**預設關閉**，由 setup 開啟。

## 誰可以連線

只有持有**管理金鑰**的人：也就是列在 `deploy/ssh/admin_keys` 裡的公鑰。setup 會列出這台主機上各使用者 `authorized_keys` 裡的金鑰（Windows：目前使用者 `.ssh\*.pub` 裡的金鑰），也可以直接貼上。持有管理金鑰的人可以查看並移除所有用戶端的 bot。管理金鑰只能重新執行 setup 變更；服務每次登入都會重新讀取這個檔案，所以移除的金鑰會立刻失效。

AI 的 token 不能用在這個通道，管理金鑰也不能用在 HTTP 埠。

## 傳輸

| 項目 | 值 |
|---|---|
| 主機埠號 | `deploy/.env` 的 `TESTDUMMY_SSH_PORT`（預設 `3401`），和 MCP 埠使用同一個綁定位址 |
| 金鑰交換 | 只有 `mlkem768x25519-sha256`（ML-KEM-768 + X25519 混合，抗量子），並啟用 strict key exchange（`kex-strict-s-v00@openssh.com`） |
| 主機金鑰 | Ed25519（`deploy/ssh/host_ed25519`，由 setup 建立）。setup 會顯示它的 SHA256 指紋，GUI 第一次連線時請核對 |
| 加密 | `chacha20-poly1305@openssh.com`、`aes256-gcm@openssh.com` |
| 用戶端金鑰 | `ssh-ed25519`、`ecdsa-sha2-nistp384`、`ecdsa-sha2-nistp521`。RSA、DSA、P-256 和安全金鑰（`sk-*`）一律拒絕。`admin_keys` 裡寫在金鑰前面的選項（`from=`、`command=` 等）不會套用 |
| 驗證 | 只接受公鑰。不檢查 SSH 使用者名稱 |
| 工作階段 | 只允許子系統 **`testdummy-admin`**。shell、exec、pty、環境變數、X11、agent 與連接埠轉送，以及其他所有子系統都會被拒絕 |
| 限制 | 最多 8 條連線、每條連線 4 個 channel、3 次驗證嘗試（金鑰被拒後延遲 1 秒）、30 秒內要完成登入、15 分鐘沒有流量就關閉 |

服務使用 [ssh2](https://github.com/mscdex/ssh2)。ML-KEM 的支援還沒有出現在 npm 的正式版，所以 ssh2 先鎖定在它 `master` 分支的某個 commit，等正式版包含之後再改回正式版（見 `.cowork/decisions/admin-ssh.md`）。

## 協定

在 `testdummy-admin` channel 上，GUI 用以換行分隔的 JSON-RPC 2.0 說 MCP，格式和 MCP 的 stdio 傳輸相同：每則訊息是一行 UTF-8 JSON，以 `\n` 結尾。每個 channel 都是獨立的 MCP 工作階段：先送 `initialize`，再送 `notifications/initialized`。伺服器回報的名稱是 `ABMPT-TestDummy`，顯示名稱是 `ABMPT-TestDummy (admin)`。

可以用 OpenSSH 9.9 以上的版本試試（需要支援 `mlkem768x25519-sha256`）：

```sh
ssh -p 3401 -i ~/.ssh/id_ed25519 -s admin@<主機> testdummy-admin
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cli","version":"0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"bot-list","arguments":{}}}
```

## 工具

管理通道不算是在使用 bot：這些工具都不會改變 bot 的 `lastUsed`，所以在 GUI 上查看 bot 不會讓它免於閒置移除。

| 工具 | 參數 | 結果 |
|---|---|---|
| `bot-list` | 無 | 和 AI 用的 `bot-list` 相同：`{ maxBots, idleTimeoutMinutes, bots: [...] }`，每個 bot 有 `bot`、`server`、`state`、`lastMessageId`、`lastError`、`lastDisconnectReason`、`createdAt`、`lastUsed`、`removedIfIdleUntil`，用帳號池帳號登入的機器人還有 `account`（帳號的 UUID） |
| `bot-log` | `bot`（名稱，不分大小寫）；`sinceId`（預設 0）；`limit`（1–500，預設 100）；`types`（訊息類型的陣列，見[訊息紀錄](MCP-TOOLS.md#訊息紀錄)）；`format`（`plain` 或 `tagged`） | `sinceId` 之後的訊息紀錄，格式和 `read-chat` 相同，開頭是 `lastId=<n>`。下次把這個 id 當成 `sinceId` 傳入，就只會讀到新訊息 |
| `bot-remove` | `bot` | 讓 bot 離線並刪除；還在用它的 AI 會收到「No bot named ...」 |
| `account-list` | 無 | `{ accounts: [...], signIns: [...] }`。每個帳號有 `name`、`uuid`、`status`（`ok` 或 `needs-login`）、`error`、`addedAt`、`lastLoginAt`、`usedBy`（機器人名稱）。每個用 `account-add` 開始的登入有 `id`、`status`（`pending` 或 `failed`）、`startedAt`，等待中時有 `login`（欄位和 `account-add` 的結果相同），失敗時有 `error` |
| `account-add` | 無 | 開始 Microsoft 裝置代碼登入：`{ id, userCode, verificationUri, link, expiresAt }`。顯示代碼與連結。在那裡登入的 Minecraft 帳號會被加入；如果已經在帳號池裡，就換上新的 token（`needs-login` 的帳號就是這樣重新登入，新的登入成功前舊 token 會保留）。之後輪詢 `account-list`，直到這個登入從 `signIns` 消失（帳號以 `ok` 出現），或顯示 `failed` |
| `account-remove` | `account`（遊戲名稱、UUID 或登入的 `id`） | 刪除帳號和它的 token，正在用它的機器人也會被移除；或移除一個登入，還在等代碼時會取消 |

錯誤和 AI 用的工具一樣，以 `isError: true` 的工具結果加上說明回傳。

## 帳號池

機器人可以用來登入伺服器的 Microsoft 帳號（正版模式）。只有這個通道能新增、登入和移除帳號；AI 只能列出帳號（`account-list`），並在 `bot-create` 用 `account` 選一個，永遠看不到 token 或登入代碼。

- **登入：** `account-add` 向 Microsoft 取得裝置代碼（流程和 client ID 與 minecraft-protocol 相同，透過 [prismarine-auth](https://github.com/PrismarineJS/prismarine-auth)）。使用者開啟 `link` 登入，服務碰不到密碼。代碼大約 15 分鐘後失效，同時最多 3 個登入在等代碼。帳號必須擁有 Minecraft: Java Edition。帳號沒有別名，工具用遊戲名稱或 UUID 指定；在 Mojang 改名的帳號，重新登入後才會換成新名稱。
- **token：** prismarine-auth 的 token 快取，以明文 JSON 存在 Docker volume `accounts`（`/data/accounts/tokens/<uuid>/`），只有服務使用者能讀（資料夾 700、檔案 600）。`/data/accounts/accounts.json` 只記名稱、UUID 與時間，沒有 token。`docker compose down -v` 會刪掉這個 volume。
- **機器人：** 機器人用保存的 token 登入，token 會自動更新。token 失效時（大約 90 天沒用，或在 Microsoft 帳號裡撤銷授權），機器人會停止重試而不是要求新的代碼，帳號狀態變成 `needs-login`，直到用 `account-add` 重新登入。
- **一個帳號一個機器人：** 機器人以名稱識別，而帳號的名稱固定，所以同一個帳號的第二個機器人會被拒絕。同一個帳號重複登入時，伺服器本來也會踢掉先登入的那個。
- 不限制帳號能連哪些伺服器。

## 開啟或關閉

重新執行 setup 並選「設定」（Linux／macOS：`sudo ./setup.sh`，Windows：`.\setup.ps1`），第 4 步會詢問桌面 GUI。開啟時，setup 會把 `docker-compose.ssh.yml` 加進 `.env` 的 `COMPOSE_FILE`，這個檔案會發布埠號、把 `deploy/ssh/` 以唯讀掛到 `/ssh`，並設定 `TESTDUMMY_ADMIN_SSH_LISTEN`。回答「否」或沒有選任何金鑰時會把它拿掉，埠也不會發布。

不用 Docker 時，用 `--admin-ssh-listen <host:port>` 和 `--admin-ssh-dir <目錄>`（或環境變數 `TESTDUMMY_ADMIN_SSH_LISTEN`、`TESTDUMMY_ADMIN_SSH_DIR`）開啟同一個通道。目錄裡沒有管理金鑰時，服務會記錄警告，不會監聽。
