# 設定 AI 用戶端

> 最後修改：2026-11-27 ｜ 基於 commit：`be46d1c`

相關文件：[MCP 工具一覽](MCP-TOOLS.md)、[開發說明](PROJECT-DEV.md)。

ABMBT-TestDummy 有兩種執行方式：

| 方式 | 適合 | AI 怎麼連 |
|---|---|---|
| **中央服務**（Docker Compose，HTTP） | 多台電腦、多個 AI 共用；像 ABMPT 一樣常駐 | 連 `http://<服務主機>:3308/mcp`，帶 token |
| **stdio**（本機 Node.js 或 `docker run -i`） | 單一 AI、單機使用 | AI 用戶端自己啟動程序，結束時程序一起結束 |

兩種方式的工具完全相同。機器人都是由 AI 用 `bot-create` 指定伺服器位址、遊戲埠和名稱建立，一個程序或服務可以同時管理多個機器人（預設上限 10 個）。

以下以 `C:/code/ABMBT-TestDummy` 為安裝路徑。

## 測試伺服器需求

- `server.properties` 設定 `online-mode=false`，機器人才能以離線模式登入。
- 伺服器版本比 mineflayer 支援的版本新時，需要安裝 ViaVersion 與 ViaBackwards。
- Paper 預設同一個 IP 每 4 秒只接受一次連線（`bukkit.yml` 的 `settings.connection-throttle`）。多個機器人同時連線時，有些會先被拒絕，之後會自動退避重試。想讓它們立刻全部連上，可以在測試伺服器把這個值設為 `-1`。

## 工具逾時

`wait-for-message` 最多可以等待 120 秒，`run-command` 最多 70 秒。用戶端的 MCP 工具逾時建議設為 180 秒以上。

## 中央服務

> [!WARNING]
> 中央服務目前是**純 HTTP**，token 以明文在網路上傳送；**所有 AI 共用一個 token**，彼此看得到、也能操作對方的機器人；**不限制機器人可以連線的主機**，拿到 token 的人可以讓服務以離線模式連到任何 Minecraft 伺服器。請只在受信任的開發用區網中使用，不要把埠開放到網際網路。

### 部署

需要 Docker（含 Compose v2）。在要常駐服務的主機上：

```sh
git clone <repo> ABMBT-TestDummy
cd ABMBT-TestDummy
./setup.sh --service          # Windows：.\setup.ps1 -Service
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

升級：`git pull` 後執行 `docker compose up -d --build`。服務重啟時，所有機器人都會離線並被清除。

Minecraft 伺服器和服務跑在同一台主機上時，`bot-create` 的 `host` 要用 `host.docker.internal`，不能用 `localhost`（`compose.yaml` 已經設定好，Linux 也能用）。

### 用戶端設定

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

### 端點

| 路徑 | 說明 |
|---|---|
| `POST /mcp` | MCP Streamable HTTP（無 session），需要 `Authorization: Bearer <token>` |
| `GET /health` | 健康檢查，不需要 token，只回傳 `{"ok":true}` |

## stdio

### 安裝

需要 Node.js 22 以上；或只用 Docker（見下方）。

```sh
./setup.sh            # Windows：.\setup.ps1
```

腳本會執行 `npm ci`、建置與單元測試，最後印出設定範例。

### 啟動參數

全部選填。不指定 `--host` 時，程序啟動後沒有任何機器人，由 AI 用 `bot-create` 建立；指定時，會在啟動時先建立一個機器人。

| 參數 | 預設值 | 說明 |
|---|---|---|
| `--host` | — | 啟動時就連線的伺服器位址 |
| `--port` | `25565` | 啟動時連線的遊戲埠（搭配 `--host`） |
| `--username` | `TestDummy` | 啟動時建立的機器人名稱（搭配 `--host`） |
| `--version` | 自動偵測 | 啟動時建立的機器人使用的 Minecraft 版本，例如 `26.1` |
| `--max-bots` | `10` | 同時存在的機器人上限 |
| `--idle-timeout` | stdio 為 `0`，`--http` 為 `30` | 機器人超過幾分鐘沒有被操作就自動回收；`0` 為不回收 |
| `--max-messages` | `500` | 每個機器人的訊息紀錄保留筆數 |
| `--reconnect-delay` | `3000` | 斷線後第一次重連的等待時間（毫秒），之後以指數退避增加，最長 60 秒 |
| `--log-level` | `info` | `debug`／`info`／`warn`／`error`，輸出到 stderr |
| `--http` | — | 改以 HTTP 提供服務（中央服務模式），需要環境變數 `ABMBT_TOKEN` |
| `--listen` | `127.0.0.1:3308` | `--http` 時監聽的位址與埠 |

### Claude Code

```sh
claude mcp add testdummy -- node C:/code/ABMBT-TestDummy/dist/main.js
```

也可以寫進專案的 `.mcp.json`：

```json
{
  "mcpServers": {
    "testdummy": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js"]
    }
  }
}
```

想要啟動時就自動連到固定的伺服器，在 `args` 後面加上 `"--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_1"`。

`.mcp.json` 裡如果還有其他含 token 的 MCP server（例如 ABMPT），不要把它加入版本控制；token 請改用 `${ABMPT_TOKEN}` 這類環境變數展開。

### Codex CLI

`~/.codex/config.toml`：

```toml
[mcp_servers.testdummy]
command = "node"
args = ["C:/code/ABMBT-TestDummy/dist/main.js"]
tool_timeout_sec = 180
```

### Gemini CLI

`~/.gemini/settings.json` 或專案的 `.gemini/settings.json`：

```json
{
  "mcpServers": {
    "testdummy": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js"],
      "timeout": 180000
    }
  }
}
```

### 用 Docker 執行 stdio

不想在本機安裝 Node.js 時，可以把 `node dist/main.js` 換成 `docker run -i --rm abmbt-testdummy`，容器同樣不開任何連接埠。

建置映像檔（在專案根目錄，三種方式擇一）：

```sh
./setup.sh --docker
.\setup.ps1 -Docker
docker build -t abmbt-testdummy .
```

建置時會順便執行單元測試；執行階段的映像檔只有正式相依套件和編譯結果，以非 root 的 `node` 使用者執行。

Claude Code 的 `.mcp.json`：

```json
{
  "mcpServers": {
    "testdummy": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "abmbt-testdummy"]
    }
  }
}
```

Codex CLI、Gemini CLI 也一樣：`command` 改成 `docker`，`args` 改成 `run -i --rm abmbt-testdummy`，後面可以再接啟動參數。

注意事項：

- 一定要加 `-i`（保持 stdin 開啟），但不要加 `-t`；TTY 會破壞 JSON-RPC 的輸出。
- 伺服器位址是從容器裡看到的位址。測試伺服器跑在同一台電腦上時，不能用 `localhost`，要改用 `host.docker.internal`（Docker Desktop 內建；Linux 需要另外加上 `--add-host=host.docker.internal:host-gateway`）。
- 用戶端結束時會關閉 stdin，容器隨之結束並自動刪除（`--rm`）。`docker stop` 送出的 SIGTERM 也會讓機器人正常離線。
- 映像檔約 900 MB，大部分是 `minecraft-data` 收錄的各版本遊戲資料。

### 更新程式後

AI 用戶端執行的是 `dist/` 裡的程式（或 Docker 映像檔）。`git pull` 後重新執行安裝腳本，再重新載入 MCP server（例如重新開啟 session），才會使用新版本。
