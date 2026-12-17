# Development guide

> Last modified: 2026-12-17 | Base commit: `6ed55e6`

English | [繁體中文](zh-tw/PROJECT-DEV.md)

Related: [Setting up AI clients](CLIENT-SETUP.md), [MCP tool reference](MCP-TOOLS.md). When adding or changing a tool, update MCP-TOOLS.md too.

## Documentation

English is the primary language. `README.md` and the files in `docs/` are in English; each has a Traditional Chinese copy in `docs/zh-tw/` with the same file name (the Chinese README is `docs/zh-tw/README.md`). Every file links to its counterpart under the title. When a document changes, update both copies and the "Last modified / Base commit" line of each.

## Architecture

A single Node.js process (kept running by Docker Compose) manages several bots at once, shared by all AI clients:

```
AI client ──HTTP (Streamable HTTP, JSON-RPC)──► McpServer (@modelcontextprotocol/sdk)
                                          │  tools*.ts
                                          ▼
                                     BotRegistry (name → bot, idle removal)
                                          │  one set per bot
                                          ▼
                             BotManager ──TCP──► Minecraft server (offline mode)
                                  │  mineflayer events + raw packets
                                  ▼
                             MessageLog (ring buffer, id cursors, waitFor)
```

- `http-server.ts` serves Streamable HTTP at `/mcp`. It is **stateless**: every POST creates a new `McpServer` and transport, closed when the request ends. Bots live in the shared `BotRegistry` and belong to no MCP session, so an AI can still operate its bots after reconnecting. Authentication compares `Authorization: Bearer` with the environment variable `ABMPT_TESTDUMMY_TOKEN` (hashed, then `timingSafeEqual`); the token is never logged.
- AI clients use HTTP only; there is no stdio transport. The desktop GUI uses a separate, optional admin channel: MCP on an SSH subsystem with its own admin keys and a few admin tools (`admin-ssh.ts`, `admin-tools.ts`; see [ADMIN-SSH.md](ADMIN-SSH.md)). Logs go to stderr; read them with `docker compose logs`.
- Bots are shared by every client, so the `bot` parameter is always required on operating tools, to keep an AI from operating someone else's bot by mistake.
- Bots log in with `auth: 'offline'` unless they use a pool account (`src/accounts.ts`); passwords are never handled.
- Bots are identified by name (case-insensitive). Names must be unique within the process, because offline accounts with the same name on the same server kick each other.
- The MCP server reports its name and title as `ABMPT-TestDummy` (`main.ts`).

## Layout

