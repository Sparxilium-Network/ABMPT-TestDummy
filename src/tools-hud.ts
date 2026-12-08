// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotRegistry } from './bot-registry.js';
import { SLOT_BELOW_NAME, SLOT_LIST } from './hud.js';
import { botSchema, fail, formatSchema, json, render } from './tool-kit.js';

/** mineflayer's display name when the server did not set one: {text:'', extra:[{text:name}]}. */
function isDefaultDisplayName(json: unknown, username: string): boolean {
  if (!json || typeof json !== 'object') return true;
  const j = json as { text?: unknown; extra?: unknown };
  return j.text === '' && Array.isArray(j.extra) && j.extra.length === 1 &&
    (j.extra[0] as { text?: unknown })?.text === username && Object.keys(j.extra[0] as object).length === 1;
}

export function registerHudTools(server: McpServer, registry: BotRegistry): void {
  server.registerTool(
    'get-hud',
    {
      description:
        'What the player sees on screen besides chat: the sidebar scoreboard (lines sorted and cut to 15 like the ' +
        'client, with team prefixes/suffixes and per-line display names), boss bars, the tab list header/footer and ' +
        'players (tab name, ping, game mode, list objective score), and below-name scores. Action bar and titles ' +
        'are in read-chat.',
      inputSchema: {
        bot: botSchema,
        players: z.boolean().optional().describe('Include the tab list players. Default true.'),
        format: formatSchema,
      },
    },
    async ({ bot: botName, players, format }) => {
      try {
        const { manager } = registry.get(botName);
        const bot = await manager.waitOnline();
        const hud = manager.hud;
        if (!hud) throw new Error('No HUD state for this connection.');
        const text = (v: unknown) => render(bot, v, format);

        const side = hud.sidebar(bot.username);
        const sidebar = side
          ? {
              objective: side.objective,
              title: text(side.title),
              lines: side.lines.map((l) => ({
                text: text(l.text),
                ...(l.number !== undefined ? { number: text(l.number) } : {}),
                value: l.value,
                owner: l.owner,
              })),
            }
          : null;

        const list = hud.scoresIn(SLOT_LIST);
        const below = hud.scoresIn(SLOT_BELOW_NAME);
        const tabPlayers = players === false
          ? undefined
          : Object.values(bot.players)
              .filter((p) => (p as { listed?: boolean }).listed !== false)
              .sort((a, b) => a.username.localeCompare(b.username))
              .map((p) => {
                const display = p.displayName?.json;
                const team = hud.teamView(p.username);
                const score = list?.scores.get(p.username);
                return {
                  name: p.username,
                  tabName: text(isDefaultDisplayName(display, p.username) ? hud.decorated(p.username) : p.displayName),
                  ...(team
                    ? {
                        team: {
                          ...(team.prefix !== undefined ? { prefix: text(team.prefix) } : {}),
                          ...(team.suffix !== undefined ? { suffix: text(team.suffix) } : {}),
                          ...(team.color ? { color: team.color } : {}),
                        },
                      }
                    : {}),
                  ping: p.ping,
                  gameMode: p.gamemode,
                  ...(score ? { listScore: score.number !== undefined ? text(score.number) : score.value } : {}),
                };
              });

        return json({
          sidebar,
          bossBars: hud.bossBarList().map((b) => ({ ...b, title: text(b.title) })),
          tablist: {
            header: text(hud.header),
            footer: text(hud.footer),
            ...(list ? { listObjective: { objective: list.objective, title: text(list.title) } } : {}),
            ...(tabPlayers ? { players: tabPlayers } : {}),
          },
          belowName: below
            ? {
                objective: below.objective,
                title: text(below.title),
                scores: Object.fromEntries(
                  [...below.scores].map(([owner, s]) => [owner, s.number !== undefined ? text(s.number) : s.value]),
                ),
              }
            : null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
