#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
import './stdio-guard.js';
import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseConfig, type AppConfig } from './config.js';
import { Logger } from './logger.js';
import { BotRegistry } from './bot-registry.js';
import { registerTools } from './tools.js';
import { startHttpServer } from './http-server.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { name: string; version: string };
/** AGPL-3.0 §13: users interacting over a network must be offered the source. */
const SOURCE_URL = 'https://github.com/Sparxilium-Network/ABMBT-TestDummy';

function instructions(config: AppConfig): string {
  const idle = config.idleTimeoutMs > 0 ? ` Bots idle for ${Math.round(config.idleTimeoutMs / 60_000)} min are removed.` : '';
  return (
    'Minecraft test bots for plugin development. Create a bot with bot-create (host, port, username), then use ' +
    'run-command / read-chat / wait-for-message / get-window / click-window with "bot" set to its username. ' +
    'read-chat returns server/system messages, action bar and titles, not only player chat. ' +
    `Use bot-list to see existing bots and bot-remove when done (at most ${config.maxBots} bots).${idle} ` +
    `Source code (AGPL-3.0-or-later): ${SOURCE_URL}`
  );
}

async function main(): Promise<void> {
  const config = parseConfig(process.argv.slice(2));
  const logger = new Logger(config.logLevel);
  const registry = new BotRegistry(
    {
      maxBots: config.maxBots,
      maxMessages: config.maxMessages,
      reconnectDelayMs: config.reconnectDelayMs,
      idleTimeoutMs: config.idleTimeoutMs,
    },
    logger,
  );

  const createMcpServer = (): McpServer => {
    const server = new McpServer({ name: pkg.name, version: pkg.version }, { instructions: instructions(config) });
    registerTools(server, registry);
    return server;
  };

  let shuttingDown = false;
  const shutdown = (why: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Shutting down (${why})`);
    registry.shutdown();
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  if (config.http) {
    const { host, port } = config.http;
    await startHttpServer(config.http, createMcpServer, logger);
    logger.info(`${pkg.name} ${pkg.version} MCP service listening on http://${host.includes(':') ? `[${host}]` : host}:${port}/mcp`);
  } else {
    process.stdin.on('end', () => shutdown('stdin closed'));
    process.stdin.on('close', () => shutdown('stdin closed'));
    await createMcpServer().connect(new StdioServerTransport());
    logger.info(`${pkg.name} ${pkg.version} MCP server ready`);
  }

  if (config.host) {
    registry.create({ host: config.host, port: config.port, username: config.username, version: config.version });
  }
}

process.on('uncaughtException', (err) => {
  process.stderr.write(`Uncaught exception: ${err.stack ?? err.message}\n`);
});
process.on('unhandledRejection', (reason) => {
  process.stderr.write(`Unhandled rejection: ${String(reason)}\n`);
});

main().catch((err: unknown) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
