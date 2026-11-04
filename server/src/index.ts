import { buildApp } from './app.js';
import { config } from './config.js';
import { createRuntime, seedDefaultAgent } from './runtime.js';

const runtime = createRuntime({ dataDir: config.dataDir, plainAgents: process.env.CONSOLE_PLAIN_AGENTS === '1', finishClosingLine: process.env.CONSOLE_FINISH_CLOSING_LINE === '1', log: (m) => console.log(`[agent] ${m}`) });
if (seedDefaultAgent(runtime.manager)) console.log('[agent] seeded default orchestrator');
runtime.console.startTicking(); // refused-message retries and nudges (docs/autonomy-plan.md, T1)

const app = await buildApp({
  manager: runtime.manager,
  console: runtime.console,
  hub: runtime.hub,
  sprites: runtime.sprites,
  auth: { apiPort: config.port, webPort: config.webPort },
});

const shutdown = async () => {
  runtime.console.stopTicking();
  await app.close(); // stops every agent process via the onClose hook
  runtime.store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
