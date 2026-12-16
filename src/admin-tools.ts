// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tools on the admin channel (SSH subsystem `testdummy-admin`), for the desktop GUI.
// They never touch a bot's lastUsed time, so watching a bot does not keep it from being reclaimed.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotRegistry } from './bot-registry.js';
import { describeEntry } from './tools.js';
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
}
