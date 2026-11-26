// SPDX-License-Identifier: AGPL-3.0-or-later
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const order: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export class Logger {
  constructor(
    private readonly minLevel: LogLevel = 'info',
    private readonly prefix = '',
  ) {}

  /** Same level, with an extra tag such as the bot name in front of every message. */
  child(tag: string): Logger {
    return new Logger(this.minLevel, `${this.prefix}[${tag}] `);
  }

  private write(level: LogLevel, message: string, extra?: unknown): void {
    if (order[level] < order[this.minLevel]) return;
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${this.prefix}${message}`;
    // stderr, like other diagnostics; `docker compose logs` shows both streams.
    if (extra === undefined) process.stderr.write(line + '\n');
    else process.stderr.write(line + ' ' + formatExtra(extra) + '\n');
  }

  debug(message: string, extra?: unknown): void { this.write('debug', message, extra); }
  info(message: string, extra?: unknown): void { this.write('info', message, extra); }
  warn(message: string, extra?: unknown): void { this.write('warn', message, extra); }
  error(message: string, extra?: unknown): void { this.write('error', message, extra); }
}

function formatExtra(extra: unknown): string {
  if (extra instanceof Error) return extra.stack ?? extra.message;
  try {
    return JSON.stringify(extra);
  } catch {
    return String(extra);
  }
}
