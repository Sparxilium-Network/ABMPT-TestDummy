#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
import './stdio-guard.js';
import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseConfig } from './config.js';
import { Logger } from './logger.js';
import { MessageLog } from './message-log.js';
import { BotManager } from './bot-manager.js';
import { registerTools } from './tools.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { name: string; version: string };

async function main(): Promise<void> {
  const config = parseConfig(process.argv.slice(2));
  const logger = new Logger(config.logLevel);
  const log = new MessageLog(config.maxMessages);
  const manager = new BotManager(config, log, logger);

  const server = new McpServer({ name: pkg.name, version: pkg.version });
  registerTools(server, manager, log);

  let shuttingDown = false;
  const shutdown = (why: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Shutting down (${why})`);
    manager.shutdown();
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.stdin.on('end', () => shutdown('stdin closed'));
  process.stdin.on('close', () => shutdown('stdin closed'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await server.connect(new StdioServerTransport());
  logger.info(`${pkg.name} ${pkg.version} MCP server ready`);
  manager.connect();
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
