// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Account pool: Microsoft (online-mode) accounts that bots can join servers with.
// Accounts are added and signed in only through the admin channel (src/admin-tools.ts); the AI
// tools can list them and pick one in bot-create, but never see tokens or sign-in codes.
//
// Tokens are prismarine-auth's JSON caches, stored as plain files that only the service user can
// read (dir 700, files 600) in <dir>/tokens/<alias>/. The user decided against extra encryption
// (the key would live on the same host). The index <dir>/accounts.json holds no secrets.
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from './logger.js';

const require = createRequire(import.meta.url);

export const ALIAS_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** Sign-ins that may wait for a code at the same time. */
const MAX_PENDING = 3;
/** Marks the error a bot gets when its account has to be signed in again; BotManager stops retrying on it. */
export const NEEDS_LOGIN = 'needs to be signed in again';

/** prismarine-auth options; the same defaults minecraft-protocol uses, so cached tokens fit both. */
const AUTH_TITLE = '00000000441cc96b'; // Titles.MinecraftNintendoSwitch
const AUTH_OPTIONS = { authTitle: AUTH_TITLE, deviceType: 'Nintendo', flow: 'live' as const };
const CACHE_NAMES = new Set(['live', 'sisu', 'msal', 'xbl', 'bed', 'mca', 'mcs', 'pfb']);

export interface AccountRecord {
  alias: string;
  /** In-game name and UUID of the Java profile, from the last sign-in. */
  name: string;
  uuid: string;
  addedAt: number;
  lastLoginAt: number;
}

export type AccountStatus = 'ok' | 'pending' | 'failed' | 'needs-login';

export interface LoginPrompt {
  alias: string;
  userCode: string;
  verificationUri: string;
  /** Opens the sign-in page with the code filled in. */
  link: string;
  expiresAt: number;
}

export interface AccountView extends Partial<AccountRecord> {
  alias: string;
  status: AccountStatus;
  /** Why the last sign-in or connection failed. */
  error?: string;
  /** Only for the admin channel: the code to enter while a sign-in is pending. */
  login?: LoginPrompt;
}

export interface CacheLike {
  reset(): Promise<void>;
  getCached(): Promise<unknown>;
  setCached(value: unknown): Promise<void>;
  setCachedPartial(value: unknown): Promise<void>;
}
export type CacheFactory = (o: { username: string; cacheName: string }) => CacheLike;

export interface DeviceCode {
  user_code: string;
  verification_uri: string;
  expires_in: number;
}

/** What the store needs from prismarine-auth; replaced in tests. */
export interface AuthFlowLike {
  getMinecraftJavaToken(o: { fetchProfile: boolean; fetchCertificates: boolean }): Promise<{ profile?: { id?: string; name?: string; error?: unknown } }>;
  /** Stops waiting for the user to enter the code. */
  cancel(): void;
}
export type AuthFlowFactory = (alias: string, cache: CacheFactory, onCode: (code: DeviceCode) => void) => AuthFlowLike;

const defaultFlowFactory: AuthFlowFactory = (alias, cache, onCode) => {
  const { Authflow } = require('prismarine-auth') as {
    Authflow: new (u: string, c: CacheFactory, o: object, cb: (r: DeviceCode) => void) => AuthFlowLike & { msa?: { polling: boolean } };
  };
  const flow = new Authflow(alias, cache, AUTH_OPTIONS, onCode);
  return {
    getMinecraftJavaToken: (o) => flow.getMinecraftJavaToken(o),
    cancel: () => {
      if (flow.msa) flow.msa.polling = false;
    },
  };
};

/** A prismarine-auth cache kept in one JSON file that only the service user can read. */
class PrivateFileCache implements CacheLike {
  private cache: unknown;
  constructor(private readonly file: string) {}
  async reset(): Promise<void> {
    await this.setCached({});
  }
  async getCached(): Promise<unknown> {
    if (this.cache === undefined) {
      try {
        this.cache = JSON.parse(readFileSync(this.file, 'utf8'));
      } catch {
        this.cache = {};
      }
    }
    return this.cache;
  }
  async setCached(value: unknown): Promise<void> {
    this.cache = value;
    writePrivate(this.file, JSON.stringify(value));
  }
  async setCachedPartial(value: unknown): Promise<void> {
    const cur = (await this.getCached()) as Record<string, unknown>;
    await this.setCached({ ...cur, ...(value as Record<string, unknown>) });
  }
}

