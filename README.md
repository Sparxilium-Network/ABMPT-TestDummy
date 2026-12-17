<div align="center">

<img src="assets/ABMPT-TestDummy.png" alt="ABMPT-TestDummy" width="128" height="128">

# ABMPT-TestDummy

English | [繁體中文](docs/zh-tw/README.md)

</div>

> Last modified: 2026-12-17 | Base commit: `3c5feec`

> [!WARNING]
> **Do not use in production.** Like XAMPP, this project is a convenience tool for development and is not secure enough to serve anyone else. For example: the service speaks plain HTTP, all AI clients share one token with no permission levels, all AI clients share the same bots, and bots may connect to any host. Bots log in in offline mode (`online-mode=false`) with no account verification, unless an admin adds Microsoft accounts to the account pool: then any AI client can join any server with those accounts, whose tokens are stored unencrypted on the host. An AI can run any command the bot has permission for. Use it only on a trusted development LAN, do not expose its port to the internet, and only let bots join development test servers, never a live game server.

Lets AI test plugins as a real player. AI clients (Claude Code, Codex CLI, Gemini CLI and others) use MCP to create Minecraft bots, choose which test server they join, run commands, and read everything the server sends the player: system messages, command feedback, plugin messages, action bar and titles. They can also inspect the inventory, operate plugin GUIs, click chat buttons, read the scoreboard, boss bars and tab list, right-click or attack blocks, NPCs and villagers, dig, place, write signs, trade, fish, and test joining and leaving the server.

> [!NOTE]
> **This tool is not meant for individual users.** It is built for teams running plugin tests at scale: it is deployed with Docker as a central service on the LAN, so several AI clients can create and share several test bots at once, and idle bots are removed automatically. Deploying and running it needs basic Docker and networking knowledge.
>
> If you just want your own AI to control one bot in Minecraft, try [yuniko-software/minecraft-mcp-server](https://github.com/yuniko-software/minecraft-mcp-server): it runs locally with `npx`, needs no service, and can walk, find paths and craft (bots in this tool do not move; use `tp` instead).

Works best together with [ABMPT](https://github.com/Sparxilium-Network/ABMPT-MCP): ABMPT deploys plugins and manages servers, and ABMPT-TestDummy checks the results from the player's side. Both are deployed with Docker as central LAN services shared by several AI clients.

Built on [mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39; supported Minecraft versions follow mineflayer. Newer servers can be joined through ViaVersion/ViaBackwards.

## Installation

Requires Docker (with Compose v2). On the host that will run the service:

```sh
git clone <repo> ABMPT-TestDummy
cd ABMPT-TestDummy/deploy
sudo ./setup.sh               # Windows: .\setup.ps1
```

The script creates `deploy/config/config.conf` (settings) and `deploy/secrets/token` (the token AI clients connect with, shown only once), asks for the bind address and port (default all interfaces, 3400), builds and starts the service with Docker Compose, and finally shows the port, the MCP URL and a sample client entry. It does not change any AI client's configuration. AI clients connect to `http://<service host>:<port>/mcp` and authenticate with `Authorization: Bearer <token>`.

Upgrading: after `git pull`, run `sudo ./setup.sh upgrade` in `deploy/` (Windows: `.\setup.ps1 upgrade`). Settings, port and token are kept.

More detail:

- [Deployment and operations](docs/DEPLOY.md): layout, settings, upgrades, operations
- [Setting up AI clients](docs/CLIENT-SETUP.md): Claude Code, Codex CLI, Gemini CLI
- [MCP tool reference](docs/MCP-TOOLS.md)
- [Admin channel for the desktop GUI](docs/ADMIN-SSH.md): optional, MCP over SSH with ML-KEM key exchange

## Usage

Once connected, the AI calls `bot-create` with the server address, game port and bot name, and the bot joins the server. It then drives the bot with tools such as `run-command` and `read-chat`, and removes it with `bot-remove` when done. Bots do not walk; to change position, use `run-command` to run `tp`. The service can hold several bots at once (10 by default), shared by all AI clients; the `bot` parameter picks which one to operate.

A bot that no tool has used for 30 minutes (configurable in `deploy/config/config.conf`) leaves the server and is deleted.

## License

Licensed under the GNU AGPL v3.0 or later (`AGPL-3.0-or-later`); see [`LICENSE`](LICENSE). Third-party licenses are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`licenses/`](licenses/THIRD_PARTY_LICENSES.md).

Minecraft is a trademark of Mojang Studios / Microsoft. This project is not an official Minecraft product and is not affiliated with Mojang or Microsoft.
