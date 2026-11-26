# 實機驗證

## 測試環境規則
- 2026-11-27 使用者指示：不要用 `essentialslite` 實例測試本專案。本專案使用 ABMPT 上的專用實例 `testdummy`（Folia 26.2、`online-mode=false`），插件從 Modrinth 取得。
- `testdummy` 實例的插件（皆為 Modrinth 上 Folia + 26.2 的 release 版，下載後已比對 sha512）：ViaVersion 5.12.3、ViaBackwards 5.12.3、zMenu 1.1.2.1。

## 第一輪（2026-11-27，essentialslite 實例，之後已改用 testdummy）
- 版本自動偵測選到 26.1，可透過 ViaBackwards 連進 26.2 伺服器，不需要指定 `--version`。
- 系統訊息：Brigadier 未知指令錯誤、NextEco 中文餘額訊息、join/left 廣播都記錄為 `system`。
- console 的 `/msg` 會記錄為 `chat`（1.19+ 的私訊走 chat type），sender 為空。
- `run-command`（不帶 expect）：可以收集到指令回饋。
- `list-inventory`：component 格式（`custom_name`、`lore`）的自訂名稱與 lore 可以正確轉成純文字（含中文）。
- `reconnect`：舊連線結束後重新 spawn，事件依序記錄。
- 修正後（新版 build 用 `scripts/smoke.mjs` 驗證）：title、subtitle 轉成純文字；action bar 收得到；`tellraw` 的 `click_event`/`hover_event` 保留在 json 裡；兩個 bot 從同一個 IP 同時連線時，其中一個被限流，退避到第 2 次重試後成功 spawn。

## 第二輪（2026-11-27，testdummy 實例，新版 build）
- GUI（console 執行 `zm open basic_inventory <player>` 開啟 zMenu 範例選單）：
  - `get-window`：type `minecraft:generic_9x2`、標題、18 格、3 個物品的名稱與 lore（含 `&` 色碼的 legacy 文字）都正確。
  - `click-window` slot 17：收到 zMenu consoleCommands 的 `say`（記錄為 `chat`，因為 1.19+ 的 `/say` 走 chat type）。
  - `click-window` slot 4：插件取消了點擊，物品沒有進入背包（`list-inventory` 為空）。
  - `close-window` 之後，`get-window` 回傳 No window is open。
- 死亡：console `kill` → `system`「was killed」與 `event` died。
- 被踢：console `kick` → `event`「kicked: <中文原因>」、`disconnected`，退避 3.4 秒後自動重連並 spawn。
- 注意：bot 剛連線、還沒完全進入伺服器時執行 `zm open` 會回傳找不到玩家；要等 `spawned` 事件出現後再操作。

## 實測發現並已修正的問題
- 固定 3 秒重連間隔小於 Paper 的連線限流時間（同 IP 4 秒），導致永遠被拒 → 改為指數退避加隨機延遲。
- mineflayer 不處理 `action_bar` 封包，`title` 事件會把 NBT component 弄壞 → 改為直接監聽原始封包。
- prismarine-chat 的 `_sanitizeJson` 會丟掉 `click_event` → json 改取自原始 `system_chat` 封包。
- 連線中途呼叫 `disconnect` 時，`bot.quit` 還不存在（插件尚未載入）→ 改為 fallback 到 `bot._client.end`。

## 未驗證
- 死亡後單獨的 `respawned` 事件：這次死亡後 70 ms 就被踢，還沒重生。
- 需要先取得物品的 GUI 操作（例如商店購買後物品進背包）、shift-click、右鍵點擊。
- NBT byte 欄位（例如 `bold`）在 json 裡是 `1`，不是 `true`；目前沒有轉換。
