# 設定 AI 用戶端

> 最後修改：2026-11-27 ｜ 基於 commit：`be46d1c`

相關文件：[MCP 工具一覽](MCP-TOOLS.md)、[開發說明](PROJECT-DEV.md)。

ABMBT-TestDummy 以 Docker Compose 部署成區網內常駐的中央服務，AI 透過 HTTP 連線使用，像 ABMPT 一樣。機器人由 AI 用 `bot-create` 指定伺服器位址、遊戲埠和名稱建立；服務可以同時管理多個機器人（預設上限 10 個），所有 AI 共用。

## 測試伺服器需求

- `server.properties` 設定 `online-mode=false`，機器人才能以離線模式登入。
- 伺服器版本比 mineflayer 支援的版本新時，需要安裝 ViaVersion 與 ViaBackwards。
- Paper 預設同一個 IP 每 4 秒只接受一次連線（`bukkit.yml` 的 `settings.connection-throttle`）。多個機器人同時連線時，有些會先被拒絕，之後會自動退避重試。想讓它們立刻全部連上，可以在測試伺服器把這個值設為 `-1`。

## 工具逾時

`wait-for-message` 最多可以等待 120 秒，`run-command` 最多 70 秒。用戶端的 MCP 工具逾時建議設為 180 秒以上。

## 部署

> [!WARNING]
> 服務目前是**純 HTTP**，token 以明文在網路上傳送；**所有 AI 共用一個 token**，彼此看得到、也能操作對方的機器人；**不限制機器人可以連線的主機**，拿到 token 的人可以讓服務以離線模式連到任何 Minecraft 伺服器。請只在受信任的開發用區網中使用，不要把埠開放到網際網路。

需要 Docker（含 Compose v2）。在要常駐服務的主機上：

```sh
git clone <repo> ABMBT-TestDummy
cd ABMBT-TestDummy
./setup.sh                    # Windows：.\setup.ps1
```

腳本會：

1. 在 `.env` 不存在時，從 `.env.example` 建立它並產生隨機 token（已存在就沿用，不覆寫）。
2. 執行 `docker compose up -d --build`，並等待服務就緒。
3. 印出用戶端設定範例。token 不會印在畫面上，請從 `.env` 的 `ABMBT_TOKEN` 取得。

`.env` 的設定：

| 變數 | 預設值 | 說明 |
|---|---|---|
| `ABMBT_TOKEN` | （自動產生） | AI 連線用的 token，至少 16 字元 |
| `ABMBT_PORT` | `3308` | 對外的埠 |
| `ABMBT_BIND` | `0.0.0.0` | 綁定的位址；只給本機用時改成 `127.0.0.1` |
| `ABMBT_IDLE_TIMEOUT` | `30` | 機器人超過幾分鐘沒有被操作就自動回收；`0` 為不回收 |
| `ABMBT_MAX_BOTS` | `10` | 同時存在的機器人上限 |

改完 `.env` 後執行 `docker compose up -d` 套用。其他操作：

```sh
docker compose logs -f     # 查看 log
docker compose down        # 停止（所有機器人會離線）
```

升級：`git pull` 後重新執行安裝腳本（`.env` 會沿用），或直接執行 `docker compose up -d --build`。服務重啟時，所有機器人都會離線並被清除。

Minecraft 伺服器和服務跑在同一台主機上時，`bot-create` 的 `host` 要用 `host.docker.internal`，不能用 `localhost`（`compose.yaml` 已經設定好，Linux 也能用）。

## 用戶端設定

在 AI 所在的機器設定環境變數 `ABMBT_TOKEN`（值同服務的 `.env`），再依用戶端加入設定。以下的 `<服務主機>` 是跑服務那台主機的位址。

**Claude Code**（專案的 `.mcp.json`）：

```json
{
  "mcpServers": {
    "testdummy": {
      "type": "http",
      "url": "http://<服務主機>:3308/mcp",
      "headers": { "Authorization": "Bearer ${ABMBT_TOKEN}" }
    }
  }
}
```

`${ABMBT_TOKEN}` 會在啟動時從環境變數展開，所以這個檔案可以不含 token。不要把 token 直接寫進會加入版本控制的檔案。

**Codex CLI**（`~/.codex/config.toml`）：

```toml
[mcp_servers.testdummy]
url = "http://<服務主機>:3308/mcp"
bearer_token_env_var = "ABMBT_TOKEN"
tool_timeout_sec = 180
```

**Gemini CLI**（`~/.gemini/settings.json` 或專案的 `.gemini/settings.json`）：

```json
{
  "mcpServers": {
    "testdummy": {
      "httpUrl": "http://<服務主機>:3308/mcp",
      "headers": { "Authorization": "Bearer $ABMBT_TOKEN" },
      "timeout": 180000
    }
  }
}
```

## 端點

| 路徑 | 說明 |
|---|---|
| `POST /mcp` | MCP Streamable HTTP（無 session），需要 `Authorization: Bearer <token>` |
| `GET /health` | 健康檢查，不需要 token，只回傳 `{"ok":true}` |
