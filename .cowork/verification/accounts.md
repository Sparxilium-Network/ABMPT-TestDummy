# 帳號池實測

2026-12-17

## 單元測試（`src/test/accounts.test.ts`，假的 Microsoft 登入）

- 新增帳號：先回傳代碼與連結，登入中只出現在 `listSignIns`（管理通道）；成功後記錄名稱與 UUID，token 從暫存資料夾移到 `tokens/<uuid>/`，索引裡沒有 token；重新建立 store 後仍在，可用名稱（不分大小寫）或 UUID（有無連字號）找到。非 Windows 時檢查檔案 600、資料夾 700。
- 第一次登入失敗：列出 `failed` 與錯誤、不留 token，可以 `remove`。
- 沒有 Java 角色：失敗並說明原因。
- 重新登入（同一個 UUID 再跑一次 `account-add`）：失敗時舊 token 保留；`needs-login` 時 `require` 拒絕；成功後恢復 `ok`、更新名稱、保留 addedAt；第二個帳號、依名稱移除。
- 進行中的登入：最多 3 個、以 id `remove` 會取消（取消後才完成也不會寫入）。
- bot 的登入選項：`auth: 'microsoft'`、cache factory、`onMsaCode` 丟出 `NEEDS_LOGIN`。
- BotRegistry：bot 以帳號名稱命名、`username` 不符時拒絕、未知帳號、沒有帳號池時的錯誤、同帳號第二個 bot 被拒。
- 設定：`--accounts-dir` 與 `TESTDUMMY_ACCOUNTS_DIR`。

## Docker

- 映像檔建置成功；`/data/accounts` 是 uid 10001、700，新建的具名 volume 沿用這個擁有者，服務可寫入。
- 容器以 `TESTDUMMY_ACCOUNTS_DIR=/data/accounts` 啟動，log 顯示 `Account pool in /data/accounts (0 account(s))`，建立的 `tokens/` 也是 700。

## 未驗證

- 還沒有用真的 Microsoft 帳號跑過裝置代碼登入，也還沒有實際用正版帳號讓 bot 進伺服器（需要使用者登入）。
- token 失效時 bot 停止重連、帳號變成 `needs-login` 的流程只有單元層級的檢查。
- ABMPT-GUI 的帳號池畫面已完成（ABMPT-GUI 的 feat/account-pool 分支，尚未合併），已照拿掉別名後的規格改好（GUI 回報）。新增與重新登入都呼叫 `account-add {}`；`account-remove` 一律送 UUID 或登入 id。GUI 用新格式的假 accounts.json 測過列表和移除。GUI 那邊用本 repo 的 dist 測過：沒有帳號池時的錯誤（錯誤文字前面有 `Error: `，GUI 用包含比對）、列表、移除；真的登入、重新登入、usedBy 與連帶移除 bot 還沒測。
