import mineflayer from 'mineflayer';
import type { Bot } from 'mineflayer';
import type { AppConfig } from './config.js';
import type { Logger } from './logger.js';
import type { MessageLog, MessageType } from './message-log.js';
import { toPlainText } from './text.js';

export type BotState = 'connecting' | 'online' | 'offline';

export class BotManager {
  private bot: Bot | null = null;
  private _state: BotState = 'offline';
  private reconnectTimer: NodeJS.Timeout | null = null;
  /** Set when the user asked to stay offline; suppresses auto-reconnect. */
  private stopped = false;
  private _lastError: string | null = null;
  private _lastDisconnectReason: string | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly log: MessageLog,
    private readonly logger: Logger,
  ) {}

  get state(): BotState { return this._state; }
  get lastError(): string | null { return this._lastError; }
  get lastDisconnectReason(): string | null { return this._lastDisconnectReason; }
  get current(): Bot | null { return this.bot; }

  connect(): void {
    this.stopped = false;
    this.clearReconnectTimer();
    if (this.bot) return;

    const { host, port, username, version } = this.config;
    this.logger.info(`Connecting to ${host}:${port} as ${username}` + (version ? ` (version ${version})` : ''));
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
    } as mineflayer.BotOptions);
    this.bot = bot;
    this.wire(bot);
  }

  /** Disconnects and disables auto-reconnect until connect()/reconnect() is called. */
  disconnect(reason = 'disconnect requested via MCP'): void {
    this.stopped = true;
    this.clearReconnectTimer();
    if (this.bot) {
      this.bot.quit(reason);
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
        old.quit('reconnect requested via MCP');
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

    bot.once('login', () => {
      this.logger.info(`Logged in (protocol version ${bot.version})`);
    });

    bot.on('spawn', () => {
      if (this._state !== 'online') {
        this._state = 'online';
        this._lastError = null;
        event(`spawned as ${bot.username} on ${bot.version}`);
        this.logger.info('Bot spawned');
      } else {
        event('respawned');
      }
    });

    bot.on('death', () => event('died'));

    // 'message' covers player chat, system messages (command feedback, plugin
    // messages, broadcasts, whispers) and action bar text.
    bot.on('message', (msg, position, sender?: string) => {
      const type: MessageType =
        position === 'chat' ? 'chat' : position === 'game_info' ? 'actionbar' : 'system';
      this.log.add({
        type,
        text: toPlainText(bot, msg),
        sender: sender ? this.nameForUuid(bot, sender) : undefined,
        json: msg.json,
      });
    });

    bot.on('title', (text: unknown, kind: 'title' | 'subtitle') => {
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
    const delay = this.config.reconnectDelayMs;
    this.logger.info(`Reconnecting in ${delay} ms`);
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
