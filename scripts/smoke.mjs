// SPDX-License-Identifier: AGPL-3.0-or-later
// MCP smoke test: starts dist/main.js over stdio (or connects over HTTP), lists tools and runs the
// tool calls given in the CALLS env var (JSON array of [name, args]).
//
//   npm run build
//   CALLS='[["bot-status",{}],["run-command",{"command":"/help"}]]' \
//     node scripts/smoke.mjs --host 127.0.0.1 --port 25565 --username TestDummy
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// SMOKE_CMD（JSON 陣列）可以換掉啟動指令，例如測試 Docker 映像檔：
//   SMOKE_CMD='["docker","run","-i","--rm","abmbt-testdummy:dev"]'
// SMOKE_URL 改用 HTTP 連到中央服務，token 從 ABMBT_TOKEN 讀取：
//   SMOKE_URL=http://127.0.0.1:3308/mcp
const [command, ...baseArgs] = process.env.SMOKE_CMD
  ? JSON.parse(process.env.SMOKE_CMD)
  : [process.execPath, 'dist/main.js'];
const transport = process.env.SMOKE_URL
  ? new StreamableHTTPClientTransport(new URL(process.env.SMOKE_URL), {
      requestInit: { headers: { Authorization: `Bearer ${process.env.ABMBT_TOKEN ?? ''}` } },
    })
  : new StdioClientTransport({ command, args: [...baseArgs, ...process.argv.slice(2)], stderr: 'pipe' });
let stderr = '';
transport.stderr?.on('data', (d) => (stderr += d));

const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);

const { tools } = await client.listTools();
console.log('TOOLS', tools.map((t) => t.name).join(', '));
console.log('INSTRUCTIONS', client.getInstructions());

for (const [name, args] of JSON.parse(process.env.CALLS ?? '[]')) {
  // Longer than the SDK's 60 s default so long waits (wait-for-message up to 120 s) can finish.
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
  console.log(`--- ${name} ${JSON.stringify(args)} isError=${Boolean(r.isError)}`);
  console.log(r.content.map((c) => c.text).join('\n'));
}

await client.close();
if (stderr) console.log('--- stderr (tail)\n' + stderr.split('\n').slice(-10).join('\n'));
