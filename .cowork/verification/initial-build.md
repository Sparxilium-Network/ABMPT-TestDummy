# 首版驗證

2026-11-27（Node v26.12.1，Windows）

- `tsc`（TypeScript 7.0.2）：無錯誤。
- `node --test dist/test/`：MessageLog 7 項測試全數通過。
- MCP smoke test（`scripts/smoke.mjs`，連到不存在的 `127.0.0.1:1`）：
  - 11 個工具都有列出；stdout 沒有被污染（JSON-RPC 正常）。
  - `bot-status` 回傳 offline、lastError；`read-chat` 遇到無效 regex 時回傳 isError；`send-chat` 在離線狀態下等 15 秒後回傳 isError。
  - 自動重連迴圈正常；stdin 關閉後程式會結束。
- 未驗證：還沒有連過真實伺服器，所以 spawn、message/title 解析、inventory、GUI 點擊、reconnect 都還沒有實際測過。當時測試伺服器拒絕連線。
- `npm audit`：yggdrasil 底下的 `uuid` 有一個 moderate 等級的弱點（GHSA-w5hq-g745-h8pq，在傳入 buf 參數時才會觸發）。yggdrasil 只在 Microsoft/Mojang 驗證時使用，離線模式用不到，暫不處理。