| Path | Contents |
|---|---|
| `src/` | Source code (see the table below) |
| `src/test/` | Unit tests (`node:test`) |
| `scripts/smoke.mjs` | End-to-end MCP smoke test: connects over HTTP to a running service (token from `ABMPT_TESTDUMMY_TOKEN`) and calls the tools in the `CALLS` environment variable in order |
| `deploy/` | Deployment: `docker-compose.yml`, `docker-compose.ssh.yml` (admin SSH channel, added by setup), `setup.sh` (Linux/macOS), `setup.ps1` (Windows), `config/config.conf.example`. The `config/config.conf`, `secrets/token`, `.env` and `ssh/` that setup creates are kept out of git and out of the build context (`.dockerignore`). See [DEPLOY.md](DEPLOY.md) |
| `patches/` | Fixed copies of mineflayer plugins for the `patches` setting (see [Patches for upstream bugs](#patches-for-upstream-bugs)) |
| `assets/` | Project icon used by the README |
| `test-plugin/click-probe/` | Test plugin for checking `click-chat` (Paper callbacks and custom clicks) and `click-window` (logs every inventory click and drag as the server sees it); see its README. Not shipped with the service |
| `.gitattributes` | Forces LF line endings for `*.sh`, `deploy/docker-compose.yml` and `deploy/config/*.example` |
| `Dockerfile`, `.dockerignore` | Docker image: the build stage compiles and runs the unit tests; the runtime stage holds only production dependencies, `dist/` and `patches/` |
| `scripts/licenses.mjs` | Generates the third-party license list from `package-lock.json` and checks the license allow list |
| `licenses/THIRD_PARTY_LICENSES.md` | Generated third-party license list with full license texts (do not edit by hand) |
| `THIRD_PARTY_NOTICES.md` | Hand-written third-party notices: distribution form, packages that need a note, design references, trademarks |
| `dist/` | Build output (not in git) |

## Modules

| File | Responsibility |
|---|---|
| `src/main.ts` | Entry point: parses arguments, creates the `BotRegistry`, starts the HTTP service, handles shutdown (SIGTERM); MCP `instructions` (including the source location) |
| `src/admin-ssh.ts` | Admin SSH channel for the desktop GUI (ssh2): ML-KEM key exchange only, Ed25519 host key, public key login against `admin_keys` (re-read on every login), only the `testdummy-admin` subsystem, which runs a new `McpServer` over a stdio-style transport per channel. Not started without an admin key |
| `src/accounts.ts` | Account pool: `AccountStore` keeps the index `accounts.json` and prismarine-auth token caches (files 600, folders 700) per account UUID, runs device-code sign-ins into a staging folder that replaces the old tokens only on success, and gives bots auth options whose `onMsaCode` throws, so a bot never starts a sign-in (its error contains `NEEDS_LOGIN` and BotManager stops reconnecting) |
| `src/admin-tools.ts` | Tools of the admin channel: `bot-list`, `bot-log`, `bot-remove`, `account-list`, `account-add`, `account-remove`. The bot tools use `BotRegistry.peek`, which does not update `lastUsed` |
| `src/bot-registry.ts` | Creating, finding by name and removing bots; bot limit; idle removal |
| `src/http-server.ts` | HTTP service: `/mcp` (token check, stateless) and `/health` |
| `src/config.ts` | Argument parsing and validation (`parseArgs` from `node:util`). `--config` reads a `key=value` file (unknown settings are an error; a `config.version` newer than `CONFIG_VERSION` refuses to start); command-line arguments take precedence. The token comes from `--token-file`, or else from the environment variable `ABMPT_TESTDUMMY_TOKEN` (for local development). Arguments: `--listen` (default `127.0.0.1:3400`), `--max-bots`, `--idle-timeout` (minutes), `--max-messages`, `--reconnect-delay`, `--log-level`, `--patches`, `--admin-ssh-listen` and `--admin-ssh-dir` (also from the environment variables `TESTDUMMY_ADMIN_SSH_LISTEN` / `TESTDUMMY_ADMIN_SSH_DIR`; the admin channel is on only when a listen address is given). In deployment the image's default `CMD` passes `--config` and `--token-file` |
| `src/logger.ts` | Logger that writes only to stderr |
| `src/patches.ts` | Optional patches for upstream bugs: parses the `patches` setting and loads the fixed plugin copies for the installed mineflayer version (see [Patches for upstream bugs](#patches-for-upstream-bugs)) |
| `src/bot-manager.ts` | One bot's mineflayer connection lifecycle (connect, automatic reconnect, manual disconnect and reconnect); writes received messages and events to `MessageLog`; also keeps HUD state, the last sign editor opened, and merchant offers |
| `src/hud.ts` | Tracks the scoreboard, teams, boss bars and tab header/footer from raw packets, and builds the sidebar the way the client does. Does not depend on the bot; unit tests in `src/test/hud.test.ts` |
| `src/message-log.ts` | Bounded message log: id cursor queries, `waitFor` |
| `src/text.ts` | Turns JSON strings, chat components and NBT components into plain text or JSON and strips `§` codes; `toTagged` produces tagged text |
| `src/payload.ts` | Name of the property on click events that keeps the raw custom payload NBT (written by `text.ts`, read by `click.ts`) |
| `src/click.ts` | Finds buttons in a chat component (click, hover, `insertion`, including inherited ones) and describes them. Pure functions; unit tests in `src/test/click.test.ts` |
| `src/window-click.ts` | `click-window` click types: maps each to the vanilla container_click mode and button (pure, unit tests in `src/test/window-click.test.ts`), and sends the clicks mineflayer does not implement (off hand, double click, drag) with an impossible stateId so the server sends the full window back |
| `src/format.ts` | The `format: "tagged"` conversion: turns a chat component (including translations and `§` codes) into MiniMessage-like tags. Pure functions that do not depend on the bot; unit tests in `src/test/format.test.ts` |
| `src/tool-kit.ts` | Parameter schemas and helpers shared by tools: result formatting, message collection, item and window descriptions, Minecraft angle conversion, reach checks |
| `src/tools.ts` | `registerTools`: bot management, status, chat, chat buttons, inventory and GUI, connection; calls the registration functions of the files below |
| `src/tools-hud.ts` | `get-hud` |
| `src/tools-items.ts` | `hold-item`, `use-item`, `toss-item`, `look`, `set-settings` |
| `src/tools-world.ts` | Block tools: `block-info`, `find-blocks`, `interact-block`, `dig-block`, `place-block`, `place-entity`, `edit-sign` |
| `src/tools-entities.ts` | Entity tools: `list-entities`, `interact-entity`, `trade`, `fish` |

## Build and test

```sh
npm run build   # compile with tsc into dist/
npm test        # run the unit tests in dist/test/ (build first)
```

Running the service locally without Docker (build first):

```sh
ABMPT_TESTDUMMY_TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))") node dist/main.js
```

For the smoke test, see "Testing the central service" below.

Notes on the deployment scripts (`deploy/setup.sh`, `deploy/setup.ps1`), modeled on Sparxilium-Network/GitStatus:

- Both scripts follow the same flow: create or upgrade `config/config.conf` → generate the token → permissions → `docker compose up -d --build --force-recreate` → wait for `/health`. They only deploy; they never change `.mcp.json` or any client configuration.
- **Settings format upgrades**: when adding or renaming a setting, raise `CONFIG_VERSION` in `src/config.ts` and `CONFIG_VERSION` / `$ConfigVersion` in both scripts, and add a step to the upgrade loop that edits the existing `config.conf` directly.
- If `docker compose up` runs before the settings file exists, Docker creates an empty directory at the mount point; the scripts remove it automatically only when it is empty (or holds only the sample copy).
- The token comes from the operating system's random source (`/dev/urandom`, `RandomNumberGenerator`), is written without a trailing newline, and is shown only when generated. `setup.sh` writes it under `umask 077`, then sets owner uid 10001 and mode 400 (needs root); Windows has no matching owner setting.
- When the container state is `restarting` / `exited`, stop immediately and show the log instead of waiting for the timeout.
- `setup.ps1` must work in Windows PowerShell 5.1: save the file as UTF-8 **with BOM**; no ternary operator or `&&`; arguments passed to native programs must not contain double quotes (5.1 drops them); with `ErrorActionPreference=Stop`, a native program's stderr becomes an exception, so relax it temporarily when calling docker (`Invoke-Quiet`); a `ValidateSet` on a parameter stays bound to the variable, so never assign the parameter a value outside the set.
- Messages and comments in `setup.sh` are English only (ASCII only). `setup.ps1` messages are in Traditional Chinese.
- `setup.sh` uses gum for its screens; the functions (`ask_yes`, `ask_text`, `choose`, gum installation and SHA-256 check) follow ABMPT's `deploy/setup.sh`. Update the gum version in both projects together. For prompt functions called inside `$(...)`, write all prompt text to stderr and leave only the answer on stdout.
- The bind address and port are stored in `deploy/.env` (`TESTDUMMY_BIND_IP`, `TESTDUMMY_PORT`) and only affect `ports` in `docker-compose.yml`; the container always listens on 3400, and so does the health check. Before `docker compose up`, check that no other container or program holds the port, so the old container is not removed while the new one cannot start.
- In PowerShell strings, write a variable followed directly by Chinese text as `${variable}`: Chinese characters can be part of a variable name.
- Files written for the container to read (`config.conf`, `token`) use UTF-8 without BOM and LF.

Testing the central service (after deploying in `deploy/`, run from the project root; to test idle removal, set `idle-timeout` in `config.conf` to 1 and run `setup upgrade`):

```sh
export ABMPT_TESTDUMMY_TOKEN=$(sudo cat deploy/secrets/token)
CALLS='[["bot-create",{"host":"<host>","port":<game port>,"username":"TestDummy_9"}],["run-command",{"bot":"TestDummy_9","command":"/help"}]]' node scripts/smoke.mjs
```

Testing `setup.sh` on Windows: use a `docker:cli` container with the Docker socket mounted, and mount the project at a path the Docker Desktop daemon can see (`/run/desktop/mnt/host/c/...`) so the relative mounts in compose map to files on the host.

Notes on the Docker image:

- The runtime stage installs with `npm ci --omit=dev --ignore-scripts` and does not include `dist/test/`.
- The image ships with `node_modules`, so `LICENSE`, `THIRD_PARTY_NOTICES.md` and `licenses/` must be copied in (see "License" below).
- It runs as the dedicated uid 10001; do not switch back to root. `deploy/setup.sh` sets the owner of `secrets/` to this uid. The default `CMD` is the deployment arguments (`--listen 0.0.0.0:3400 --config /config/config.conf --token-file /run/secrets/token`), and the image has a `HEALTHCHECK`. `main.ts` handles SIGTERM, so `docker stop` does not wait for the timeout.

## License

- The project is licensed `AGPL-3.0-or-later`, which is also the `license` field in `package.json`.
- Every source file starts with `// SPDX-License-Identifier: AGPL-3.0-or-later`; in a file with a shebang, it goes on the line after the shebang.
- After adding, removing or upgrading dependencies (whenever `package-lock.json` changes), run:

  ```sh
  npm run licenses         # regenerate licenses/THIRD_PARTY_LICENSES.md
  npm run licenses:check   # check the allow list and that the file is current
  ```

- Allowed licenses are defined in `ALLOWED` in `scripts/licenses.mjs`, all compatible with AGPL v3. A package with a license not on the list needs a manual review first: if compatible, add it to `EXCEPTIONS` with an explanation and update `THIRD_PARTY_NOTICES.md`; if not, it cannot be used.
- The Docker image differs from the source: it contains the Node.js runtime, Alpine packages and `node_modules`, so distributing the image redistributes those third-party components. Keep `LICENSE`, `THIRD_PARTY_NOTICES.md` and `licenses/` in the image, and state the license and source location with OCI labels. Before publishing the image, check the license obligations of Node.js and the base image.
- **AGPL §13**: the service lets others use the program over a network, so it must offer a way to get the source. The source URL is currently included in the MCP `instructions` (`SOURCE_URL` in `main.ts`), and the image has an OCI label. If you modify the program and offer it as a service, the URL must point to the modified source.
- When borrowing design ideas from other projects, do not copy their code. If third-party code really must be included, keep its copyright and license notices and record it in `THIRD_PARTY_NOTICES.md`.

## Message sources

The message log uses mineflayer's `message` event rather than `chat`. `chat` only covers public player chat, while `message` covers every chat packet the server sends:

| `message` position | Log type |
|---|---|
| `chat` | `chat` |
| `system` | `system` |
| `game_info` | `actionbar` |

Since 1.17 the protocol has separate packets for the action bar and titles. mineflayer does not handle `action_bar`, and its `title` event breaks NBT components, so these raw packets are listened to directly:

| Packet | Log type |
|---|---|
| `action_bar` | `actionbar` |
| `set_title_text` | `title` |
| `set_title_subtitle` | `subtitle` |

mineflayer's `title` event is used only for servers older than 1.17.

The `json` field: prismarine-chat's `_sanitizeJson` drops fields it does not know (such as `click_event` and `hover_event` from 1.21.5 on), so the `json` of system messages is taken from the raw `system_chat` packet, with NBT converted to JSON first. That listener is registered with `prependListener` so it runs before mineflayer emits the `message` event.

Connection failures are written only to stderr, not to the message log, so a reconnect loop against a server that is down does not flush out the real messages.

## Automatic reconnect

After a disconnect, the delay starts at `--reconnect-delay` and grows exponentially up to 60 seconds, plus random jitter; it resets after a successful spawn. A fixed interval is not used because Paper requires at least 4 seconds between two connections from the same IP by default, and every refused connection restarts that timer, so several bots connecting from one machine at a fixed interval might never get in.

`bot.quit` exists only after mineflayer's internal plugins have loaded, so disconnects always go through `endBot()`, which falls back to `bot._client.end` before then.

## Patches for upstream bugs

`src/patches.ts` lists optional fixes for mineflayer bugs that are fixed upstream but not released yet; `patches` in config.conf (or `--patches`) picks which ones to apply. Each patch is a fixed copy of one mineflayer internal plugin, kept in `patches/<name>/`, and is passed to `createBot` through its `plugins` option, which replaces the internal plugin of the same name. node_modules is never modified.

- A patch records the mineflayer version it was copied from and only applies to that version; with any other version it is skipped with a warning, because the copy would undo the release's other changes.
- `src/test/patches.test.ts` compares each copy with the installed original and fails if anything outside the intended change differs, so a dependency update shows whether the patch still fits.
- To add one: copy the plugin into `patches/<name>/`, change its relative `require` paths to `mineflayer/lib/...`, apply the upstream change, add it to `PATCHES` in `src/patches.ts`, to `PATCH_NAMES`/`PATCH_INFO` in `deploy/setup.sh`, to `$PatchList` in `deploy/setup.ps1`, to the sample config and to DEPLOY.md, and extend the test.
- Remove a patch once a mineflayer release contains the fix.

| Patch | File | Upstream |
|---|---|---|
| `tick-end` | `patches/mineflayer-tick-end/physics.cjs` (mineflayer 4.39.0 `lib/plugins/physics.js`) | [mineflayer#4137](https://github.com/PrismarineJS/mineflayer/pull/4137); bug report [mineflayer#4189](https://github.com/PrismarineJS/mineflayer/issues/4189) |

## Adding a tool

Put it in the matching `src/tools*.ts` and call `server.registerTool` in that file's registration function (a new file must be called from `registerTools` in `tools.ts`). Shared schemas and helpers go in `src/tool-kit.ts`:

- A tool that operates a bot takes a `bot: botSchema` parameter and gets `{ manager, log }` from `registry.get(botName)`. `get` updates the last-use time that idle removal relies on. Tools that only list information and do not count as use (such as `bot-list`) must not call `get`.
- If the bot must be online, `await manager.waitOnline()` first.
- Return errors with `fail()` so the client gets `isError: true`.
- For actions that trigger a server reply, record `log.lastId` first as a cursor and return the messages received after it.
- Bots do not walk; for actions that need movement, have the user `tp` first. Before acting on a block or entity, check a real player's reach with `checkReach`.
- mineflayer ignores `set_cursor_item` (1.21.2+), so `bot-manager.ts` applies it to the cursor item itself; otherwise a pickup that a plugin GUI cancelled would stay on the bot's cursor.
- Judge results by what the server sends back. Some mineflayer actions change local state first (for example, after digging, the local block is set to air), and the server does not always send an update when it refuses, so `dig-block` watches the `block_change` packet instead.
- When done, update [MCP-TOOLS.md](MCP-TOOLS.md) as well.
