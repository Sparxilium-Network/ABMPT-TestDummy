// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotManager, type BotOptions } from './bot-manager.js';

type BotOptionsAccount = NonNullable<BotOptions['account']>;
import type { Logger } from './logger.js';
import type { MineflayerPlugin } from './patches.js';
import { MessageLog } from './message-log.js';
import type { AccountStore } from './accounts.js';

const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export interface RegistryOptions {
  maxBots: number;
  maxMessages: number;
  reconnectDelayMs: number;
  /** Remove a bot after this long without any tool call. 0 = never. */
  idleTimeoutMs: number;
  /** mineflayer internal plugins replaced by enabled patches (src/patches.ts). */
  plugins?: Record<string, MineflayerPlugin>;
  /** Account pool (src/accounts.ts); undefined = offline mode only. */
  accounts?: AccountStore;
}

export interface CreateBotRequest {
  host: string;
  port: number;
  /** Required in offline mode; with an account the account's in-game name is used. */
  username?: string | undefined;
  version?: string | undefined;
  /** Alias of a pool account to join with (online mode). */
  account?: string | undefined;
}

export interface BotEntry {
  name: string;
  manager: BotManager;
  log: MessageLog;
  createdAt: number;
  lastUsed: number;
  /** Pool account alias, when the bot joined with one. */
  account?: string;
}

/** All bots of this process, keyed by username (case-insensitive, like Minecraft). */
export class BotRegistry {
  private readonly bots = new Map<string, BotEntry>();
  private readonly reaper: NodeJS.Timeout | null;

  constructor(
    readonly options: RegistryOptions,
    private readonly logger: Logger,
  ) {
    this.reaper =
      options.idleTimeoutMs > 0
        ? setInterval(() => this.reapIdle(), Math.min(60_000, options.idleTimeoutMs)).unref()
        : null;
  }

  get size(): number {
    return this.bots.size;
  }

  /** Creates a bot and starts connecting. Throws on invalid input, duplicates or the bot limit. */
  create(req: CreateBotRequest): BotEntry {
    let username = req.username ?? '';
    let account: BotOptionsAccount | undefined;
    if (req.account) {
      const store = this.options.accounts;
      if (!store) throw new Error('The account pool is not set up on this service.');
      const rec = store.require(req.account);
      if (username && username.toLowerCase() !== rec.name.toLowerCase()) {
        throw new Error(`Account "${rec.alias}" plays as ${rec.name}; leave username out or set it to ${rec.name}.`);
      }
      username = rec.name;
      const alias = rec.alias;
      account = { alias, options: store.botAuth(alias), onNeedsLogin: () => store.markNeedsLogin(alias) };
    }
    if (!USERNAME_RE.test(username)) {
      throw new Error(username ? `Invalid username "${username}": must be 3-16 chars of [A-Za-z0-9_].` : 'username is required unless an account is given.');
    }
    if (!Number.isInteger(req.port) || req.port < 1 || req.port > 65535) {
      throw new Error(`Invalid port ${req.port}.`);
    }
    const host = req.host.trim();
    if (!host) throw new Error('host must not be empty.');
    const key = username.toLowerCase();
    if (this.bots.has(key)) {
      throw new Error(`A bot named ${this.bots.get(key)!.name} already exists. Remove it first or pick another name.`);
    }
    if (this.bots.size >= this.options.maxBots) {
      throw new Error(`Bot limit reached (${this.options.maxBots}). Remove an unused bot first.`);
    }

    const log = new MessageLog(this.options.maxMessages);
    const manager = new BotManager(
      {
        host,
        port: req.port,
        username,
        version: req.version || undefined,
        reconnectDelayMs: this.options.reconnectDelayMs,
        plugins: this.options.plugins ?? {},
        ...(account ? { account } : {}),
      },
      log,
      this.logger.child(username),
    );
    const now = Date.now();
    const entry: BotEntry = { name: username, manager, log, createdAt: now, lastUsed: now, ...(account ? { account: account.alias } : {}) };
    this.bots.set(key, entry);
    manager.connect();
    return entry;
  }

  /** Looks a bot up by name and marks it as used (this is what keeps it from being reclaimed). */
  get(name: string): BotEntry {
    const entry = this.bots.get(name.toLowerCase());
    if (!entry) {
      const known = this.names();
      throw new Error(`No bot named "${name}".` + (known.length ? ` Existing bots: ${known.join(', ')}.` : ' Create one with bot-create.'));
    }
    entry.lastUsed = Date.now();
    return entry;
  }

  /** Looks a bot up without marking it as used (admin views must not keep bots alive). */
  peek(name: string): BotEntry | undefined {
    return this.bots.get(name.toLowerCase());
  }

  /** Bots that joined with this pool account. */
  usingAccount(alias: string): BotEntry[] {
    return this.list().filter((e) => e.account === alias);
  }

  list(): BotEntry[] {
    return [...this.bots.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Disconnects and forgets a bot. Returns false if it did not exist. */
  remove(name: string, reason = 'removed via MCP'): boolean {
    const key = name.toLowerCase();
    const entry = this.bots.get(key);
    if (!entry) return false;
    this.bots.delete(key);
    entry.manager.disconnect(reason);
    return true;
  }

  shutdown(): void {
    if (this.reaper) clearInterval(this.reaper);
    for (const entry of this.bots.values()) entry.manager.shutdown();
    this.bots.clear();
  }

  private names(): string[] {
    return this.list().map((e) => e.name);
  }

  /** Removes bots unused for longer than idleTimeoutMs. Runs on a timer; `now` is injectable for tests. */
  reapIdle(now = Date.now()): void {
    if (this.options.idleTimeoutMs <= 0) return;
    const cutoff = now - this.options.idleTimeoutMs;
    for (const entry of this.list()) {
      if (entry.lastUsed < cutoff) {
        const minutes = Math.round(this.options.idleTimeoutMs / 60_000);
        this.logger.info(`Removing idle bot ${entry.name} (no tool call for ${minutes} min)`);
        this.remove(entry.name, `idle for ${minutes} min`);
      }
    }
  }
}
