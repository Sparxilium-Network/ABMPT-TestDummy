# Setting up AI clients

> Last modified: 2026-12-12 | Base commit: `e04e40b`

English | [繁體中文](zh-tw/CLIENT-SETUP.md)

Related: [Deployment and operations](DEPLOY.md), [MCP tool reference](MCP-TOOLS.md), [Development guide](PROJECT-DEV.md).

AI clients connect over HTTP to the central service at `http://<service host>:3400/mcp` and authenticate with a Bearer token. The port defaults to 3400 and can be changed during setup; use the MCP URL that setup prints at the end. Deploying the service is covered in [DEPLOY.md](DEPLOY.md). Bots are created by the AI with `bot-create`, giving the server address, game port and name; the service can manage several bots at once (10 by default), shared by all AI clients.

## Preparation

1. Get the token from the service administrator (`deploy/secrets/token` on the service host).
2. On the machine running the AI, set the environment variable `ABMPT_TESTDUMMY_TOKEN` to that token.
3. Add the entry for your client below. `<service host>` is the address of the host running the service.

Every client entry reads the token from the environment variable, so the configuration files contain no token. Do not write the token into a file that goes into version control.

## Tool timeout

`wait-for-message` can wait up to 120 seconds and `run-command` up to 70 seconds. Set the client's MCP tool timeout to 180 seconds or more.

## Claude Code

The project's `.mcp.json`:

```json
{
  "mcpServers": {
    "ABMPT-TestDummy": {
      "type": "http",
      "url": "http://<service host>:3400/mcp",
      "headers": { "Authorization": "Bearer ${ABMPT_TESTDUMMY_TOKEN}" }
    }
  }
}
```

Claude Code expands `${ABMPT_TESTDUMMY_TOKEN}` from the environment when it starts. If the variable is not set, or its value differs from the service's token, the connection fails with 401.

## Codex CLI

`~/.codex/config.toml`:

```toml
[mcp_servers.ABMPT-TestDummy]
url = "http://<service host>:3400/mcp"
bearer_token_env_var = "ABMPT_TESTDUMMY_TOKEN"
tool_timeout_sec = 180
```

## Gemini CLI

`~/.gemini/settings.json` or the project's `.gemini/settings.json`:

```json
{
  "mcpServers": {
    "ABMPT-TestDummy": {
      "httpUrl": "http://<service host>:3400/mcp",
      "headers": { "Authorization": "Bearer $ABMPT_TESTDUMMY_TOKEN" },
      "timeout": 180000
    }
  }
}
```
