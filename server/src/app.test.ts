import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { HealthResponse, ServerMessage } from '@console/shared';
import { buildApp } from './app.js';

describe('app', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    process.env.LOG_LEVEL = 'silent';
    app = await buildApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /api/health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as HealthResponse).ok).toBe(true);
  });

  it('/ws sends a hello message', async () => {
    // The hello is sent on connect, so the listener must be attached before the socket opens.
    let received!: Promise<ServerMessage>;
    const ws = await app.injectWS('/ws', {}, {
      onInit(socket) {
        received = new Promise<ServerMessage>((resolve) =>
          socket.once('message', (data: Buffer) => resolve(JSON.parse(data.toString()) as ServerMessage)),
        );
      },
    });
    const msg = await received;
    expect(msg.type).toBe('hello');
    ws.terminate();
  });
});
