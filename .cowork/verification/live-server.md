# 實機驗證

2026-11-27，測試伺服器：Folia 26.2，搭配 ViaVersion/ViaBackwards 5.12.3-SNAPSHOT、EssentialsLite、NextEco、LuckPerms、FreedomChat。

## 通過
- 版本自動偵測選到 26.1，可透過 ViaBackwards 連進 26.2 伺服器，不需要指定 `--version`。
- 系統訊息：Brigadier 未知指令錯誤、NextEco 中文餘額訊息、join/left 廣播都記錄為 `system`。
- console 的 `/msg` 會記錄為 `chat`（1.19+ 的私訊走 chat type），sender 為空。
- `run-command`（不帶 expect）：可以收集到指令回饋。
- `list-inventory`：component 格式（`custom_name`、`lore`）的自訂名稱與 lore 可以正確轉成純文字（含中文）。
- `reconnect`：舊連線結束後重新 spawn，事件依序記錄。
- 修正後（新版 build 用 `scripts/smoke.mjs` 驗證）：
  - title、subtitle 轉成純文字；action bar 收得到。
  - `tellraw` 的 `click_event`/`hover_event` 保留在 json 裡。
  - 兩個 bot 從同一個 IP 同時連線：其中一個被限流，退避到第 2 次重試後成功 spawn。

## 實測發現並已修正的問題
- 固定 3 秒重連間隔小於 Paper 的連線限流時間（同 IP 4 秒），導致永遠被拒 → 改為指數退避加隨機延遲。
- mineflayer 不處理 `action_bar` 封包，`title` 事件會把 NBT component 弄壞 → 改為直接監聽原始封包。
- prismarine-chat 的 `_sanitizeJson` 會丟掉 `click_event` → json 改取自原始 `system_chat` 封包。
- 連線中途呼叫 `disconnect` 時，`bot.quit` 還不存在（插件尚未載入）→ 改為 fallback 到 `bot._client.end`。

## 未驗證
- `get-window`、`click-window`、`close-window`：EssentialsLite 目前沒有 GUI，vanilla 也沒有指令能替玩家開啟容器，因此無法實測。
- 死亡/重生事件、被 kick 的事件（只看過登入階段的限流 kick）。
- NBT byte 欄位（例如 `bold`）在 json 裡是 `1`，不是 `true`；目前沒有轉換。
