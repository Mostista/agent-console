#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

// stdout is the MCP channel: log to stderr only.
await createServer().connect(new StdioServerTransport());
console.error('console-mcp: ready (no tools)');
