import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from './app.js';
import { config } from './config.js';
import { createRuntime, seedDefaultAgent } from './runtime.js';

// `--serve-web` (npm start): the built web app is served by this server, so the console runs on one port. The page's origin is
// then the API port, which therefore also counts as the web port for the session secret and the Origin check.
const serveWeb = process.argv.includes('--serve-web');
if (serveWeb && !fs.existsSync(path.join(config.webDist, 'index.html'))) {
  console.error('web/dist is missing: run npm run build');
  process.exit(1);
}

const runtime = createRuntime({ dataDir: config.dataDir, log: (m) => console.log(`[agent] ${m}`) });
if (seedDefaultAgent(runtime.manager)) console.log('[agent] seeded default orchestrator');
runtime.console.startTicking(); // the timed work: stalls, idle workers, report batches, the usage limit, retries, stale-question nudges

const app = await buildApp({
  manager: runtime.manager,
  console: runtime.console,
  hub: runtime.hub,
  sprites: runtime.sprites,
  auth: { apiPort: config.port, webPort: serveWeb ? config.port : config.webPort },
  webRoot: serveWeb ? config.webDist : undefined,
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
if (serveWeb) console.log(`[console] open http://${config.host}:${config.port}/`);
