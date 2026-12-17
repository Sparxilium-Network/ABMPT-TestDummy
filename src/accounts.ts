// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Account pool: Microsoft (online-mode) accounts that bots can join servers with.
// Accounts are added and signed in only through the admin channel (src/admin-tools.ts); the AI
// tools can list them and pick one in bot-create, but never see tokens or sign-in codes.
//
// Tokens are prismarine-auth's JSON caches, stored as plain files that only the service user can
// read (dir 700, files 600) in <dir>/tokens/<uuid>/. The user decided against extra encryption
// (the key would live on the same host). The index <dir>/accounts.json holds no secrets.
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Logger } from './logger.js';

const require = createRequire(import.meta.url);

/** Sign-ins that may wait for a code at the same time. */
const MAX_PENDING = 3;
/** Failed sign-ins kept for the admin to see. */
const MAX_FAILED = 10;
/** Marks the error a bot gets when its account has to be signed in again; BotManager stops retrying on it. */
export const NEEDS_LOGIN = 'needs to be signed in again';

/** prismarine-auth options; the same defaults minecraft-protocol uses, so cached tokens fit both. */
const AUTH_TITLE = '00000000441cc96b'; // Titles.MinecraftNintendoSwitch
const AUTH_OPTIONS = { authTitle: AUTH_TITLE, deviceType: 'Nintendo', flow: 'live' as const };
const CACHE_NAMES = new Set(['live', 'sisu', 'msal', 'xbl', 'bed', 'mca', 'mcs', 'pfb']);

/** An account is identified by its Minecraft UUID; tools refer to it by in-game name or UUID. */
export interface AccountRecord {
  uuid: string;
  /** In-game name of the Java profile, from the last sign-in. */
  name: string;
  addedAt: number;
  lastLoginAt: number;
}

export interface AccountView extends AccountRecord {
  /** ok = usable; needs-login = the saved sign-in stopped working. */
  status: 'ok' | 'needs-login';
  error?: string;
}

export interface LoginPrompt {
  /** Sign-in id (account-remove cancels it). */
  id: string;
  userCode: string;
  verificationUri: string;
  /** Opens the sign-in page with the code filled in. */
  link: string;
  expiresAt: number;
}

