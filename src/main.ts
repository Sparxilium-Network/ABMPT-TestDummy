#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseConfig, type AppConfig } from './config.js';
import { loadPatchPlugins } from './patches.js';
import { Logger } from './logger.js';
import { BotRegistry } from './bot-registry.js';
import { registerTools } from './tools.js';
import { startHttpServer } from './http-server.js';
import { startAdminSsh, type AdminSshServer } from './admin-ssh.js';
import { registerAdminTools } from './admin-tools.js';
import { AccountStore } from './accounts.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { name: string; version: string };
/** AGPL-3.0 §13: users interacting over a network must be offered the source. */
const SOURCE_URL = 'https://github.com/Sparxilium-Network/ABMPT-TestDummy';

function instructions(config: AppConfig): string {
  const idle = config.idleTimeoutMs > 0 ? ` Bots idle for ${Math.round(config.idleTimeoutMs / 60_000)} min are removed.` : '';
  return (
    'Shared Minecraft test bots for plugin development. Create a bot with bot-create (host, port, username), then use ' +
    'run-command / read-chat / wait-for-message / get-window / click-window with "bot" set to its username. ' +
    'read-chat returns server/system messages, action bar and titles, not only player chat. ' +
    'All clients of this service share the same bots, so pick distinctive names. ' +
    `Use bot-list to see existing bots and bot-remove when done (at most ${config.maxBots} bots).${idle} ` +
    (config.accountsDir ? 'To join with a Microsoft account (online-mode servers), pick one from account-list and pass it as "account" to bot-create. ' : '') +
    `Source code (AGPL-3.0-or-later): ${SOURCE_URL}`
  );
}

async function main(): Promise<void> {
  const config = parseConfig(process.argv.slice(2));
  const logger = new Logger(config.logLevel);
  const accounts = config.accountsDir ? new AccountStore(config.accountsDir, logger.child('accounts')) : undefined;
  if (accounts) logger.info(`Account pool in ${config.accountsDir} (${accounts.list().length} account(s))`);
  const registry = new BotRegistry(
    {
      maxBots: config.maxBots,
      maxMessages: config.maxMessages,
      reconnectDelayMs: config.reconnectDelayMs,
      idleTimeoutMs: config.idleTimeoutMs,
      plugins: loadPatchPlugins(config.patches, logger),
      ...(accounts ? { accounts } : {}),
    },
    logger,
  );

  const createMcpServer = (): McpServer => {
    const server = new McpServer({ name: 'ABMPT-TestDummy', title: 'ABMPT-TestDummy', version: pkg.version }, { instructions: instructions(config) });
    registerTools(server, registry);
    return server;
  };

  const server = await startHttpServer({ ...config.listen, token: config.token }, createMcpServer, logger);
  const { host, port } = config.listen;
  logger.info(`ABMPT-TestDummy ${pkg.version} listening on http://${host.includes(':') ? `[${host}]` : host}:${port}/mcp`);

  let adminSsh: AdminSshServer | null = null;
  if (config.adminSsh) {
    const createAdminMcpServer = (): McpServer => {
      const admin = new McpServer(
        { name: 'ABMPT-TestDummy', title: 'ABMPT-TestDummy (admin)', version: pkg.version },
        { instructions: 'Admin channel of ABMPT-TestDummy for the desktop GUI: watch and remove bots, manage the account pool.' },
      );
      registerAdminTools(admin, registry);
      return admin;
    };
    adminSsh = await startAdminSsh(config.adminSsh, createAdminMcpServer, logger);
    if (adminSsh) {
      logger.info(`Admin SSH listening on ${config.adminSsh.host}:${config.adminSsh.port}, host key ${adminSsh.fingerprint}`);
    }
  }

  let shuttingDown = false;
  const shutdown = (why: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Shutting down (${why})`);
    registry.shutdown();
    accounts?.shutdown();
    server.close();
    server.closeAllConnections();
    adminSsh?.close();
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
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
