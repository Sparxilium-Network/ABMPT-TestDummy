// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tools on the admin channel (SSH subsystem `testdummy-admin`), for the desktop GUI.
// They never touch a bot's lastUsed time, so watching a bot does not keep it from being reclaimed.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotRegistry } from './bot-registry.js';
import { accountSummary, describeEntry } from './tools.js';
import { ALIAS_RE } from './accounts.js';
import { fail, formatEntries, formatSchema, json, ok, textOptions, typesSchema } from './tool-kit.js';

const botName = z.string().min(1).max(16).describe('Bot username.');
const alias = z.string().regex(ALIAS_RE).describe('Account alias: 1-32 chars of [a-z0-9_-], starting with a letter or digit.');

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

  server.registerTool(
    'account-list',
    {
      description:
        'List the pool accounts with status (ok, pending, failed, needs-login), in-game name, UUID, last sign-in, the bots ' +
        'using each one and, while a sign-in is pending, the code to enter. Poll this after account-add or account-login.',
      inputSchema: {},
    },
    async () => {
      if (!accounts) return noPool();
      return json({
        accounts: accounts.list(true).map((a) => ({
          ...accountSummary(a),
          ...(a.addedAt ? { addedAt: new Date(a.addedAt).toISOString(), lastLoginAt: new Date(a.lastLoginAt!).toISOString() } : {}),
          ...(a.login ? { login: { ...a.login, expiresAt: new Date(a.login.expiresAt).toISOString() } } : {}),
          usedBy: registry.usingAccount(a.alias).map((e) => e.name),
        })),
      });
    },
  );

  const startLogin = (relogin: boolean) => async ({ alias: name }: { alias: string }) => {
    if (!accounts) return noPool();
    try {
      const p = await accounts.startLogin(name, relogin);
      return json({ ...p, expiresAt: new Date(p.expiresAt).toISOString() });
    } catch (e) {
      return fail(e);
    }
  };

  server.registerTool(
    'account-add',
    {
      description:
        'Add a Microsoft account under a new alias. Returns a code and a link: open the link (or verificationUri and ' +
        'enter userCode) and sign in with the account before expiresAt. The account must own Minecraft: Java Edition. ' +
        'Then poll account-list until the status is ok or failed.',
      inputSchema: { alias },
    },
    startLogin(false),
  );

  server.registerTool(
    'account-login',
    {
      description:
        'Sign an existing account in again (status needs-login or failed). Same result as account-add; the old tokens ' +
        'are kept until the new sign-in succeeds.',
      inputSchema: { alias },
    },
    startLogin(true),
  );

  server.registerTool(
    'account-remove',
    {
      description: 'Delete an account and its saved tokens, or cancel its pending sign-in. Bots using it are removed too.',
      inputSchema: { alias },
    },
    async ({ alias: name }) => {
      if (!accounts) return noPool();
      const bots = registry.usingAccount(name).map((e) => e.name);
      for (const b of bots) registry.remove(b, 'its account was removed by an admin');
      if (!accounts.remove(name)) return fail(new Error(`No account "${name}".`));
      return ok(`Removed account ${name}.` + (bots.length ? ` Removed bots: ${bots.join(', ')}.` : ''));
    },
  );
}
