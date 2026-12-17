# Admin channel (SSH) for the desktop GUI

> Last modified: 2026-12-17 | Base commit: `3c5feec`

English | [繁體中文](zh-tw/ADMIN-SSH.md)

Related: [Deployment and operations](DEPLOY.md), [MCP tool reference](MCP-TOOLS.md), [Development guide](PROJECT-DEV.md).

The desktop GUI (ABMPT-GUI) manages TestDummy through a separate admin channel instead of the AI token. The channel is MCP over SSH, the same design as ABMPT's admin SSH channel, so the GUI uses one MCP client for both. It is **off by default** and is turned on by setup.

## Who may connect

Only holders of an **admin key**: a public key listed in `deploy/ssh/admin_keys`. Setup lists the keys in the `authorized_keys` files of the host's users (Windows: the current user's `.ssh\*.pub`), and keys can also be pasted. Whoever holds an admin key can watch and remove the bots of every client. The admin keys can only be changed by running setup again; the service re-reads the file on every login, so a removed key stops working at once.

The AI token does not work on this channel, and an admin key does not work on the HTTP port.

## Transport

| Item | Value |
|---|---|
| Host port | `TESTDUMMY_SSH_PORT` in `deploy/.env` (default `3401`), on the same bind address as the MCP port |
| Key exchange | `mlkem768x25519-sha256` only (ML-KEM-768 + X25519 hybrid, post-quantum), plus strict key exchange (`kex-strict-s-v00@openssh.com`) |
| Host key | Ed25519 (`deploy/ssh/host_ed25519`, created by setup). Setup prints its SHA256 fingerprint; check it on the GUI's first connection |
| Ciphers | `chacha20-poly1305@openssh.com`, `aes256-gcm@openssh.com` |
| Client keys | `ssh-ed25519`, `ecdsa-sha2-nistp384`, `ecdsa-sha2-nistp521`. RSA, DSA, P-256 and security keys (`sk-*`) are refused. Options before a key in `admin_keys` (`from=`, `command=`, ...) are not applied |
| Authentication | Public key only. The SSH user name is not checked |
| Session | Only the subsystem **`testdummy-admin`**. Shell, exec, pty, environment variables, X11, agent and port forwarding, and every other subsystem are refused |
| Limits | 8 connections, 4 channels per connection, 3 authentication attempts (1 second delay after a rejected key), 30 seconds to log in, closed after 15 minutes without traffic |

The service is built on [ssh2](https://github.com/mscdex/ssh2). ML-KEM support is not in an npm release yet, so ssh2 is pinned to a commit on its `master` branch until a release contains it (see `.cowork/decisions/admin-ssh.md`).

## Protocol

On the `testdummy-admin` channel the GUI talks MCP with newline-delimited JSON-RPC 2.0, the same framing as the MCP stdio transport: each message is one line of UTF-8 JSON ending with `\n`. Each channel is its own MCP session: start with `initialize`, then `notifications/initialized`. The server reports the name `ABMPT-TestDummy` and the title `ABMPT-TestDummy (admin)`.

Try it with OpenSSH 9.9 or newer (it needs `mlkem768x25519-sha256`):

```sh
ssh -p 3401 -i ~/.ssh/id_ed25519 -s admin@<host> testdummy-admin
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cli","version":"0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"bot-list","arguments":{}}}
```

## Tools

The admin channel does not count as using a bot: none of these tools changes a bot's `lastUsed`, so watching a bot does not keep it from being removed when idle.

| Tool | Parameters | Result |
|---|---|---|
| `bot-list` | none | Same as the AI tool `bot-list`: `{ maxBots, idleTimeoutMinutes, bots: [...] }`, each bot with `bot`, `server`, `state`, `lastMessageId`, `lastError`, `lastDisconnectReason`, `createdAt`, `lastUsed`, `removedIfIdleUntil` |
| `bot-log` | `bot` (name, case-insensitive); `sinceId` (default 0); `limit` (1–500, default 100); `types` (array of message types, see the [message log](MCP-TOOLS.md#message-log)); `format` (`plain` or `tagged`) | The bot's message log after `sinceId`, like `read-chat`, starting with `lastId=<n>`. Pass the last id as `sinceId` next time to read only new messages |
| `bot-remove` | `bot` | Disconnects the bot and deletes it; AI clients that use it get "No bot named ..." |
| `account-list` | none | `{ accounts: [...] }`, each with `alias`, `status` (`ok`, `pending`, `failed`, `needs-login`), `name`, `uuid`, `error`, `addedAt`, `lastLoginAt`, `usedBy` (bot names) and, while a sign-in is pending, `login` (same fields as the result of `account-add`) |
| `account-add` | `alias` (1–32 chars of `a-z 0-9 _ -`, starting with a letter or digit) | Starts a Microsoft device-code sign-in for a new account: `{ alias, userCode, verificationUri, link, expiresAt }`. Show the code and the link; whoever signs in there with the account adds it. Poll `account-list` until the status is `ok` or `failed` |
| `account-login` | `alias` | Signs an existing account in again (for `needs-login` or `failed`); same result as `account-add`. The old tokens stay until the new sign-in succeeds |
| `account-remove` | `alias` | Deletes the account and its tokens, or cancels its pending sign-in. Bots using it are removed |

Errors are returned as tool results with `isError: true` and a message, the same as the AI tools.

## Account pool

Microsoft accounts that bots can join servers with (online mode). Only this channel can add, sign in and remove accounts; AI clients can only list them (`account-list`) and pick one with `bot-create` `account`, and never see tokens or sign-in codes.

- **Sign-in:** `account-add` asks Microsoft for a device code (the same flow and client ID as minecraft-protocol, via [prismarine-auth](https://github.com/PrismarineJS/prismarine-auth)). The user opens `link` and signs in; the service never sees the password. The code expires after about 15 minutes. At most 3 sign-ins can wait at once. The account must own Minecraft: Java Edition, and the same Minecraft account cannot be added under two aliases.
- **Tokens:** prismarine-auth's token caches, stored as plain JSON in the Docker volume `accounts` (`/data/accounts/tokens/<alias>/`), readable only by the service user (folder 700, files 600). `/data/accounts/accounts.json` lists alias, name, UUID and times, no tokens. `docker compose down -v` deletes the volume.
- **Bots:** a bot joins with the saved tokens, which refresh themselves. If they stop working (about 90 days unused, or access revoked in the Microsoft account), the bot stops retrying instead of asking for a new code, and the account shows `needs-login` until `account-login`.
- **One bot per account:** bots are identified by name and an account always has the same name, so a second bot with the same account is refused. Servers kick the earlier session when the same account joins twice anyway.
- Which servers an account may join is not limited.

## Turning it on or off

Run setup again and choose "Configure" (Linux/macOS: `sudo ./setup.sh`, Windows: `.\setup.ps1`); step 4 asks about the desktop GUI. When it is on, setup adds `docker-compose.ssh.yml` to `COMPOSE_FILE` in `.env`, which publishes the port, mounts `deploy/ssh/` read-only at `/ssh` and sets `TESTDUMMY_ADMIN_SSH_LISTEN`. Answering no, or selecting no key, removes it again and the port is not published.

Outside Docker, the same channel is turned on with `--admin-ssh-listen <host:port>` and `--admin-ssh-dir <dir>` (or the environment variables `TESTDUMMY_ADMIN_SSH_LISTEN` and `TESTDUMMY_ADMIN_SSH_DIR`). Without an admin key in the directory the service logs a warning and does not listen.
