# ABMBT-TestDummy

> 最後修改：2026-11-27 ｜ 基於 commit：`0e652a0`

給 Minecraft 插件開發用的測試機器人 MCP server。讓 AI Agent 以一個離線模式玩家的身分進入測試伺服器，執行指令、讀取伺服器回傳的所有訊息（包含系統訊息、指令回饋、action bar、title），並操作插件 GUI。

基於 [mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39，支援的 Minecraft 版本以 mineflayer 為準。

## 需求

- Node.js 22 以上
- 開啟離線模式（`online-mode=false`）的測試伺服器

## 安裝與建置

```powershell
npm install
npm run build
```

## 在 MCP client 中使用

以 Claude Code 的 `.mcp.json` 為例：

```json
{
  "mcpServers": {
    "testdummy-1": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js", "--host", "127.0.0.1", "--port", "25565", "--username", "TestDummy_1"]
    }
  }
}
```

### 參數

| 參數 | 預設值 | 說明 |
|------|--------|------|
| `--host` | `localhost` | 伺服器位址 |
| `--port` | `25565` | 伺服器 port |
| `--username` | `TestDummy` | 機器人名稱（3–16 個英數字或底線） |
| `--version` | 自動偵測 | 指定 Minecraft 版本，例如 `1.21.11` |
| `--max-messages` | `500` | 訊息紀錄保留筆數 |
| `--reconnect-delay` | `3000` | 斷線後自動重連的初始等待時間（毫秒），之後指數退避，最長 60 秒 |
| `--log-level` | `info` | `debug` / `info` / `warn` / `error`，輸出到 stderr |

## 工具

| 工具 | 用途 |
|------|------|
| `bot-status` | 連線狀態、座標、血量、遊戲模式、線上玩家、最新訊息 id |
| `send-chat` | 發送聊天訊息或指令 |
| `run-command` | 執行指令並回傳之後收到的訊息；可指定 `expect` 正規表示式等待特定回應 |
| `read-chat` | 讀取訊息紀錄（玩家聊天、系統訊息、action bar、title、連線事件），可依 id、類型、正規表示式過濾 |
| `wait-for-message` | 等待符合正規表示式的訊息 |
| `list-inventory` | 列出背包物品（含自訂名稱與 lore） |
| `get-window` | 查看目前開啟的容器／插件 GUI |
| `click-window` | 點擊 GUI 中的格子 |
| `close-window` | 關閉目前的 GUI |
| `reconnect` | 重新進入伺服器 |
| `disconnect` | 離開伺服器並停止自動重連 |

開發相關說明見 [docs/PROJECT-DEV.md](docs/PROJECT-DEV.md)。

## 授權

AGPL-3.0，見 [LICENSE](LICENSE)。
