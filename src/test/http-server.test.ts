// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { startHttpServer } from '../http-server.js';
import { Logger } from '../logger.js';

const token = 'test-token-0123456789abcdef';

test('health is public, /mcp requires the bearer token', async () => {
  const server = await startHttpServer(
    { host: '127.0.0.1', port: 0, token },
    () => new McpServer({ name: 't', version: '0' }),
    new Logger('error'),
  );
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const init = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
    });
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/other`)).status, 404);
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers, body: init })).status, 401);
    const wrong = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...headers, Authorization: 'Bearer nope' }, body: init });
    assert.equal(wrong.status, 401);
    const auth = { ...headers, Authorization: `Bearer ${token}` };
    assert.equal((await fetch(`${base}/mcp`, { headers: auth })).status, 405);
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: auth, body: '{' })).status, 400);
    const big = await fetch(`${base}/mcp`, { method: 'POST', headers: auth, body: 'a'.repeat(2 * 1024 * 1024) });
    assert.equal(big.status, 413);
    const ok = await fetch(`${base}/mcp`, { method: 'POST', headers: auth, body: init });
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /"serverInfo"/);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
