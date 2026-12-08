// SPDX-License-Identifier: AGPL-3.0-or-later
// MCP smoke test against a running service: connects over Streamable HTTP,
// lists tools and runs the tool calls given in the CALLS env var
// (JSON array of [name, args]).
//
//   export ABMPT_TESTDUMMY_TOKEN=$(sudo cat deploy/secrets/token)
//   CALLS='[["bot-list",{}]]' node scripts/smoke.mjs [http://127.0.0.1:3400/mcp]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = new URL(process.argv[2] ?? process.env.SMOKE_URL ?? 'http://127.0.0.1:3400/mcp');
const transport = new StreamableHTTPClientTransport(url, {
  requestInit: { headers: { Authorization: `Bearer ${process.env.ABMPT_TESTDUMMY_TOKEN ?? ''}` } },
});

const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);

const { tools } = await client.listTools();
console.log('TOOLS', tools.map((t) => t.name).join(', '));
if (process.env.SMOKE_VERBOSE) console.log('INSTRUCTIONS', client.getInstructions());

for (const [name, args] of JSON.parse(process.env.CALLS ?? '[]')) {
  // Longer than the SDK's 60 s default so long waits (wait-for-message up to 120 s) can finish.
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
  console.log(`--- ${name} ${JSON.stringify(args)} isError=${Boolean(r.isError)}`);
  console.log(r.content.map((c) => c.text).join('\n'));
}

await client.close();
