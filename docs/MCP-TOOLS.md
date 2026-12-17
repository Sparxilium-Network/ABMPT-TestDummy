# MCP tool reference

> Last modified: 2026-12-17 | Base commit: `6ed55e6`

English | [繁體中文](zh-tw/MCP-TOOLS.md)

32 tools: 3 manage bots, and the other 29 operate one bot. When an AI connects it receives each tool's description and parameter schema, plus overall usage instructions; this document is a summary for people. Client setup is in [CLIENT-SETUP.md](CLIENT-SETUP.md).

Related: [Development guide](PROJECT-DEV.md).

## Typical flow

For example, checking a command's behavior from the player's side after deploying a new plugin build:

1. Deploy the plugin and start the server with ABMPT.
2. Call `bot-create` with the server address, game port and a name to create a bot and wait for it to join.
3. Run the command with `run-command`, using `expect` to wait for the expected reply.
4. To check what other players see, create a second bot with `bot-create` and read its messages with `read-chat` and `sinceId`.
5. If the plugin has a GUI, inspect it with `get-window` and click with `click-window`. If the menu is opened by an item, block or NPC, use `use-item`, `interact-block` or `interact-entity`.
6. To act somewhere else, first run `tp` with `run-command` (bots do not walk; see "Movement" below).
7. To test how the plugin handles players joining and leaving, use `reconnect`.
8. When done, remove the bot with `bot-remove`. Forgotten bots are also removed after they have been idle for a while.

## Common rules

- **Choosing a bot**: every operating tool has a required `bot` parameter, the bot's name (case-insensitive). If the name does not exist, the error lists the existing bots.
- **Automatic reconnect**: a disconnected bot reconnects with exponential backoff (at most 60 seconds apart). This stops only after `disconnect` or `bot-remove`.
- **Idle removal**: a bot that no tool has named for the idle time (30 minutes by default, `idle-timeout` in `deploy/config/config.conf`) is removed together with its message log. `bot-list` does not count as use and does not extend the time; `removedIfIdleUntil` in `bot-list` / `bot-status` is the expected removal time (checked every minute, so it may happen up to 1 minute later).
- **Shared**: all AI clients share the same bots and can see and operate each other's. Use recognizable names, for example with a task tag. The service only blocks duplicate names among its own bots; if a program outside the service joins the same server with the same name, the two keep kicking each other off ("logged in from another location").
- **Waiting to be online**: tools that need the bot online wait up to 15 seconds for it to come online, then return an error with the last failure reason.
- **Errors**: failures return `isError: true` and the text starts with `Error:`.
- **Regular expressions**: `match` / `expect` are JavaScript regular expressions, matched against plain text with color codes removed. Matching is case-sensitive unless `ignoreCase` is set.
- **Offline mode unless an account is given**: bots never take a password; with `bot-create` `account` they join with a Microsoft account from the account pool.
- **Movement**: bots do not walk or find paths. To change position, run `tp <bot> <x> <y> <z>` with `run-command` (the bot needs permission to tp, for example `op` it from the console first). After a teleport, chunks and entities take a moment to load; if a block or entity is not found right after teleporting, wait a little and retry. Protection plugins may block the teleport (for example the `tp` flag of a Residence area); the plugin's message then appears in the message log.
- **Reach**: right-clicking, digging, placing and attacking follow a real player's reach: 4.5 blocks for blocks (5 in creative) and 3 for entities (5 in creative), measured from the eyes to the target's hitbox. If the target is too far, the tool returns an error with the actual distance and sends nothing.
- **Colors and formatting**: most tools that return messages or text take an optional `format` parameter; see the next section.

## Message log

Messages a bot receives are kept in a bounded log (500 by default), each with an increasing `id`.

| Type | Contents |
|---|---|
| `chat` | Player chat and private messages (private messages use this type since 1.19) |
| `system` | Command feedback, plugin messages, broadcasts, join/leave messages |
| `actionbar` | Action bar text |
| `title` / `subtitle` | Title and subtitle |
| `event` | The bot's own events: spawn, respawn, death, kick, disconnect after being online |

