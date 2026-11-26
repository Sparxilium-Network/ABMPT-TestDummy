// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Logger } from './logger.js';

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_DRAIN_BYTES = 16 * 1024 * 1024;

export interface HttpOptions {
  host: string;
  port: number;
  token: string;
}

/**
 * Streamable HTTP endpoint at /mcp, stateless: every POST gets its own
 * McpServer + transport. All of them share one BotRegistry (inside
 * createMcpServer), so bots outlive the request and the client session.
 */
export function startHttpServer(
  options: HttpOptions,
  createMcpServer: () => McpServer,
  logger: Logger,
): Promise<Server> {
  const expected = digest(options.token);

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      logger.error('HTTP request failed', err);
      if (!res.headersSent) sendJson(res, 500, rpcError('Internal server error'));
      else res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];

    if (path === '/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (path !== '/mcp') {
      sendJson(res, 404, { error: 'Not found. The MCP endpoint is /mcp.' });
      return;
    }
    if (!authorized(req.headers.authorization, expected)) {
      logger.warn(`Rejected unauthenticated request from ${req.socket.remoteAddress}`);
      res.setHeader('WWW-Authenticate', 'Bearer');
      sendJson(res, 401, rpcError('Missing or invalid bearer token'));
      return;
    }
    if (req.method !== 'POST') {
      // Stateless: no standalone SSE stream (GET) and no sessions to delete (DELETE).
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, rpcError('Method not allowed'));
      return;
    }

    let raw: string;
    try {
      raw = await readBody(req);
    } catch (e) {
      if (e instanceof BodyTooLarge) {
        sendJson(res, 413, rpcError(e.message));
      } else {
        req.destroy();
      }
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch (e) {
      sendJson(res, 400, rpcError(`Invalid request body: ${(e as Error).message}`, -32700));
      return;
    }

    const mcp = createMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Constant-time comparison of the bearer token (hashing makes the lengths equal). */
function authorized(header: string | undefined, expected: Buffer): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!match) return false;
  return timingSafeEqual(digest(match[1]!.trim()), expected);
}

class BodyTooLarge extends Error {
  constructor() {
    super(`Request body larger than ${MAX_BODY_BYTES} bytes`);
  }
}

/**
 * Reads the body up to MAX_BODY_BYTES. A larger body is drained and discarded
 * so the 413 response reaches the client (closing early resets the connection);
 * beyond MAX_DRAIN_BYTES the connection is dropped. Only runs after the token check.
 */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_DRAIN_BYTES) {
        req.destroy();
        reject(new Error('request body far too large'));
      } else if (size <= MAX_BODY_BYTES) {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) reject(new BodyTooLarge());
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function rpcError(message: string, code = -32000) {
  return { jsonrpc: '2.0', error: { code, message }, id: null };
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}