function writePrivate(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

function mkdirPrivate(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

function cacheFactory(dir: string): CacheFactory {
  return ({ cacheName }) => {
    if (!CACHE_NAMES.has(cacheName)) throw new Error(`Unknown token cache "${cacheName}"`);
    mkdirPrivate(dir);
    return new PrivateFileCache(join(dir, `${cacheName}.json`));
  };
}

interface Pending {
  prompt: LoginPrompt | null;
  flow: AuthFlowLike;
  cancelled: boolean;
}

export class AccountStore {
  private records = new Map<string, AccountRecord>();
  private readonly pending = new Map<string, Pending>();
  /** Last failure per alias (sign-in or connection), cleared by a successful sign-in. */
  private readonly errors = new Map<string, { status: 'failed' | 'needs-login'; message: string }>();

  constructor(
    readonly dir: string,
    private readonly logger: Logger,
    private readonly createFlow: AuthFlowFactory = defaultFlowFactory,
  ) {
    mkdirPrivate(dir);
    mkdirPrivate(join(dir, 'tokens'));
    this.load();
  }

  private get indexFile(): string {
    return join(this.dir, 'accounts.json');
  }
  private tokenDir(alias: string, staging = false): string {
    return join(this.dir, 'tokens', staging ? `${alias}.signin` : alias);
  }

  private load(): void {
    if (!existsSync(this.indexFile)) return;
    const data = JSON.parse(readFileSync(this.indexFile, 'utf8')) as { accounts?: AccountRecord[] };
    for (const r of data.accounts ?? []) {
      if (ALIAS_RE.test(r.alias)) this.records.set(r.alias, r);
    }
    // A sign-in that was still running when the service stopped.
    for (const r of this.records.values()) rmSync(this.tokenDir(r.alias, true), { recursive: true, force: true });
  }

  private save(): void {
    const accounts = [...this.records.values()].sort((a, b) => a.addedAt - b.addedAt);
    writePrivate(this.indexFile, JSON.stringify({ accounts }, null, 2) + '\n');
  }

  /** Accounts and sign-ins in progress. `admin` adds the sign-in code of pending sign-ins. */
  list(admin = false): AccountView[] {
    // A failed first sign-in has no record yet but stays listed (with its error) until removed or retried.
    const aliases = new Set([...this.records.keys(), ...this.pending.keys(), ...this.errors.keys()]);
    return [...aliases].sort().map((alias) => this.view(alias, admin));
  }

  view(alias: string, admin = false): AccountView {
    const rec = this.records.get(alias);
    const p = this.pending.get(alias);
    const err = this.errors.get(alias);
    const status: AccountStatus = p ? 'pending' : err ? err.status : rec ? 'ok' : 'failed';
    const out: AccountView = { ...(rec ?? {}), alias, status };
    if (err && !p) out.error = err.message;
    if (admin && p?.prompt) out.login = p.prompt;
    return out;
  }

  /** The account a bot may use, or an error explaining why not. */
  require(alias: string): AccountRecord {
    const rec = this.records.get(alias);
    if (!rec) {
      const known = [...this.records.keys()];
      throw new Error(`No account "${alias}".` + (known.length ? ` Accounts: ${known.join(', ')}.` : ' No accounts have been added; an admin adds them in the desktop GUI.'));
    }
    if (this.pending.has(alias)) throw new Error(`Account "${alias}" is being signed in by an admin; try again later.`);
    const err = this.errors.get(alias);
    if (err?.status === 'needs-login') throw new Error(`Account "${alias}" ${NEEDS_LOGIN}; an admin can do that in the desktop GUI.`);
    return rec;
  }

  /** mineflayer options for joining with this account; never starts an interactive sign-in. */
  botAuth(alias: string): Record<string, unknown> {
    return {
      auth: 'microsoft',
      ...AUTH_OPTIONS,
      profilesFolder: cacheFactory(this.tokenDir(alias)),
      onMsaCode: () => {
        throw new Error(`Account "${alias}" ${NEEDS_LOGIN}; an admin can do that in the desktop GUI.`);
      },
    };
  }

  /** Called when a bot could not join because the tokens no longer work. */
  markNeedsLogin(alias: string): void {
    if (!this.records.has(alias)) return;
    this.errors.set(alias, { status: 'needs-login', message: `The saved sign-in no longer works; sign in again.` });
    this.logger.warn(`Account ${alias} ${NEEDS_LOGIN}`);
  }

  /**
   * Starts a device-code sign-in for a new account (relogin=false) or an existing one, and
   * resolves with the code to enter once Microsoft hands it out. The sign-in finishes in the
   * background; list() shows the result. Tokens go to a staging folder first, so a failed or
   * cancelled sign-in leaves the old tokens alone.
   */
  async startLogin(alias: string, relogin: boolean): Promise<LoginPrompt> {
    if (!ALIAS_RE.test(alias)) throw new Error(`Invalid alias "${alias}": 1-32 chars of [a-z0-9_-], starting with a letter or digit.`);
    const exists = this.records.has(alias);
    if (!relogin && exists) throw new Error(`Account "${alias}" already exists; use account-login to sign it in again.`);
    if (relogin && !exists) throw new Error(`No account "${alias}"; use account-add.`);
    if (!exists) this.errors.delete(alias);
    const running = this.pending.get(alias);
    if (running?.prompt && running.prompt.expiresAt > Date.now()) return running.prompt;
    if (running) this.cancel(alias);
    if (this.pending.size >= MAX_PENDING) throw new Error(`At most ${MAX_PENDING} sign-ins can wait for a code at once.`);

    const staging = this.tokenDir(alias, true);
    rmSync(staging, { recursive: true, force: true });

    return new Promise<LoginPrompt>((resolve, reject) => {
      let gotCode = false;
      const onCode = (code: DeviceCode): void => {
        const prompt: LoginPrompt = {
          alias,
          userCode: code.user_code,
          verificationUri: code.verification_uri,
          link: `https://www.microsoft.com/link?otc=${encodeURIComponent(code.user_code)}`,
          expiresAt: Date.now() + code.expires_in * 1000,
        };
        const p = this.pending.get(alias);
        if (p) p.prompt = prompt;
        gotCode = true;
        resolve(prompt);
      };
      const flow = this.createFlow(alias, cacheFactory(staging), onCode);
      const entry: Pending = { prompt: null, flow, cancelled: false };
      this.pending.set(alias, entry);
      this.logger.info(`Account ${alias}: ${relogin ? 'signing in again' : 'adding'}; waiting for the code to be entered`);

      flow
        .getMinecraftJavaToken({ fetchProfile: true, fetchCertificates: false })
        .then(({ profile }) => {
          if (entry.cancelled) return;
          if (!profile || profile.error || !profile.id || !profile.name) {
            throw new Error('This Microsoft account has no Minecraft: Java Edition profile.');
          }
          const other = [...this.records.values()].find((r) => r.uuid === profile.id && r.alias !== alias);
          if (other) throw new Error(`This is the same Minecraft account as "${other.alias}" (${other.name}).`);
          const dest = this.tokenDir(alias);
          rmSync(dest, { recursive: true, force: true });
          renameSync(staging, dest);
          const now = Date.now();
          const prev = this.records.get(alias);
          this.records.set(alias, { alias, name: profile.name, uuid: profile.id, addedAt: prev?.addedAt ?? now, lastLoginAt: now });
          this.save();
          this.errors.delete(alias);
          this.logger.info(`Account ${alias}: signed in as ${profile.name}`);
        })
        .catch((e: unknown) => {
          if (entry.cancelled) return;
          const message = e instanceof Error ? e.message : String(e);
          rmSync(staging, { recursive: true, force: true });
          if (!gotCode) {
            reject(new Error(`Could not start the sign-in: ${message}`));
          } else {
            this.errors.set(alias, { status: 'failed', message });
          }
          this.logger.warn(`Account ${alias}: sign-in failed: ${message}`);
        })
        .finally(() => {
          if (this.pending.get(alias) === entry) this.pending.delete(alias);
        });
    });
  }

  /** Stops a sign-in that is waiting for its code. Returns false if none was running. */
  cancel(alias: string): boolean {
    const p = this.pending.get(alias);
    if (!p) return false;
    p.cancelled = true;
    p.flow.cancel();
    this.pending.delete(alias);
    rmSync(this.tokenDir(alias, true), { recursive: true, force: true });
    return true;
  }

  /** Deletes an account and its tokens (and cancels its sign-in). Returns false if unknown. */
  remove(alias: string): boolean {
    const had = this.cancel(alias) || this.records.has(alias) || this.errors.has(alias);
    if (this.records.delete(alias)) this.save();
    this.errors.delete(alias);
    rmSync(this.tokenDir(alias), { recursive: true, force: true });
    return had;
  }

  /** Stops waiting sign-ins (service shutdown). */
  shutdown(): void {
    for (const alias of [...this.pending.keys()]) this.cancel(alias);
  }
}