**Cursor**: `send-chat` and `run-command` return the `cursor` from before sending. Pass it as `sinceId` to `read-chat` or `wait-for-message` to see only messages received after it. `lastMessageId` from `bot-status` also works as a cursor.

`includeJson` on `read-chat` also returns the raw chat component the server sent, keeping fields such as `click_event` and `hover_event`.

**Buttons**: when part of a message can be clicked, hovered or shift-clicked to insert text, `read-chat`, `run-command`, `wait-for-message` and `click-window` list each one under that message, for example:

```
#12 ... [system] Trade from Bob: [Accept] [Deny]
    button [1] "[Accept]" run_command /trade accept 3 (hover: Click to accept)
    button [2] "[Deny]" run_command /trade deny 3
```

Click them with `click-chat`, giving the message id and the button; see "Chat buttons" below.

## Colors and formatting (`format`)

`format` defaults to `plain`, which returns plain text only. With `tagged`, colors and decorations become MiniMessage-like tags that can be compared directly with the strings in a plugin's configuration:

```
plain:   [Shop] Bought! Balance 100
tagged:  <gold>[Shop] </gold><green>Bought! </green>Balance <yellow><bold>100</bold></yellow>
```

- Supports the 16 named colors, hex colors (`<#rrggbb>`), `bold`, `italic`, `underlined`, `strikethrough`, `obfuscated`, and legacy `§` codes (including Spigot's `§x` hex form). Translatable messages (such as advancements and vanilla command feedback) are filled in from the bot's language file.
- In the data the server sends, a gradient is just a separate hex color per character, so it shows as a run of `<#xxxxxx>` tags and is not turned back into `<gradient>`.
- A literal `<` in the text is written as `\<`. If a plugin forgot to parse MiniMessage, you see something like `\<green>`.
- Item names and lore get the game client's default style: custom names are italic and lore is dark purple italic, unless the plugin overrides it. So `<dark_purple><italic>` means that is exactly what the player sees, which usually means the plugin did not set a lore color.
- Only appearance is shown; click and hover events and fonts are not. To see those, use `includeJson` on `read-chat`.
- `match` / `expect` always match plain text, whatever `format` is.

## Bot management

| Tool | Parameters | Description |
|---|---|---|
| `bot-create` | `host`, `username`, `port` (default 25565), `version` (default auto-detect), `account`, `timeoutMs` (default 20000) | Creates a bot and connects, returning after it spawns and nearby chunks load (waiting at most 5 more seconds). Without `account` it logs in in offline mode as `username`. With `account` (an in-game name or UUID from `account-list`) it logs in with that Microsoft account, so it can join online-mode servers; the bot is named after the account and `username` can be left out. Returns an error for a duplicate name, when the limit (10 by default) is reached, or when the bot does not come online in time; a bot that never came online is removed right away rather than left retrying in the background. |
| `bot-list` | — | Lists all bots: server, state, creation and last use time, expected removal time, plus the bot limit and idle time settings. |
| `bot-remove` | `bot` | Makes the bot leave and deletes it and its message log. |
| `account-list` | — | Lists the pool accounts bots can join with: `name` and `uuid` of the Java profile, `status` (`ok` is usable; `needs-login` is not until an admin signs it in again), `error`, and `usedBy` (bots using the account). Never shows tokens or sign-in codes. Accounts are added and signed in by an admin in the desktop GUI ([ADMIN-SSH.md](ADMIN-SSH.md#account-pool)). |

## Status

Except `bot-create`, `bot-list`, `bot-remove` and `account-list`, every tool below has the required `bot` parameter, which the tables no longer list.

| Tool | Parameters | Description |
|---|---|---|
| `bot-status` | — | Server, connection state, last error and disconnect reason (`kicked: reason` when kicked), `lastMessageId`, creation and last use time. When online it also returns the version, position and facing (`yaw` / `pitch` in Minecraft angles, as in F3), dimension, game mode, health, food and saturation, oxygen, experience (level, points, progress), world time (`timeOfDay`, day count, whether it is day, moon phase, daylight cycle), weather, spawn point, selected hotbar slot, open window, and online players. |
| `get-hud` | `players` (default true), `format` | On-screen information other than chat: sidebar scoreboard, boss bars, tab list header/footer and players, and below-name scores. See "On-screen information" below. |

When kicked, the reason is also logged as an `event` (`kicked: ...`; a kick during login is marked `during login`).

### On-screen information (`get-hud`)

- **Sidebar**: each line is built the way the game client does it: the line's own display name if it has one (1.20.3 and later), otherwise "team prefix + name (team color) + suffix". Lines are sorted by score from high to low, ties by name; names starting with `#` are hidden; at most 15 lines. The number on the right follows the number format: red by default (tab list scores default to yellow, below-name scores have no color), `blank` shows nothing, `fixed` shows the given text. If the bot's team has a color and the server set a sidebar for that color, that sidebar is shown.
- **Boss bars**: title, progress (0 to 1), color, style (number of segments), and the three flags darken sky, dragon music and fog.
- **Tab list**: header, footer, and each player's tab name (the server's display name if set, otherwise team prefix + name + suffix), team, latency, game mode and list score.
- **Below name**: objective name, title and each player's score.
- This data is read directly from the packets the server sends. mineflayer's built-in scoreboard drops each line's display name and number format (1.20.3 and later), which hides most sidebars that plugins draw.
- Folia disables the vanilla scoreboard, team and boss bar commands and the Bukkit scoreboard API, so on Folia you usually only see what plugins send as raw packets (such as an NPC plugin's team prefixes).

## Chat and commands

| Tool | Parameters | Description |
|---|---|---|
| `send-chat` | `message` | Sends a chat message, or a command starting with `/`. Returns `cursor`. |
| `run-command` | `command`, `expect`, `ignoreCase`, `timeoutMs` (default 5000), `settleMs`, `types`, `format` (all optional except `command`) | Runs a command (the leading `/` may be omitted) and returns every message received afterwards. With `expect`, it waits for a matching message (or the timeout) and then collects for `settleMs` more (default 500); if nothing matched in time it returns `isError`. Without `expect`, it collects for `settleMs` (default 1500). |

## Reading messages

| Tool | Parameters | Description |
|---|---|---|
| `read-chat` | `sinceId`, `limit` (default 50), `types`, `match`, `ignoreCase`, `includeJson`, `format` (all optional) | Reads the message log. With `sinceId`, returns from the oldest on (so you can page forward); without it, returns the most recent messages. |
| `wait-for-message` | `match`, `ignoreCase`, `sinceId`, `types`, `timeoutMs` (default 10000, at most 120000), `format` | Waits for a matching message. Without `sinceId`, only messages received after the call count. Returns `isError` on timeout. |

## Chat buttons

| Tool | Parameters | Description |
|---|---|---|
| `click-chat` | `messageId`, `button` (part of the button text, case-insensitive), `index` (button number), `shift`, `send`, `append`, `settleMs` (default 1000), `format` | Clicks a button in a message the way a player would and returns the messages received afterwards. Without `button` and `index` it only lists the buttons. If `button` matches more than one, it returns an error listing them; use `index` instead. |

How each click action is handled:

| Action | Handling |
|---|---|
| `run_command` | Sends the command. |
| `custom` (1.21.6 and later) | Sends a `custom_click_action` packet (id and payload), which plugins receive as `PlayerCustomClickEvent`. The payload is sent back exactly as the NBT the server sent, with types unchanged. Paper's `ClickEvent.callback` also uses this action (id `paper:click_callback`), so clicking runs the plugin's callback; by default it works only once, and clicking again does nothing, just as for a real player. |
| `suggest_command` | In the game this only fills in the chat box. By default it only returns the text; with `send: true` it sends it, and `append` is added to the end (for example to supply arguments). |
| Shift-click (`insertion`) | `shift: true`. Like `suggest_command`, it only returns the text unless `send: true`. |
| `open_url`, `copy_to_clipboard` | Only act on the player's side; returns the URL or text and sends nothing. |
| Others (`open_file`, `change_page`, `show_dialog`) | Not supported. |

Hover content is shown in the button list: `show_text` shows the text (with color tags when `format: "tagged"`), `show_item` shows the item id, count and name, and `show_entity` shows the entity type and name.

Only messages still in the log can be clicked (the last 500 by default). Clients from 1.21.6 on show a confirmation screen before running a command that needs permissions; bots send it directly.

## Inventory and GUI

| Tool | Parameters | Description |
|---|---|---|
| `list-inventory` | `format` | Lists inventory items: slot, item id, count, display name (the custom name if there is one), lore. |
| `get-window` | `format` | Shows the open container or plugin GUI: title, number of container slots, items. Only the container's slots are listed, not the player inventory. |
| `click-window` | `slot`, `click` (default `left`), `hotbar`, `dragSlots`, `force`, `waitMs` (default 500), `format`; the older `button` (`left` / `right` / `middle`) + `shift` still work | Clicks a slot in the current window the way a player does and returns the window contents and the messages received after the click. See "Click types" below. |
| `close-window` | — | Closes the current window. |

### Click types (`click-window`)

| `click` | Player action | Plugin sees (`ClickType`) |
|---|---|---|
| `left`, `right` | Left / right click | `LEFT`, `RIGHT` |
| `shift-left`, `shift-right` | Shift + click | `SHIFT_LEFT`, `SHIFT_RIGHT` |
| `middle` | Middle click | `MIDDLE` |
| `number` + `hotbar` (1–9) | Number key over a slot (swap with that hotbar slot) | `NUMBER_KEY` (`getHotbarButton()` is `hotbar` − 1) |
| `offhand` | F over a slot (swap with the off hand) | `SWAP_OFFHAND` |
| `drop`, `drop-stack` | Q / Ctrl+Q over a slot | `DROP`, `CONTROL_DROP` |
| `double` | Double click | `LEFT` (once or twice, as the vanilla client sends), then `DOUBLE_CLICK` |
| `drag` + `dragSlots`, `button` (`left` / `right` / `middle`) | Drag the cursor item across slots | `InventoryDragEvent` (`EVEN` / `SINGLE`) |

- `slot: -999` clicks outside the window with `left` or `right`, which drops the cursor item.
- **Middle clicks are creative-only.** The vanilla client sends a middle click (and a middle drag) only in creative mode; in survival it sends nothing, so a real player can never trigger `MIDDLE`. The tool refuses these clicks in other game modes. `force: true` sends them anyway: the server does not check the game mode and fires `MIDDLE`, which is useful for testing whether a plugin blocks it.
- `drag` needs an item on the cursor first (for example a `left` click on a stack).
- `offhand`, `double`, `drag`, `number`, `drop`, `drop-stack` and `middle` are sent the way the vanilla client sends them; the server then sends the full window back, so the window and inventory the tools report match the server.

## Items and view

| Tool | Parameters | Description |
|---|---|---|
| `hold-item` | `hotbar` (0–8) or `item` (item id or part of a custom name), `to` (`hand`, `off-hand`, `head`, `torso`, `legs`, `feet`; default hand) | Switches the hotbar slot, or moves an inventory item to the hand, off hand or an armor slot. Returns the main-hand and off-hand items. |
| `use-item` | `hand` (`main` / `off`), `holdMs`, `sneak`, `settleMs` (default 1000), `format` | Right-clicks the air with the held item, for example a lobby menu compass or a wand. `holdMs` holds the button down for a while before releasing (eating, drawing a bow). Returns any window that opened and the messages received. |
| `toss-item` | `slot` or `item`, `count` (default the whole stack), `settleMs`, `format` | Drops the item as if pressing Q; the rest stays in its slot. Close any open window first. |
| `look` | `yaw` / `pitch` (Minecraft angles: yaw 0 faces south and 90 west, pitch -90 faces up), or `x` / `y` / `z` | Turns the head. Returns the new angles. |
| `set-settings` | `locale` (for example `zh_tw`), `viewDistance` (2–32), `chat` (`enabled` / `commandsOnly` / `disabled`), `colors`, `mainHand` | Changes the client settings the server sees, for example to test plugin messages translated by player language. Only the given items change; defaults come back after a reconnect. |

## Blocks

| Tool | Parameters | Description |
|---|---|---|
| `block-info` | `x`, `y`, `z` | Block id, block state properties, sign text (by line), distance from the eyes, whether it is visible, and the time needed to dig it. Only works in loaded chunks near the bot. |
| `find-blocks` | `blocks` (array of block ids; `*` is a wildcard, for example `*_sign`), `maxDistance` (default 16, at most 64), `count` (default 10) | Finds the nearest matching blocks and their coordinates; signs include their text. |
| `interact-block` | `x`, `y`, `z`, `face` (default the face toward the bot), `sneak`, `settleMs`, `format` | Right-clicks a block: open a chest or plugin GUI, press a button, flip a lever, click a shop sign and so on. Returns the block's new state, any window or sign editor that opened, and the messages received. |
| `dig-block` | `x`, `y`, `z`, `settleMs`, `format` | Digs a block like a player (normal digging time; instant in creative). The result is judged from the block update the server sends, so when a protection plugin or spawn protection blocks it, it reports "Not broken" with the plugin's message. |
| `place-block` | `x`, `y`, `z`, `item`, `against` (which neighboring block to place against; by default the one below is tried first), `settleMs`, `format` | Places the held block (with `item`, takes it into the hand first). Reports "Not placed" if refused. |
| `place-entity` | `x`, `y`, `z`, `face` (default up), `item`, `settleMs`, `format` | Uses an item that spawns an entity on a block: boats, minecarts, armor stands, spawn eggs, end crystals, item frames and so on. Returns the entities that appeared. |
| `edit-sign` | `lines` (up to 4 lines, at most 45 characters each), `x` / `y` / `z`, `back`, `settleMs`, `format` | Writes a sign like a player. With coordinates it first right-clicks to open the editor (skipped if the sign was just placed and the editor is already open); the server only accepts text while the editor is open. Without coordinates it answers the editor the server opened last, for example when a plugin uses a sign as an input box. |

## Entities and trading

| Tool | Parameters | Description |
|---|---|---|
| `list-entities` | `name`, `type`, `maxDistance` (default 16, at most 64), `limit` (default 20), `format` | Lists nearby entities from nearest to farthest: id, type, player name, custom name, name tag (`nameTag`: team prefix + name + suffix), tab name, dropped item contents, position, distance, health. |
| `interact-entity` | `id`, `name`, `type`, `maxDistance`, `action` (`use` to right-click / `attack`; default use), `settleMs`, `format` | Right-clicks or attacks the nearest matching entity: NPCs (for example FancyNpcs), villagers, armor stands, mobs, players. Returns any window that opened and the messages received. |
| `trade` | `id` / `name` / `type`, `maxDistance`, `tradeIndex`, `times` (default 1), `keepOpen`, `format` | Trades with a merchant. Without an entity, it uses a trade window that is already open (for example a plugin shop); otherwise it finds the nearest villager or wandering trader. Without `tradeIndex` it lists all offers; with it, it selects the offer and takes the result the way a player does, `times` times, and returns the inventory changes. The inventory must hold enough materials. |
| `fish` | `x` / `y` / `z` (where to cast, for example the water surface), `timeoutMs` (default 45000), `format` | Casts and waits for a bite (takes a fishing rod from the inventory if none is held). Returns the inventory changes; if the catch lands outside pickup range, it lists the items on the ground, which can be picked up by moving there with `tp`. |

`name` matches the player name, custom name, name tag and tab name. NPC plugins usually give their fake players a random name and show the real one through a team prefix or tab name, so searching by the NPC's name finds it.

## Connection

| Tool | Parameters | Description |
|---|---|---|
| `reconnect` | — | Leaves (if online) and joins the server again, waiting for spawn (at most 20 seconds) and nearby chunks. Also brings the bot back online after `disconnect`. |
| `disconnect` | — | Leaves the server and stops automatic reconnects until `reconnect` is called. The bot stays in `bot-list`; use `bot-remove` to delete it. |
