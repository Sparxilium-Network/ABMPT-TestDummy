# 帳號池（正版帳號）

2026-12-17

## 使用者的決定

- 要做帳號池，讓 bot 可以用 Microsoft 帳號登入（正版伺服器、真實 UUID 與皮膚）。
- AI 用的 MCP 可以直接列出帳號（`account-list`），並在 `bot-create` 用 `account` 選帳號。
- 不另外加鎖：帳號和 bot 一樣是所有用戶端共用。
- 新增、重新登入、移除帳號只在桌面 GUI（管理 SSH 通道）做，不做 CLI。
- 不限制帳號能連哪些伺服器，預設使用者知道自己在做什麼。
- token 保存方式：prismarine-auth 的明文 JSON，放在只有服務使用者能讀的 Docker volume。不另外加密（金鑰也只能放在同一台主機，效益有限）。
- GUI 端由 ABMPT-GUI session 實作，本 repo 提供工具與規格（docs/ADMIN-SSH.md）。
- 2026-12-17 使用者決定拿掉別名：帳號以 Minecraft UUID 識別，工具用遊戲名稱或 UUID 指定。`account-add` 不需要參數，登入的是哪個帳號就加入哪個；已在池裡的帳號就換新 token（取代原本的 `account-login`）。
- 四個插件各要 2 個 bot 這類情況：建議先用離線 bot，正版帳號只在插件依賴正版時才用；同一帳號同時連不同伺服器（需要改 bot 識別方式）暫不做。

## 設計

- `src/accounts.ts` 的 `AccountStore`：
  - `<dir>/accounts.json`：遊戲名稱、UUID、加入與最後登入時間，沒有 token。
  - `<dir>/tokens/<uuid>/<cache>.json`：prismarine-auth 的 token 快取，用自訂 cache factory 寫入（檔案 600、資料夾 700、先寫暫存檔再改名）。
  - 登入選項和 minecraft-protocol 的預設相同（live flow、Nintendo Switch 的 client ID），這樣 bot 連線時可以直接讀同一份快取。
  - 裝置代碼登入有自己的 id（`signin-xxxxxxxx`），先寫到 `tokens/<id>.signin/`，成功後依登入的 UUID 取代該帳號的 token；失敗或取消時舊 token 不動。服務重啟時清掉殘留的暫存資料夾。失敗的登入保留最近 10 筆給 GUI 顯示。
  - 同時最多 3 個登入在等代碼。
  - 沒有 Java 版角色時登入失敗。
- bot 連線：`botAuth` 給 mineflayer `auth: 'microsoft'` 與 cache factory，`onMsaCode` 直接丟出含 `NEEDS_LOGIN` 的錯誤，所以 bot 永遠不會自己開始互動式登入（否則每次重連都會向 Microsoft 要一組新代碼）。BotManager 收到這個錯誤就停止重連，帳號狀態變成 `needs-login`。
- 一個帳號同時只會有一個 bot：bot 以名稱識別，而帳號的名稱固定，所以第二個會因為名稱重複被拒。這不是額外加的鎖，伺服器本來也會踢掉同帳號先登入的那個。
- 帳號名稱來自登入時的 profile。之後在 Mojang 改名的話，要重新登入（`account-add`）才會更新。
- 預設：`deploy/docker-compose.yml` 一律設定 `TESTDUMMY_ACCOUNTS_DIR=/data/accounts` 並掛具名 volume `accounts`；Dockerfile 預先建立 `/data/accounts`（uid 10001、700），新 volume 會沿用。沒有管理通道就沒辦法新增帳號，所以實際上是隨管理通道開啟。
- prismarine-auth 原本就是 minecraft-protocol 的相依（同一個 3.1.1），改成直接相依只是為了在 `account-add` 時呼叫它。
