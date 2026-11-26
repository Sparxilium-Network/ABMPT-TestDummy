# 中央服務實測

2026-11-27，分支 `dev/docker-depoly`。服務以 `setup.sh` 部署（測試時用 shell 環境變數 `ABMBT_BIND=127.0.0.1`、`ABMBT_IDLE_TIMEOUT=2` 覆蓋 `.env`），Minecraft 端是 ABMPT 的 testdummy 實例（Folia 26.2 + ViaVersion/ViaBackwards）。所有呼叫都透過 `scripts/smoke.mjs` 走 HTTP。

## 結果

| 項目 | 結果 |
|---|---|
| `/health` | 200，不需要 token |
| 無 token／錯誤 token | 401；log 中沒有出現 token |
| `GET /mcp`、壞 JSON、未知路徑 | 405、400、404 |
| 2 MB body（Content-Length 與 chunked） | 413；超過 16 MB 直接斷線 |
| 未給 `bot`、不存在的 bot、名稱格式錯誤 | 清楚的錯誤（`bot` 為必填） |
| 連不上的伺服器（拒絕、無回應） | 回錯誤並移除機器人 |
| 兩個機器人進服、彼此收到聊天（含中文） | 通過 |
| 兩個用戶端同時呼叫（A 的 wait-for-message 進行中，B 送訊息） | 通過，互不阻塞 |
| 機器人跨 MCP 連線保留 | 通過（每次 smoke 都是新連線） |
| BetterGUI 主選單 → 子選單 → 返回 → 子選單 → 關閉，分成多個連線操作 | 通過，開關訊息順序正確 |
| 主控台 kick | 記錄 kicked／disconnected，約 4 秒後自動重連 |
| 閒置回收（2 分鐘） | 每 50 秒操作一次的 SvcDummy_1 保留；不動的 SvcDummy_2 約 3 分鐘後（2 分鐘 + 每分鐘檢查）被移除並離線 |
| `docker compose restart` | 1 秒內 SIGTERM 正常結束，重啟後健康檢查通過 |

## 發現並修正的問題

- 超過 1 MB 的 body 原本直接斷線，用戶端收到 ECONNRESET 而不是錯誤碼 → 改成丟棄剩餘內容後回 413（上限 16 MB）。
- 閒置回收的單元測試依賴計時器，在 Docker 建置時失敗 → `reapIdle(now)` 可注入時間，測試改為確定性。
- 聊天訊息的發送者重複顯示（`<A> <A> hi`）→ 文字已以 `<名稱>` 開頭時不再加上。

## 環境注意事項

- **同名離線帳號會互踢**。測試時本機還有其他 session 留下的舊 stdio 程序用 `TestDummy_1`／`TestDummy_2` 連同一台伺服器，與服務裡的同名機器人互相「logged in from another location」，也一直佔用 Paper 的連線節流。服務只能擋住自己內部的重名，外部的擋不了；改用 `SvcDummy_1`／`SvcDummy_2` 後正常。
- Paper `connection-throttle` 4 秒：同時建立兩個機器人時第二個會被節流；間隔 5 秒以上建立即可。
- 測試機器人沒有 op，`/list` 等指令會回「Unknown or incomplete command」，屬正常。
