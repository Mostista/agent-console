import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

/**
 * Skeleton of the agents' only link to the dashboard (BUILD-PLAN 2.2).
 * Phase 0: no tools yet. Keep names and schemas terse when adding them.
 */
export function createServer(): Server {
  const server = new Server({ name: 'console', version: '0.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  return server;
}
