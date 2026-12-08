// SPDX-License-Identifier: AGPL-3.0-or-later
export const MESSAGE_TYPES = ['chat', 'system', 'actionbar', 'title', 'subtitle', 'event'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export interface LogEntry {
  /** Monotonic id; use it as a cursor (`sinceId`) for later reads. */
  id: number;
  time: string;
  type: MessageType;
  text: string;
  /** Player name for player chat, when known. */
  sender?: string;
  /** Raw chat component JSON, kept for callers that need formatting / click events. */
  json?: unknown;
}

export type NewEntry = Omit<LogEntry, 'id' | 'time'>;

export interface Filter {
  /** Only entries with id > sinceId. */
  sinceId?: number;
  types?: readonly MessageType[];
  pattern?: RegExp;
}

export interface QueryOptions extends Filter {
  limit?: number;
}

export interface QueryResult {
  entries: LogEntry[];
  /** Newest id in the whole log (not only in `entries`). */
  lastId: number;
  /** True when more matching entries existed than `limit` allowed. */
  truncated: boolean;
}

interface Waiter {
  filter: Filter;
  resolve: (entry: LogEntry | null) => void;
  timer: NodeJS.Timeout;
}

export class MessageLog {
  private entries: LogEntry[] = [];
  private nextId = 1;
  private readonly waiters = new Set<Waiter>();

  constructor(private readonly capacity: number) {
    if (capacity < 1) throw new Error('capacity must be >= 1');
  }

  get lastId(): number {
    return this.nextId - 1;
  }

  add(entry: NewEntry, now: Date = new Date()): LogEntry {
    const full: LogEntry = { id: this.nextId++, time: now.toISOString(), ...entry };
    this.entries.push(full);
    if (this.entries.length > this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity);
    }
    for (const w of [...this.waiters]) {
      if (matches(full, w.filter)) this.settle(w, full);
    }
    return full;
  }

  /**
   * With `sinceId`, returns the oldest matching entries first (so callers can page forward).
   * Without it, returns the newest `limit` matching entries, in chronological order.
   */
  query(opts: QueryOptions = {}): QueryResult {
    const limit = opts.limit ?? 50;
    const all = this.entries.filter((e) => matches(e, opts));
    const truncated = all.length > limit;
    const entries = opts.sinceId !== undefined ? all.slice(0, limit) : all.slice(-limit);
    return { entries, lastId: this.lastId, truncated };
  }

  /** The entry with this id, if it is still in the log. */
  get(id: number): LogEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  /** Resolves with the first matching entry (existing or future), or null on timeout. */
  waitFor(filter: Filter, timeoutMs: number): Promise<LogEntry | null> {
    const existing = this.entries.find((e) => matches(e, filter));
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve) => {
      const waiter: Waiter = {
        filter,
        resolve,
        timer: setTimeout(() => this.settle(waiter, null), timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  private settle(w: Waiter, entry: LogEntry | null): void {
    if (!this.waiters.delete(w)) return;
    clearTimeout(w.timer);
    w.resolve(entry);
  }
}

export function matches(e: LogEntry, f: Filter): boolean {
  if (f.sinceId !== undefined && e.id <= f.sinceId) return false;
  if (f.types && f.types.length > 0 && !f.types.includes(e.type)) return false;
  if (f.pattern) {
    f.pattern.lastIndex = 0;
    if (!f.pattern.test(e.text)) return false;
  }
  return true;
}

/** `text` replaces the plain text in the output (e.g. tagged text); the sender check uses the plain text. */
export function formatEntry(e: LogEntry, text: string = e.text): string {
  // Vanilla chat text already starts with "<name>"; only add the sender when the
  // server's chat format does not show it that way.
  const who = e.sender && !e.text.startsWith(`<${e.sender}>`) ? ` <${e.sender}>` : '';
  return `#${e.id} ${e.time} [${e.type}]${who} ${text}`;
}
