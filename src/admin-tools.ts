// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tools on the admin channel (SSH subsystem `testdummy-admin`), for the desktop GUI.
// They never touch a bot's lastUsed time, so watching a bot does not keep it from being reclaimed.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotRegistry } from './bot-registry.js';
import { accountSummary, describeEntry } from './tools.js';
import { fail, formatEntries, formatSchema, json, ok, textOptions, typesSchema } from './tool-kit.js';

const botName = z.string().min(1).max(16).describe('Bot username.');

export function registerAdminTools(server: McpServer, registry: BotRegistry): void {
  const idle = registry.options.idleTimeoutMs;

  server.registerTool(
    'bot-list',
    {
      description: 'List all bots of this service with server, state, last activity and the time they are removed if idle.',
      inputSchema: {},
    },
    async () =>
      json({
        maxBots: registry.options.maxBots,
        idleTimeoutMinutes: idle > 0 ? Math.round(idle / 60_000) : null,
        bots: registry.list().map((e) => describeEntry(e, idle)),
      }),
  );

  server.registerTool(
    'bot-log',
    {
      description:
        'Messages a bot received (chat, system, action bar, titles, bot events), oldest first. Does not count as using the bot.',
      inputSchema: {
        bot: botName,
        sinceId: z.number().int().min(0).optional().describe('Only entries with a larger id (from lastId of the previous call).'),
        limit: z.number().int().min(1).max(500).optional().describe('Default 100.'),
        types: typesSchema,
        format: formatSchema,
      },
    },
    async ({ bot, sinceId, limit, types, format }) => {
      const entry = registry.peek(bot);
      if (!entry) return fail(new Error(`No bot named "${bot}".`));
      const { entries, lastId, truncated } = entry.log.query({ sinceId, types, limit: limit ?? 100 });
      const tail = truncated ? '\n(more entries available)' : '';
      return ok(`lastId=${lastId}\n${formatEntries(entries, false, textOptions(entry.manager.current, format))}${tail}`);
    },
  );

  server.registerTool(
    'bot-remove',
    {
      description: 'Disconnect a bot and delete it together with its message log.',
      inputSchema: { bot: botName },
    },
    async ({ bot }) => (registry.remove(bot, 'removed by an admin') ? ok(`Removed ${bot}.`) : fail(new Error(`No bot named "${bot}".`))),
  );

  const accounts = registry.options.accounts;
  const noPool = () => fail(new Error('The account pool is not set up on this service (TESTDUMMY_ACCOUNTS_DIR).'));
  const iso = (t: number) => new Date(t).toISOString();

  server.registerTool(
    'account-list',
    {
      description:
        'List the pool accounts (status ok or needs-login, in-game name, UUID, times, bots using each one) and the ' +
        'sign-ins started with account-add (pending with the code to enter, or failed with the reason). Poll this after account-add.',
      inputSchema: {},
    },
    async () => {
      if (!accounts) return noPool();
      return json({
        accounts: accounts.list().map((a) => ({
          ...accountSummary(a),
          addedAt: iso(a.addedAt),
          lastLoginAt: iso(a.lastLoginAt),
          usedBy: registry.usingAccount(a.uuid).map((e) => e.name),
        })),
        signIns: accounts.listSignIns().map((s) => ({
          ...s,
          startedAt: iso(s.startedAt),
          ...(s.login ? { login: { ...s.login, expiresAt: iso(s.login.expiresAt) } } : {}),
        })),
      });
    },
  );

  server.registerTool(
    'account-add',
    {
      description:
        'Start a Microsoft sign-in. Returns { id, userCode, verificationUri, link, expiresAt }: open the link (or ' +
        'verificationUri and enter userCode) and sign in before expiresAt with an account that owns Minecraft: Java ' +
        'Edition. That account is added, or gets fresh tokens if it is already in the pool (this is how an account in ' +
        'status needs-login is signed in again). Then poll account-list: the sign-in disappears from signIns and the ' +
        'account shows up as ok, or the sign-in shows as failed.',
      inputSchema: {},
    },
    async () => {
      if (!accounts) return noPool();
      try {
        const p = await accounts.startLogin();
        return json({ ...p, expiresAt: iso(p.expiresAt) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'account-remove',
    {
      description:
        'Delete an account (by in-game name or UUID) and its saved tokens, removing the bots that use it; or drop a ' +
        'sign-in by its id (cancelling it if it still waits for the code).',
      inputSchema: { account: z.string().min(1).max(36).describe('In-game name, UUID, or sign-in id.') },
    },
    async ({ account }) => {
      if (!accounts) return noPool();
      const rec = accounts.find(account);
      const bots = rec ? registry.usingAccount(rec.uuid).map((e) => e.name) : [];
      const removed = accounts.remove(account);
      if (!removed) return fail(new Error(`No account or sign-in "${account}".`));
      if ('signIn' in removed) return ok(`Removed sign-in ${removed.signIn}.`);
      for (const b of bots) registry.remove(b, 'its account was removed by an admin');
      return ok(`Removed account ${removed.account.name}.` + (bots.length ? ` Removed bots: ${bots.join(', ')}.` : ''));
    },
  );
}