/** A sign-in started with account-add: waiting for the code, or failed. Admin channel only. */
export interface SignInView {
  id: string;
  status: 'pending' | 'failed';
  startedAt: number;
  /** While pending. */
  login?: LoginPrompt;
  /** When failed. */
  error?: string;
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
export type AuthFlowFactory = (id: string, cache: CacheFactory, onCode: (code: DeviceCode) => void) => AuthFlowLike;

const defaultFlowFactory: AuthFlowFactory = (id, cache, onCode) => {
  const { Authflow } = require('prismarine-auth') as {
    Authflow: new (u: string, c: CacheFactory, o: object, cb: (r: DeviceCode) => void) => AuthFlowLike & { msa?: { polling: boolean } };
  };
  const flow = new Authflow(id, cache, AUTH_OPTIONS, onCode);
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

interface SignIn {
  id: string;
  startedAt: number;
  prompt: LoginPrompt | null;
  flow: AuthFlowLike | null;
  cancelled: boolean;
  error?: string;
}

/** Accepts the name, or the UUID with or without dashes. */
function normUuid(s: string): string {
  return s.toLowerCase().replace(/-/g, '');
}

export class AccountStore {
  private readonly records = new Map<string, AccountRecord>();
  private readonly signIns = new Map<string, SignIn>();
  /** Accounts whose saved sign-in stopped working, cleared by a new sign-in. */
  private readonly needsLogin = new Set<string>();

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
  private tokenDir(uuid: string): string {
    return join(this.dir, 'tokens', normUuid(uuid));
  }
  private stagingDir(id: string): string {
    return join(this.dir, 'tokens', `${id}.signin`);
  }

  private load(): void {
    // Sign-ins that were still running when the service stopped.
    for (const f of readdirSync(join(this.dir, 'tokens'))) {
      if (f.endsWith('.signin')) rmSync(join(this.dir, 'tokens', f), { recursive: true, force: true });
    }
    if (!existsSync(this.indexFile)) return;
    const data = JSON.parse(readFileSync(this.indexFile, 'utf8')) as { accounts?: Partial<AccountRecord>[] };
    for (const r of data.accounts ?? []) {
      if (typeof r.uuid === 'string' && /^[0-9a-f]{32}$/.test(normUuid(r.uuid)) && typeof r.name === 'string') {
        this.records.set(normUuid(r.uuid), { uuid: r.uuid, name: r.name, addedAt: r.addedAt ?? 0, lastLoginAt: r.lastLoginAt ?? 0 });
      }
    }
  }

  private save(): void {
    const accounts = [...this.records.values()].sort((a, b) => a.addedAt - b.addedAt);
    writePrivate(this.indexFile, JSON.stringify({ accounts }, null, 2) + '\n');
  }

  /** Signed-in accounts, oldest first. */
  list(): AccountView[] {
    return [...this.records.values()]
      .sort((a, b) => a.addedAt - b.addedAt)
      .map((r) => this.view(r));
  }

  /** Sign-ins waiting for their code or failed (admin channel only). */
  listSignIns(): SignInView[] {
    return [...this.signIns.values()]
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((s) => ({
        id: s.id,
        status: s.error === undefined ? 'pending' : 'failed',
        startedAt: s.startedAt,
        ...(s.error === undefined && s.prompt ? { login: s.prompt } : {}),
        ...(s.error !== undefined ? { error: s.error } : {}),
      }));
  }

  private view(r: AccountRecord): AccountView {
    const key = normUuid(r.uuid);
    return this.needsLogin.has(key)
      ? { ...r, status: 'needs-login', error: 'The saved sign-in no longer works; sign the account in again with account-add.' }
      : { ...r, status: 'ok' };
  }

  /** Finds an account by in-game name (case-insensitive) or UUID. */
  find(ref: string): AccountRecord | undefined {
    const byUuid = this.records.get(normUuid(ref));
    if (byUuid) return byUuid;
    const lower = ref.toLowerCase();
    return [...this.records.values()].find((r) => r.name.toLowerCase() === lower);
  }

  /** The account a bot may use, or an error explaining why not. */
  require(ref: string): AccountRecord {
    const rec = this.find(ref);
    if (!rec) {
      const known = [...this.records.values()].map((r) => r.name);
      throw new Error(
        `No account "${ref}".` + (known.length ? ` Accounts: ${known.join(', ')}.` : ' No accounts have been added; an admin adds them in the desktop GUI.'),
      );
    }
    if (this.needsLogin.has(normUuid(rec.uuid))) {
      throw new Error(`Account ${rec.name} ${NEEDS_LOGIN}; an admin can do that in the desktop GUI.`);
    }
    return rec;
  }

  /** mineflayer options for joining with this account; never starts an interactive sign-in. */
  botAuth(rec: AccountRecord): Record<string, unknown> {
    return {
      auth: 'microsoft',
      ...AUTH_OPTIONS,
      profilesFolder: cacheFactory(this.tokenDir(rec.uuid)),
      onMsaCode: () => {
        throw new Error(`Account ${rec.name} ${NEEDS_LOGIN}; an admin can do that in the desktop GUI.`);
      },
    };
  }

  /** Called when a bot could not join because the tokens no longer work. */
  markNeedsLogin(uuid: string): void {
    const rec = this.records.get(normUuid(uuid));
    if (!rec) return;
    this.needsLogin.add(normUuid(uuid));
    this.logger.warn(`Account ${rec.name} ${NEEDS_LOGIN}`);
  }

  /**
   * Starts a device-code sign-in and resolves with the code to enter once Microsoft hands it
   * out. Whichever account signs in is added, or, if it is already in the pool, gets fresh
   * tokens (that is how an account is signed in again). The sign-in finishes in the background;
   * list() and listSignIns() show the result. Tokens go to a staging folder first, so a failed
   * or cancelled sign-in leaves existing tokens alone.
   */
  async startLogin(): Promise<LoginPrompt> {
    const pending = [...this.signIns.values()].filter((s) => s.error === undefined);
    if (pending.length >= MAX_PENDING) throw new Error(`At most ${MAX_PENDING} sign-ins can wait for a code at once.`);
    const id = `signin-${randomBytes(4).toString('hex')}`;
    const staging = this.stagingDir(id);

    return new Promise<LoginPrompt>((resolve, reject) => {
      const entry: SignIn = { id, startedAt: Date.now(), prompt: null, flow: null, cancelled: false };
      let gotCode = false;
      const onCode = (code: DeviceCode): void => {
        entry.prompt = {
          id,
          userCode: code.user_code,
          verificationUri: code.verification_uri,
          link: `https://www.microsoft.com/link?otc=${encodeURIComponent(code.user_code)}`,
          expiresAt: Date.now() + code.expires_in * 1000,
        };
        gotCode = true;
        resolve(entry.prompt);
      };
      entry.flow = this.createFlow(id, cacheFactory(staging), onCode);
      this.signIns.set(id, entry);
      this.logger.info(`Sign-in ${id}: waiting for the code to be entered`);

      entry.flow
        .getMinecraftJavaToken({ fetchProfile: true, fetchCertificates: false })
        .then(({ profile }) => {
          if (entry.cancelled) return;
          if (!profile || profile.error || !profile.id || !profile.name) {
            throw new Error('This Microsoft account has no Minecraft: Java Edition profile.');
          }
          const key = normUuid(profile.id);
          const dest = this.tokenDir(key);
          rmSync(dest, { recursive: true, force: true });
          renameSync(staging, dest);
          const now = Date.now();
          const prev = this.records.get(key);
          this.records.set(key, { uuid: profile.id, name: profile.name, addedAt: prev?.addedAt ?? now, lastLoginAt: now });
          this.save();
          this.needsLogin.delete(key);
          this.signIns.delete(id);
          this.logger.info(`Sign-in ${id}: ${prev ? 'signed in again' : 'added'} ${profile.name}`);
        })
        .catch((e: unknown) => {
          if (entry.cancelled) return;
          const message = e instanceof Error ? e.message : String(e);
          rmSync(staging, { recursive: true, force: true });
          if (!gotCode) {
            this.signIns.delete(id);
            reject(new Error(`Could not start the sign-in: ${message}`));
          } else {
            entry.error = message;
            entry.flow = null;
            this.trimFailed();
          }
          this.logger.warn(`Sign-in ${id} failed: ${message}`);
        });
    });
  }

  private trimFailed(): void {
    const failed = [...this.signIns.values()].filter((s) => s.error !== undefined).sort((a, b) => a.startedAt - b.startedAt);
    for (const s of failed.slice(0, Math.max(0, failed.length - MAX_FAILED))) this.signIns.delete(s.id);
  }

  /**
   * Removes a sign-in (cancelling it if it still waits) by its id, or an account and its tokens
   * by name or UUID. Returns what was removed, or null.
   */
  remove(ref: string): { signIn: string } | { account: AccountRecord } | null {
    const s = this.signIns.get(ref);
    if (s) {
      s.cancelled = true;
      s.flow?.cancel();
      this.signIns.delete(ref);
      rmSync(this.stagingDir(ref), { recursive: true, force: true });
      return { signIn: ref };
    }
    const rec = this.find(ref);
    if (!rec) return null;
    const key = normUuid(rec.uuid);
    this.records.delete(key);
    this.needsLogin.delete(key);
    this.save();
    rmSync(this.tokenDir(key), { recursive: true, force: true });
    return { account: rec };
  }

  /** Stops waiting sign-ins (service shutdown). */
  shutdown(): void {
    for (const s of [...this.signIns.values()]) if (s.error === undefined) this.remove(s.id);
  }
}
