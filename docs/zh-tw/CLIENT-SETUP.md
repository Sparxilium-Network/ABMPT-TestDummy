# 設定 AI 用戶端

> 最後修改：2026-12-12 ｜ 基於 commit：`e04e40b`

[English](../CLIENT-SETUP.md) | 繁體中文

相關文件：[部署與維運](DEPLOY.md)、[MCP 工具一覽](MCP-TOOLS.md)、[開發說明](PROJECT-DEV.md)。

AI 透過 HTTP 連到中央服務 `http://<服務主機>:3400/mcp`，以 Bearer token 驗證。埠號預設 3400，部署時可以在 setup 更改，以 setup 最後顯示的 MCP 網址為準。服務的部署見 [DEPLOY.md](DEPLOY.md)。機器人由 AI 用 `bot-create` 指定伺服器位址、遊戲埠和名稱建立；服務可以同時管理多個機器人（預設上限 10 個），所有 AI 共用。

## 準備

1. 向服務管理者取得 token（服務主機上的 `deploy/secrets/token`）。
2. 在 AI 所在的機器設定環境變數 `ABMPT_TESTDUMMY_TOKEN`，值就是這個 token。
3. 依用戶端加入下方的設定。以下的 `<服務主機>` 是跑服務那台主機的位址。

用戶端的設定檔都用環境變數帶入 token，所以設定檔本身不含 token。不要把 token 直接寫進會加入版本控制的檔案。

## 工具逾時

`wait-for-message` 最多可以等待 120 秒，`run-command` 最多 70 秒。用戶端的 MCP 工具逾時建議設為 180 秒以上。

## Claude Code

專案的 `.mcp.json`：

```json
{
  "mcpServers": {
    "ABMPT-TestDummy": {
      "type": "http",
      "url": "http://<服務主機>:3400/mcp",
      "headers": { "Authorization": "Bearer ${ABMPT_TESTDUMMY_TOKEN}" }
    }
  }
}
```

`${ABMPT_TESTDUMMY_TOKEN}` 會在 Claude Code 啟動時從環境變數展開。沒有設定這個環境變數，或值與服務的 token 不同時，連線會失敗並顯示 401。

## Codex CLI

`~/.codex/config.toml`：

```toml
[mcp_servers.ABMPT-TestDummy]
url = "http://<服務主機>:3400/mcp"
bearer_token_env_var = "ABMPT_TESTDUMMY_TOKEN"
tool_timeout_sec = 180
```

## Gemini CLI

`~/.gemini/settings.json` 或專案的 `.gemini/settings.json`：

```json
{
  "mcpServers": {
    "ABMPT-TestDummy": {
      "httpUrl": "http://<服務主機>:3400/mcp",
      "headers": { "Authorization": "Bearer $ABMPT_TESTDUMMY_TOKEN" },
      "timeout": 180000
    }
  }
}
```
