import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type { HealthResponse, ServerMessage } from '@console/shared';
import { config } from './config.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
  await app.register(websocket);

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    ok: true,
    version: config.version,
    time: new Date().toISOString(),
  }));

  app.get('/ws', { websocket: true }, (socket) => {
    const hello: ServerMessage = {
      type: 'hello',
      serverTime: new Date().toISOString(),
      version: config.version,
    };
    socket.send(JSON.stringify(hello));
  });

  return app;
}
