import path from 'node:path';
import { buildApp } from './app.js';
import { config } from './config.js';
import { Store } from './store.js';

const store = new Store(path.join(config.dataDir, 'console.db'));
const app = await buildApp();

const shutdown = async () => {
  await app.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
app.log.info(`database: ${path.join(config.dataDir, 'console.db')}`);
