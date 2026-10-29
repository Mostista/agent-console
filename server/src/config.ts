import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SERVER_HOST, SERVER_PORT } from '@console/shared';

/** Repo root: server/src (tsx) and server/dist (built) are both two levels below it. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const config = {
  /** Loopback only. Never bind to 0.0.0.0. */
  host: SERVER_HOST,
  port: SERVER_PORT,
  version: '0.0.0',
  dataDir: process.env.CONSOLE_DATA_DIR ?? path.join(repoRoot, 'data'),
} as const;
