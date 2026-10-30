import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type {
  ApiErrorBody,
  HealthResponse,
  PauseAllResponse,
  SendMessageResponse,
  ServerMessage,
  TranscriptResponse,
} from '@console/shared';
import type { AgentManager } from './agent/manager.js';
import { config } from './config.js';
import { ApiError } from './errors.js';
import type { Hub } from './hub.js';
import {
  parseCreateAgent,
  parseSendMessage,
  parseTranscriptQuery,
  parseUpdateAgent,
  parseUpdateSettings,
} from './validate.js';

export interface AppDeps {
  manager: AgentManager;
  hub: Hub;
  /** Valid sprite ids, for request validation. */
  sprites: readonly string[];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { manager, hub, sprites } = deps;
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
  await app.register(websocket);
  app.addHook('onClose', async () => {
    await manager.shutdown();
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof ApiError) {
      const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
      return reply.status(err.status).send(body);
    }
    const status = typeof err.statusCode === 'number' ? err.statusCode : 500;
    if (status < 500) {
      const body: ApiErrorBody = { error: { code: 'bad_request', message: err.message } };
      return reply.status(status).send(body);
    }
    app.log.error(err);
    const body: ApiErrorBody = { error: { code: 'internal', message: 'internal server error' } };
    return reply.status(500).send(body);
  });
  app.setNotFoundHandler((req, reply) => {
    const body: ApiErrorBody = { error: { code: 'not_found', message: `no route ${req.method} ${req.url}` } };
    return reply.status(404).send(body);
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    ok: true,
    version: config.version,
    time: new Date().toISOString(),
  }));

  // ---- agents ----
  app.get('/api/agents', async () => manager.listAgents());
  app.post('/api/agents', async (req, reply) => {
    const created = manager.createAgent(parseCreateAgent(req.body, sprites));
    return reply.status(201).send(created);
  });
  // Registered before the :id routes. Stops every working, starting or queued agent.
  app.post('/api/agents/pause-all', async (): Promise<PauseAllResponse> => manager.pauseAll());
  app.get<{ Params: { id: string } }>('/api/agents/:id', async (req) => manager.getAgent(req.params.id));
  app.patch<{ Params: { id: string } }>('/api/agents/:id', async (req) =>
    manager.updateAgent(req.params.id, parseUpdateAgent(req.body, sprites)),
  );
  app.post<{ Params: { id: string } }>('/api/agents/:id/messages', async (req, reply) => {
    const text = parseSendMessage(req.body);
    const result: SendMessageResponse = manager.sendMessage(req.params.id, text);
    return reply.status(202).send(result);
  });
  app.post<{ Params: { id: string } }>('/api/agents/:id/stop', async (req) => manager.stop(req.params.id));
  app.get<{ Params: { id: string } }>('/api/agents/:id/transcript', async (req): Promise<TranscriptResponse> => {
    const { after, before, limit } = parseTranscriptQuery(req.query);
    return manager.transcript(req.params.id, after, limit, before);
  });

  // ---- settings and usage ----
  app.get('/api/settings', async () => manager.getSettings());
  app.patch('/api/settings', async (req) => manager.updateSettings(parseUpdateSettings(req.body)));
  app.get('/api/usage', async () => manager.usage());

  // ---- websocket ----
  app.get('/ws', { websocket: true }, (socket) => {
    hub.add(socket);
    socket.on('close', () => hub.remove(socket));
    socket.on('error', () => hub.remove(socket));
    const hello: ServerMessage = { type: 'hello', serverTime: new Date().toISOString(), version: config.version };
    hub.sendTo(socket, hello);
    for (const agent of manager.listAgents()) hub.sendTo(socket, { type: 'agent.updated', agent });
    hub.sendTo(socket, { type: 'usage.updated', usage: manager.usage() });
  });

  return app;
}
