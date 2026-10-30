import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type {
  ApiErrorBody,
  HealthResponse,
  PauseAllResponse,
  ResolveInboxResponse,
  SendMessageResponse,
  ServerMessage,
  TranscriptResponse,
} from '@console/shared';
import type { AgentManager } from './agent/manager.js';
import type { ConsoleService } from './console/service.js';
import { config } from './config.js';
import { ApiError } from './errors.js';
import type { Hub } from './hub.js';
import { registerAgentActions } from './routes/agent-actions.js';
import {
  parseInboxQuery,
  parseResolve,
  parseCreateAgent,
  parseSendMessage,
  parseTranscriptQuery,
  parseUpdateAgent,
  parseUpdateSettings,
} from './validate.js';

export interface AppDeps {
  manager: AgentManager;
  console: ConsoleService;
  hub: Hub;
  /** Valid sprite ids, for request validation. */
  sprites: readonly string[];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { manager, hub, sprites, console: consoleSvc } = deps;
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
    consoleSvc.noteUserMessage(req.params.id);
    return reply.status(202).send(result);
  });
  app.post<{ Params: { id: string } }>('/api/agents/:id/stop', async (req) => manager.stop(req.params.id));
  app.get<{ Params: { id: string } }>('/api/agents/:id/transcript', async (req): Promise<TranscriptResponse> => {
    const { after, before, limit } = parseTranscriptQuery(req.query);
    return manager.transcript(req.params.id, after, limit, before);
  });

  await registerAgentActions(app, { manager, console: consoleSvc, sprites });

  // ---- inbox ----
  app.get('/api/inbox', async (req) => consoleSvc.list(parseInboxQuery(req.query)));
  app.post<{ Params: { id: string } }>('/api/inbox/:id/resolve', async (req): Promise<ResolveInboxResponse> => {
    const { decision, comment } = parseResolve(req.body);
    return { item: consoleSvc.resolve(req.params.id, decision, comment) };
  });

  // ---- console-mcp: the agents' tools. Every call carries the agent's id and its secret token. ----
  await app.register(async (tools) => {
    tools.addHook('preHandler', async (req) => {
      const id = req.headers['x-agent-id'];
      const token = req.headers['x-agent-token'];
      if (!consoleSvc.authenticate(typeof id === 'string' ? id : undefined, typeof token === 'string' ? token : undefined)) {
        throw new ApiError(401, 'unauthorized', 'bad agent id or token');
      }
    });
    const who = (req: { headers: Record<string, unknown> }): string => String(req.headers['x-agent-id']);
    const body = (req: { body: unknown }): Record<string, unknown> => (typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {});

    tools.post('/api/console/milestones', async (req) => ({ text: consoleSvc.milestones(who(req), body(req)) }));
    tools.post('/api/console/request', async (req) => ({ text: consoleSvc.request(who(req), body(req)) }));
    tools.post('/api/console/message', async (req) => ({ text: consoleSvc.message(who(req), body(req)) }));
    tools.post('/api/console/handoff-note', async (req) => ({ text: consoleSvc.handoffNote(who(req), body(req).text) }));
    tools.post('/api/console/approve', async (req) => consoleSvc.approveStart(who(req), body(req)));
    tools.get<{ Params: { id: string }; Querystring: { waitMs?: string } }>('/api/console/approve/:id', async (req) => {
      const result = await consoleSvc.approveWait(who(req), req.params.id, Number(req.query.waitMs) || 25_000);
      return result === null ? { done: false } : { done: true, result };
    });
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
    for (const item of consoleSvc.list()) hub.sendTo(socket, { type: 'inbox.updated', item });
    hub.sendTo(socket, { type: 'usage.updated', usage: manager.usage() });
  });

  return app;
}
