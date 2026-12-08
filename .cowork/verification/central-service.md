# 中央服務實測

2026-11-27。服務以 `deploy/` 的 setup 部署，Minecraft 端是 ABMPT 的 testdummy 實例（Folia 26.2 + ViaVersion/ViaBackwards）。呼叫透過 `scripts/smoke.mjs` 或 Claude Code 的 MCP（HTTP）。

## 單元測試

47 項全數通過（2026-12-09；含 format、聊天按鈕、HUD、方塊與角度計算，以及 message-log、bot-registry、config、http-server），也在 Docker 建置時執行。

## HTTP 與多機器人

| 項目 | 結果 |
|---|---|
| `/health` | 200，不需要 token |
| 無 token／錯誤 token | 401；log 中沒有出現 token |
| `GET /mcp`、壞 JSON、未知路徑 | 405、400、404 |
| 2 MB body（Content-Length 與 chunked） | 413；超過 16 MB 直接斷線 |
| 未給 `bot`、不存在的 bot、名稱格式錯誤 | 清楚的錯誤 |
| 連不上的伺服器（拒絕、無回應） | 回錯誤並移除機器人 |
| 兩個機器人進服、彼此收到聊天（含中文） | 通過 |
| 兩個用戶端同時呼叫（A 的 wait-for-message 進行中，B 送訊息） | 通過，互不阻塞 |
| 機器人跨 MCP 連線保留 | 通過 |
| BetterGUI 主選單 → 子選單 → 返回 → 子選單 → 關閉，分成多個連線操作 | 通過，開關訊息順序正確 |
| 主控台 kick | 記錄 kicked／disconnected，約 4 秒後自動重連 |
| 閒置回收（設成 2 分鐘） | 持續操作的機器人保留；不動的約 3 分鐘後被移除並離線 |
| `docker compose restart` | 1 秒內 SIGTERM 正常結束，重啟後健康檢查通過 |
| `format: "tagged"`（2026-12-09，ABMPT 的 BetterGUI 測試實例 Folia 26.2） | tellraw 的具名色、十六進位色、粗體、未解析的 `<red>` 顯示為 `\<red>`；成就訊息（translate）正確填入參數並帶 `<green>`；action bar 的底線；`give` 物品的自訂名稱與 lore（含 `italic:false` 與未設定時的暗紫色斜體）；BetterGUI 選單標題與物品，包括 `&` 色碼、`&#rrggbb`、所有格式碼，結果與 `menu/example.yml` 一致 |
| `click-chat`（2026-12-09，同一個測試實例） | tellraw 帶 6 種按鈕：全部列出（含懸停文字、show_item、payload）；`run_command` 送出 `/say` 並收到結果；`suggest_command` 預設不送、`send`+`append` 送出 `/msg Bob hello`；`copy_to_clipboard` 只回報；只有 insertion 時提示用 `shift`；多個符合時要求 `index`；不存在的訊息編號回錯誤。`custom`：照 minecraft-data 定義送出時伺服器解碼失敗並踢人，改為手動組封包後無 payload、字串、compound 三種都不再被踢。之後用自製測試插件 ClickProbe 驗證：無 payload、字串 `"hello"`、整數 `7`、compound `{choice:2,list:[1,2,3],name:"x",ratio:1.5d}` 在插件端都原樣收到（型別正確）；Paper `ClickEvent.callback` 實際上是 custom `paper:click_callback`，payload 的 id 是 int array，最初被轉成 hex 字串送回而沒有反應，改為送回原始 NBT 後回呼執行成功，第二次點擊依 Paper 預設（只能用一次）沒有反應。玩家聊天（`/say`）中的玩家名稱也列出按鈕（suggest_command、insertion、show_entity）。 |
| Claude Code 的 MCP（`.mcp.json` HTTP + `${ABMPT_TESTDUMMY_TOKEN}`） | bot-create、run-command、bot-status、read-chat、bot-remove 都正常 |

## 部署

- `setup.ps1`（Windows PowerShell 5.1）：首次安裝、`upgrade`（token 不變、修改後的設定生效）、既有安裝選「設定」並保留 token、設定錯字時 8 秒內偵測到容器 restarting 並顯示 `unknown setting` 的 log。
- `setup.sh`：在 `docker:29-cli` 容器（Alpine + bash）裡經 Docker socket 執行；首次安裝後 token 為 `-r-------- 10001 10001`；`upgrade` token 不變；`--help` 正常；未知參數 exit 2。英文版同樣通過。
- 綁定位址與埠號（2026-12-08）：`setup.ps1` 選 127.0.0.1:3401 後容器發布為 `127.0.0.1:3401`；輸入錯誤的位址、非數字埠號、已被占用的埠號（本機程式）都會要求重填；選回服務自己正在用的埠號可以通過；`upgrade` 最後顯示埠號與 MCP 網址。`setup.sh`（純文字）：選到其他容器占用的埠號會要求重填；`upgrade` 時 `.env` 的埠號被占用會在動到服務前停止。gum：在 pty 中以按鍵操作選單、確認、位址清單、文字輸入正常；GitHub 下載在 SHA-256 不符時不安裝、相符時安裝。
- 容器：uid 10001；`/config/config.conf` 與 `/run/secrets` 皆唯讀；環境變數中沒有 token；映像檔 `/app` 不含 deploy/。

## 發現並修正的問題

- 超過 1 MB 的 body 原本直接斷線，用戶端收到 ECONNRESET → 丟棄剩餘內容後回 413。
- 閒置回收的單元測試依賴計時器，在 Docker 建置時失敗 → `reapIdle(now)` 注入時間。
- 聊天訊息的發送者重複顯示（`<A> <A> hi`）→ 文字已以 `<名稱>` 開頭時不再加上。
- PS 5.1：`ValidateSet` 一直綁在參數變數上；`ErrorActionPreference=Stop` 把 docker 的 stderr 當成例外；傳給原生程式的雙引號被吃掉；`ConvertTo-Json` 轉義 `<` `>`。
- compose 專案名稱預設取目錄名 `deploy` → 指定 `name: abmpt-testdummy`。
- `setup.ps1` 無法覆寫帶 ReadOnly 屬性的 token 檔 → 先清除屬性。

## 環境注意事項

- **同名離線帳號會互踢**。服務只擋自己內部的重名；其他程式用同名連同一台伺服器時會互相「logged in from another location」。測試請用不易重複的名稱。
- Paper `connection-throttle` 4 秒：同時建立多個機器人時會被節流，之後自動退避重試；間隔 5 秒以上建立即可。
- 服務跑在 Docker 裡：Minecraft 伺服器在同一台主機時 `host` 用 `host.docker.internal`；在其他主機時用該主機的區網位址。
- 測試機器人沒有 op，`/list` 等指令會回「Unknown or incomplete command」，屬正常。
