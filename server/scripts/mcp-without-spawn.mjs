// Measurement helper for server/scripts/overhead.ts: the console-mcp server as it was before subagents (no `spawn` tool).
// Needs a built console-mcp (npm run build). Not used by the app.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { TOOLS, createServer } from '../../console-mcp/dist/server.js';

TOOLS.splice(
  TOOLS.findIndex((t) => t.name === 'spawn'),
  1,
);
await createServer({ agentId: 'x', baseUrl: 'http://127.0.0.1:9', token: 'x' }).connect(new StdioServerTransport());
