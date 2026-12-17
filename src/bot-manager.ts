// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import mineflayer from 'mineflayer';
import type { Bot } from 'mineflayer';
import type { Logger } from './logger.js';
import type { MineflayerPlugin } from './patches.js';
import type { MessageLog, MessageType } from './message-log.js';
import { toComponentJson, toPlainText } from './text.js';
import { HudTracker } from './hud.js';
import { NEEDS_LOGIN } from './accounts.js';

const MAX_RECONNECT_DELAY_MS = 60_000;

const itemLoader = createRequire(import.meta.url)('prismarine-item') as (registry: unknown) => {
  fromNotch(slot: unknown): unknown;
};

export type BotState = 'connecting' | 'online' | 'offline';

export interface BotOptions {
  host: string;
  port: number;
  username: string;
  /** Minecraft version string, or undefined for auto-detect. */
  version: string | undefined;
  reconnectDelayMs: number;
  /** mineflayer internal plugins replaced by enabled patches. */
  plugins: Record<string, MineflayerPlugin>;
  /** Online-mode login with a pool account (src/accounts.ts); undefined = offline mode. */
  account?: {
    alias: string;
    /** mineflayer auth options from AccountStore.botAuth. */
    options: Record<string, unknown>;
    /** The saved sign-in stopped working; the bot stops reconnecting. */
    onNeedsLogin: () => void;
  };
}

/** Where the server last opened the sign editor for this bot (after placing or clicking a sign). */
export interface SignEditor {
  x: number;
  y: number;
  z: number;
  front: boolean;
  at: number;
}

/** The last merchant offer list the server sent (villager, wandering trader, plugin shop). */
export interface MerchantOffers {
  windowId: number;
  trades: Record<string, unknown>[];
  at: number;
}

export class BotManager {
  private bot: Bot | null = null;
  private _state: BotState = 'offline';
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  /** Set when the user asked to stay offline; suppresses auto-reconnect. */
  private stopped = false;
  private _lastError: string | null = null;
  private _lastDisconnectReason: string | null = null;
  private _hud: HudTracker | null = null;
  private _signEditor: SignEditor | null = null;
  private _offers: MerchantOffers | null = null;

  constructor(
    readonly config: BotOptions,
    private readonly log: MessageLog,
    private readonly logger: Logger,
  ) {}

  get state(): BotState { return this._state; }
  get lastError(): string | null { return this._lastError; }
  get lastDisconnectReason(): string | null { return this._lastDisconnectReason; }
  get current(): Bot | null { return this.bot; }
  /** Scoreboards, teams, boss bars and tab header/footer of the current connection. */
  get hud(): HudTracker | null { return this._hud; }
  get signEditor(): SignEditor | null { return this._signEditor; }
  /** The editor was answered; the server closes it. */
  clearSignEditor(): void { this._signEditor = null; }
  get offers(): MerchantOffers | null { return this._offers; }

  connect(): void {
    this.stopped = false;
    this.clearReconnectTimer();
    if (this.bot) return;

    const { host, port, username, version, account } = this.config;
    this.logger.info(
      `Connecting to ${host}:${port} as ${username}` + (account ? ` (account ${account.alias})` : '') + (version ? ` (version ${version})` : ''),
    );
    this._state = 'connecting';
    this._lastDisconnectReason = null;

    const bot = mineflayer.createBot({
      host,
      port,
      username,
      auth: 'offline',
      version: version ?? false,
      hideErrors: true,
      logErrors: false,
      plugins: { ...this.config.plugins },
      ...(account?.options ?? {}),
    } as mineflayer.BotOptions);
    this.bot = bot;
    this.wire(bot);
  }

  /** Disconnects and disables auto-reconnect until connect()/reconnect() is called. */
  disconnect(reason = 'disconnect requested via MCP'): void {
    this.stopped = true;
    this.clearReconnectTimer();
    if (this.bot) {
      endBot(this.bot, reason);
    }
  }

