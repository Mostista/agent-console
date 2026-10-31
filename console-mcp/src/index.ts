#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

// stdout is the MCP channel: log to stderr only. The server passes AGENT_ID, CONSOLE_URL and AGENT_TOKEN in the environment.
const { AGENT_ID, CONSOLE_URL, AGENT_TOKEN, CONSOLE_APPROVE, CONSOLE_SUBAGENT } = process.env;
if (!AGENT_ID || !CONSOLE_URL || !AGENT_TOKEN) {
  console.error('console-mcp: AGENT_ID, CONSOLE_URL and AGENT_TOKEN must be set');
  process.exit(1);
}

await createServer({ agentId: AGENT_ID, baseUrl: CONSOLE_URL, token: AGENT_TOKEN, includeApprove: CONSOLE_APPROVE === '1', subagent: CONSOLE_SUBAGENT === '1' }).connect(new StdioServerTransport());
console.error('console-mcp: ready');
