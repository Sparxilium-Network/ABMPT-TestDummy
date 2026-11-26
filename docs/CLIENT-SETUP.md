# 設定 AI 用戶端

> 最後修改：2026-11-27 ｜ 基於 commit：`59f11ac`

相關文件：[MCP 工具一覽](MCP-TOOLS.md)、[開發說明](PROJECT-DEV.md)。

ABMBT-TestDummy 是 stdio 型的 MCP server，由 AI 用戶端在本機啟動，不會開啟任何連接埠。每個程序對應一個機器人；需要多個機器人時，用不同的名稱各註冊一個 MCP server。

以下以 `C:/code/ABMBT-TestDummy` 為安裝路徑、`<主機>`／`<遊戲埠>` 為測試伺服器的位址與埠。

## 測試伺服器需求

- `server.properties` 設定 `online-mode=false`，機器人才能以離線模式登入。
- 伺服器版本比 mineflayer 支援的版本新時，需要安裝 ViaVersion 與 ViaBackwards。
- Paper 預設同一個 IP 每 4 秒只接受一次連線（`bukkit.yml` 的 `settings.connection-throttle`）。多個機器人同時連線時，有些會先被拒絕，之後會自動退避重試。想讓它們立刻全部連上，可以在測試伺服器把這個值設為 `-1`。

## 啟動參數

| 參數 | 預設值 | 說明 |
|---|---|---|
| `--host` | `localhost` | 伺服器位址 |
| `--port` | `25565` | 遊戲埠 |
| `--username` | `TestDummy` | 機器人名稱，3–16 個英數字或底線 |
| `--version` | 自動偵測 | 指定 Minecraft 版本，例如 `26.1` |
| `--max-messages` | `500` | 訊息紀錄保留的筆數 |
| `--reconnect-delay` | `3000` | 斷線後第一次重連的等待時間（毫秒），之後以指數退避增加，最長 60 秒 |
| `--log-level` | `info` | `debug`／`info`／`warn`／`error`，輸出到 stderr |

## 工具逾時

`wait-for-message` 最多可以等待 120 秒，`run-command` 最多 70 秒。用戶端的 MCP 工具逾時建議設為 180 秒以上。

## Claude Code

```sh
claude mcp add testdummy-1 -- node C:/code/ABMBT-TestDummy/dist/main.js --host <主機> --port <遊戲埠> --username TestDummy_1
```

也可以寫進專案的 `.mcp.json`：

```json
{
  "mcpServers": {
    "testdummy-1": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js", "--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_1"]
    },
    "testdummy-2": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js", "--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_2"]
    }
  }
}
```

`.mcp.json` 裡如果還有其他含 token 的 MCP server（例如 ABMPT），不要把它加入版本控制；token 請改用 `${ABMPT_TOKEN}` 這類環境變數展開。

## Codex CLI

`~/.codex/config.toml`：

```toml
[mcp_servers.testdummy-1]
command = "node"
args = ["C:/code/ABMBT-TestDummy/dist/main.js", "--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_1"]
tool_timeout_sec = 180
```

## Gemini CLI

`~/.gemini/settings.json` 或專案的 `.gemini/settings.json`：

```json
{
  "mcpServers": {
    "testdummy-1": {
      "command": "node",
      "args": ["C:/code/ABMBT-TestDummy/dist/main.js", "--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_1"],
      "timeout": 180000
    }
  }
}
```

## 使用 Docker

不想在本機安裝 Node.js 時，可以改用 Docker 映像檔。AI 用戶端一樣是透過 stdio 和它溝通，只是把 `node dist/main.js` 換成 `docker run -i --rm`，容器同樣不開任何連接埠。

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
    "testdummy-1": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "--name", "testdummy-1", "abmbt-testdummy", "--host", "<主機>", "--port", "<遊戲埠>", "--username", "TestDummy_1"]
    }
  }
}
```

Codex CLI、Gemini CLI 也一樣：`command` 改成 `docker`，`args` 前面加上 `run -i --rm abmbt-testdummy`，後面接原本的啟動參數。

注意事項：

- 一定要加 `-i`（保持 stdin 開啟），但不要加 `-t`；TTY 會破壞 JSON-RPC 的輸出。
- `--host` 是從容器裡看到的位址。測試伺服器跑在同一台電腦上時，不能用 `localhost`，要改用 `host.docker.internal`（Docker Desktop 內建；Linux 需要另外加上 `--add-host=host.docker.internal:host-gateway`）。
- `--name` 可以省略。加上時，同名的容器不能同時存在；上一次的容器沒有正常結束時，要先 `docker rm -f testdummy-1`。
- 用戶端結束時會關閉 stdin，容器隨之結束並自動刪除（`--rm`）。`docker stop` 送出的 SIGTERM 也會讓機器人正常離線。
- 映像檔約 900 MB，大部分是 `minecraft-data` 收錄的各版本遊戲資料。

更新程式：`git pull` 後重新執行 `docker build`，再重新載入 MCP server。

## 更新程式後

AI 用戶端執行的是 `dist/` 裡的程式。改完原始碼或 `git pull` 後，先執行 `npm run build`，再重新載入 MCP server（例如重新開啟 session），才會使用新版本。