  /** Quits (if connected) and connects again once the old connection is gone. */
  async reconnect(timeoutMs = 20_000): Promise<Bot> {
    const old = this.bot;
    this.stopped = true;
    this.clearReconnectTimer();
    if (old) {
      await new Promise<void>((resolve) => {
        old.once('end', () => resolve());
        endBot(old, 'reconnect requested via MCP');
        setTimeout(resolve, 5_000);
      });
      // 'end' handler clears this.bot; make sure it is cleared even on timeout.
      if (this.bot === old) this.detach(old);
    }
    this.connect();
    return this.waitOnline(timeoutMs);
  }

  /** Returns the bot once it has spawned, or throws after timeoutMs. */
  async waitOnline(timeoutMs = 15_000): Promise<Bot> {
    if (this.bot && this._state === 'online') return this.bot;
    if (!this.bot && this.stopped) {
      throw new Error('Bot is disconnected (use the reconnect tool to connect again).');
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.bot && this._state === 'online') return this.bot;
      await new Promise((r) => setTimeout(r, 100));
    }
    const detail = this._lastError ?? this._lastDisconnectReason ?? 'no response';
    throw new Error(`Bot is not online (state: ${this._state}; last issue: ${detail}).`);
  }

  shutdown(): void {
    this.disconnect('MCP server shutting down');
  }

  private wire(bot: Bot): void {
    const event = (text: string): void => {
      this.log.add({ type: 'event', text });
    };

    const hud = new HudTracker(toComponentJson);
    this._hud = hud;
    this._signEditor = null;
    for (const name of HudTracker.PACKETS) {
      bot._client.on(name, (packet: Record<string, unknown>) => {
        try {
          hud.handle(name, packet);
        } catch (err) {
          this.logger.warn(`Could not track ${name}: ${(err as Error).message}`);
        }
      });
    }
    bot._client.on('open_sign_entity', (packet: { location?: { x: number; y: number; z: number }; isFrontText?: boolean }) => {
      if (!packet.location) return;
      const { x, y, z } = packet.location;
      this._signEditor = { x, y, z, front: packet.isFrontText ?? true, at: Date.now() };
    });

    // 1.21.2+ servers set the cursor item with set_cursor_item, which mineflayer ignores, so a
    // cancelled pickup in a plugin GUI would leave the item on the bot's cursor until the next
    // full window sync.
    bot._client.on('set_cursor_item', (packet: { contents?: unknown }) => {
      try {
        const window = (bot.currentWindow ?? bot.inventory) as unknown as { selectedItem: unknown };
        window.selectedItem = itemLoader(bot.registry).fromNotch(packet.contents);
      } catch (err) {
        this.logger.warn(`Could not track the cursor item: ${(err as Error).message}`);
      }
    });

    this._offers = null;
    bot._client.on('trade_list', (packet: { windowId?: number; trades?: Record<string, unknown>[] }) => {
      this._offers = { windowId: Number(packet.windowId ?? -1), trades: packet.trades ?? [], at: Date.now() };
    });

    bot.once('login', () => {
      this.logger.info(`Logged in (protocol version ${bot.version})`);
    });

    bot.on('spawn', () => {
      if (this._state !== 'online') {
        this._state = 'online';
        this._lastError = null;
        this.reconnectAttempts = 0;
        event(`spawned as ${bot.username} on ${bot.version}`);
        this.logger.info('Bot spawned');
      } else {
        event('respawned');
      }
    });

    bot.on('death', () => event('died'));

    // prismarine-chat's ChatMessage drops keys it does not know (e.g. the
    // 1.21.5+ `click_event` / `hover_event`), so keep the raw system_chat
    // component. Prepended so it runs before mineflayer emits 'message'.
    let rawSystem: unknown = undefined;
    bot._client.prependListener('system_chat', (packet: { content?: unknown }) => {
      rawSystem = packet.content;
    });

    // 'message' covers player chat, system messages (command feedback, plugin
    // messages, broadcasts, whispers) and legacy overlay action bar text.
    bot.on('message', (msg, position, sender?: string) => {
      const type: MessageType =
        position === 'chat' ? 'chat' : position === 'game_info' ? 'actionbar' : 'system';
      let json: unknown = msg.json;
      if (type !== 'chat' && rawSystem !== undefined) json = toComponentJson(rawSystem) ?? json;
      rawSystem = undefined;
      this.log.add({
        type,
        text: toPlainText(bot, msg),
        sender: sender ? this.nameForUuid(bot, sender) : undefined,
        json,
      });
    });

    // Modern servers send these as dedicated packets. mineflayer either ignores
    // them (action_bar) or mangles NBT components (title event), so read the
    // raw packets instead.
    const raw = (packetName: string, type: MessageType) => {
      bot._client.on(packetName, (packet: { text?: unknown }) => {
        const text = toPlainText(bot, packet.text);
        if (text) this.log.add({ type, text, json: toComponentJson(packet.text) });
      });
    };
    raw('action_bar', 'actionbar');
    raw('set_title_text', 'title');
    raw('set_title_subtitle', 'subtitle');
    // Pre-1.17 servers use a single combined title packet.
    bot.on('title', (text: unknown, kind: 'title' | 'subtitle') => {
      if (!bot.supportFeature('titleUsesLegacyPackets')) return;
      const plain = toPlainText(bot, text);
      if (plain) this.log.add({ type: kind, text: plain });
    });

    bot.on('kicked', (reason: unknown, loggedIn: boolean) => {
      const text = toPlainText(bot, reason);
      this._lastDisconnectReason = `kicked: ${text}`;
      event(`kicked${loggedIn ? '' : ' during login'}: ${text}`);
      this.logger.warn(`Kicked: ${text}`);
    });

    bot.on('error', (err: Error) => {
      this._lastError = err.message;
      if (this.config.account && err.message.includes(NEEDS_LOGIN)) {
        // Retrying would only ask Microsoft for another sign-in code.
        this.stopped = true;
        this.config.account.onNeedsLogin();
        this.logger.warn(err.message);
        return;
      }
      this.logger.error('Bot error', err);
    });

    bot.on('end', (reason: string) => {
      this._lastDisconnectReason ??= reason;
      // Failed connection attempts are only logged to stderr, so a retry loop
      // against a down server does not flood the message log.
      if (this._state === 'online') event(`disconnected: ${reason}`);
      this.logger.info(`Connection ended: ${reason}`);
      this.detach(bot);
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  private detach(bot: Bot): void {
    bot.removeAllListeners();
    // Keep a no-op error listener so late socket errors don't crash the process.
    bot.on('error', () => {});
    if (this.bot === bot) {
      this.bot = null;
      this._state = 'offline';
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    // Exponential backoff with jitter. A fixed delay shorter than the server's
    // connection throttle (Paper default 4 s per IP) would be throttled forever,
    // because each rejected attempt restarts the throttle window.
    const base = this.config.reconnectDelayMs;
    const exp = Math.min(base * 2 ** this.reconnectAttempts, MAX_RECONNECT_DELAY_MS);
    const delay = Math.round(exp + Math.random() * Math.min(1000, exp / 2));
    this.reconnectAttempts++;
    this.logger.info(`Reconnecting in ${delay} ms (attempt ${this.reconnectAttempts})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._lastDisconnectReason = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private nameForUuid(bot: Bot, uuid: string): string {
    for (const p of Object.values(bot.players)) {
      if (p.uuid === uuid) return p.username;
    }
    return uuid;
  }
}

/** bot.quit only exists once mineflayer's plugins have loaded; fall back to the raw client. */
function endBot(bot: Bot, reason: string): void {
  if (typeof bot.quit === 'function') bot.quit(reason);
  else bot._client.end(reason);
}
