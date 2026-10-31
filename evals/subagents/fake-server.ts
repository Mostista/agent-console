/**
 * The console server wired to the FAKE CLI (server/test/fake-claude.mjs), for checking the harness plumbing without live agents.
 * Same as server/src/index.ts except for the claude executable. The fake never spawns subagents or writes files, so
 * scenario scores from this server are meaningless; only the plumbing (session, agents, ws, transcripts, reports) is exercised.
 */
import path from 'node:path';
import { buildApp } from '../../server/src/app.js';
import { config, repoRoot } from '../../server/src/config.js';
import { createRuntime, seedDefaultAgent } from '../../server/src/runtime.js';

const runtime = createRuntime({
  dataDir: config.dataDir,
  claudeExe: process.execPath,
  exePrefixArgs: [path.join(repoRoot, 'server', 'test', 'fake-claude.mjs')],
  stopGraceMs: 500,
  plainAgents: process.env.CONSOLE_PLAIN_AGENTS === '1',
  log: (m) => console.log(`[agent] ${m}`),
});
seedDefaultAgent(runtime.manager);

const app = await buildApp({
  manager: runtime.manager,
  console: runtime.console,
  hub: runtime.hub,
  sprites: runtime.sprites,
  auth: { apiPort: config.port, webPort: config.webPort },
});

const shutdown = async () => {
  await app.close();
  runtime.store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
