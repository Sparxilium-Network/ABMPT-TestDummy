# 機器人行為實測

2026-11-27。這裡記錄機器人本身（訊息、GUI、事件）在實際伺服器上的行為；服務層的測試見 `central-service.md`。

## 測試環境規則

- 使用者指示：不要用 `essentialslite` 實例測試本專案，改用 ABMPT 上的專用實例 `testdummy`（Folia 26.2、`online-mode=false`）。用完要停止實例。
- `testdummy` 的插件（皆為 Modrinth 上 Folia + 26.2 的 release 版，已比對 sha512）：ViaVersion 5.12.3、ViaBackwards 5.12.3、zMenu 1.1.2.1、BetterGUI 10.7、LuckPerms 5.5.71（H2）。
- 權限：不給機器人 op。需要權限時用 LuckPerms 只給必要的 node，而且要在機器人第一次上線後才設定（之前 LuckPerms 沒有該玩家的資料）。
- 測試用選單：`plugins/BetterGUI/menu/main.yml`、`sub.yml`（主選單 slot 11 開二級選單、slot 15 回訊息；二級選單 slot 13 回訊息、18 `back-menu`、26 關閉；開啟／關閉都會 `tell`）。

## 訊息

- 版本自動偵測選到 26.1，透過 ViaBackwards 連進 26.2 伺服器，不需要指定版本。
- Brigadier 未知指令錯誤、插件訊息（含中文）、join/left 廣播記錄為 `system`。
- console 的 `/msg`、`/say` 記錄為 `chat`（1.19+ 走 chat type），sender 為空。
- title、subtitle 轉成純文字；action bar 收得到；`tellraw` 的 `click_event`／`hover_event` 保留在 json 裡。
- `list-inventory`／`get-window`：component 格式的自訂名稱與 lore（含中文、legacy `&` 色碼）正確轉成純文字。

## GUI

- zMenu（console `zm open basic_inventory <player>`）：`get-window` 讀到 generic_9x2、標題、物品名稱與 lore；`click-window` 觸發 consoleCommands；插件取消點擊時物品不會進背包；`close-window` 後 `get-window` 回傳沒有視窗。
- BetterGUI：選單名稱要帶 `.yml`（`openmenu main.yml`），權限是 `bettergui.<檔名>.yml`；沒權限時只收到 `[BetterGUI] You don't have permission to do this`。
- BetterGUI 二級選單：主選單 → slot 11 進子選單（視窗 id 換新、訊息依序 MAIN closed、SUB opened）→ slot 18 返回 → 再進子選單 → slot 26 關閉，全部正確，物品沒有進背包。
- `click-window` 在視窗切換後回傳新視窗的內容，可以直接用來確認跳轉結果。
- 機器人剛連線、還沒 spawn 時對它開選單會找不到玩家；要等 `spawned` 事件後再操作。

## 事件

- 死亡：console `kill` → `system`「was killed」與 `event` died。
- 被踢：`event`「kicked: <原因>」、`disconnected`，退避約 3–4 秒後自動重連並 spawn。
- `reconnect`：舊連線結束後重新 spawn，事件依序記錄。

## 實測發現並已修正的問題

- 固定 3 秒重連間隔小於 Paper 的連線節流（同 IP 4 秒），導致永遠被拒 → 改為指數退避加隨機延遲。
- mineflayer 不處理 `action_bar` 封包，`title` 事件會把 NBT component 弄壞 → 直接監聽原始封包。
- prismarine-chat 的 `_sanitizeJson` 會丟掉 `click_event` → json 改取自原始 `system_chat` 封包。
- 連線中途呼叫 `disconnect` 時 `bot.quit` 還不存在 → fallback 到 `bot._client.end`。

## 未驗證

- 死亡後單獨的 `respawned` 事件（測試時死亡後 70 ms 就被踢）。
- 需要先取得物品的 GUI 操作（例如商店購買後物品進背包）、shift-click、右鍵點擊。
- NBT byte 欄位（例如 `bold`）在 json 裡是 `1`，不是 `true`；目前沒有轉換。
- `npm audit`：yggdrasil 底下的 `uuid` 有 moderate 弱點（GHSA-w5hq-g745-h8pq），只在 Microsoft/Mojang 驗證時用到，離線模式不受影響，暫不處理。
