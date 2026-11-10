import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type {
  ApiErrorBody,
  HealthResponse,
  PauseAllResponse,
  ResolveInboxResponse,
  CreateAgentResponse,
  ExternalTokenResponse,
  ResumeResponse,
  SendMessageResponse,
  ServerMessage,
  SessionResponse,
  TranscriptResponse,
} from '@console/shared';
import { USER_SECRET_HEADER } from '@console/shared';
import type { AgentManager } from './agent/manager.js';
import type { ConsoleService } from './console/service.js';
import { UserAuth, type UserAuthOptions } from './auth.js';
import { config } from './config.js';
import { ApiError } from './errors.js';
import type { Hub } from './hub.js';
import { registerAgentActions } from './routes/agent-actions.js';
import { registerGraphRoutes } from './routes/graph.js';
import { registerFileRoutes, type OpenCommand } from './routes/files.js';
import {
  parseInboxQuery,
  parseResolve,
  parseCreateAgent,
  parseUserMessage,
  parseTranscriptQuery,
  parseUpdateAgent,
  parseUpdateSettings,
} from './validate.js';

const MESSAGE_BODY_LIMIT = 48 * 1024 * 1024;

export interface AppDeps {
  /** Starts the process behind POST /api/open (tests replace it so nothing real opens). */
  launchOpen?: (command: OpenCommand) => Promise<void>;
  manager: AgentManager;
  console: ConsoleService;
  hub: Hub;
  /** Valid sprite ids, for request validation. */
  sprites: readonly string[];
  /** Ports and secret for the user-side API checks. Default: this server's and the web app's configured ports, random secret. */
  auth?: UserAuthOptions;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { manager, hub, sprites, console: consoleSvc } = deps;
  const auth = new UserAuth(deps.auth ?? { apiPort: config.port, webPort: config.webPort });
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      // GET /api/file carries the session secret in `s` (an <img> cannot send headers): keep it out of the logs.
      serializers: {
        req: (req: { method?: string; url?: string; host?: string; remoteAddress?: string; remotePort?: number }) => ({
          method: req.method,
          url: req.url?.replace(/([?&]s=)[^&]*/, '$1[hidden]'),
          host: req.host,
          remoteAddress: req.remoteAddress,
          remotePort: req.remotePort,
        }),
      },
    },
  });
  await app.register(websocket);
  app.addHook('onClose', async () => {
    await manager.shutdown();
  });

  // Everything except /api/console (the agents' own, token-checked tools) is the user's side. A request must be addressed to
  // this server or the web app on loopback, must come from the web app's origin when the browser says where it comes from, and
  // a change (anything but GET) must carry the per-run secret that only the web app can fetch. See auth.ts.
  app.addHook('onRequest', async (req) => {
    if (!auth.hostAllowed(req.headers.host)) throw new ApiError(403, 'bad_host', 'this server only answers requests addressed to localhost');
    const origin = req.headers.origin;
    if (origin !== undefined && !auth.originAllowed(origin)) throw new ApiError(403, 'bad_origin', 'requests from other web pages are not allowed');
    const route = req.routeOptions?.url ?? '';
    if (route.startsWith('/api/console/')) return; // agent tools: checked by their own token hook
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (!auth.secretOk(req.headers[USER_SECRET_HEADER])) throw new ApiError(401, 'bad_secret', 'missing or wrong console secret (reload the page)');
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

  // The web app asks for the secret once per page load. Only answered when the request is addressed to the web app's own
  // host (the Vite proxy forwards that Host) and a browser says it is same-origin.
  app.get('/api/session', async (req, reply): Promise<SessionResponse> => {
    const fetchSite = req.headers['sec-fetch-site'];
    if (!auth.webHostAllowed(req.headers.host) || (typeof fetchSite === 'string' && fetchSite !== 'same-origin')) {
      throw new ApiError(403, 'bad_origin', 'the session secret is only given to the web app');
    }
    void reply.header('cache-control', 'no-store');
    return { secret: auth.secret };
  });

  // ---- agents ----
  app.get('/api/agents', async () => manager.listAgents());
  app.post('/api/agents', async (req, reply) => {
    const created: CreateAgentResponse = manager.createAgent(parseCreateAgent(req.body, sprites));
    // An external agent has no process to read its token from a config file: the operator gets it here (and from GET .../token).
    if (created.config.external) created.token = manager.externalToken(created.config.id);
    return reply.status(201).send(created);
  });
  // The secret is checked here because the onRequest hook only guards changes (this GET hands out a credential).
  app.get<{ Params: { id: string } }>('/api/agents/:id/token', async (req): Promise<ExternalTokenResponse> => {
    if (!auth.secretOk(req.headers[USER_SECRET_HEADER])) throw new ApiError(401, 'bad_secret', 'missing or wrong console secret');
    return { agentId: req.params.id, token: manager.externalToken(req.params.id) };
  });
  // Registered before the :id routes. Stops every working, starting or queued agent.
  app.post('/api/agents/pause-all', async (): Promise<PauseAllResponse> => manager.pauseAll());
  // Ends a pause-all without sending a message: messages agents sent meanwhile are delivered.
  app.post('/api/agents/resume', async (): Promise<ResumeResponse> => ({ released: manager.resumeAll() }));
  app.get<{ Params: { id: string } }>('/api/agents/:id', async (req) => manager.getAgent(req.params.id));
  app.patch<{ Params: { id: string } }>('/api/agents/:id', async (req) =>
    manager.updateAgent(req.params.id, parseUpdateAgent(req.body, sprites)),
  );
  // Images ride along as base64 (up to 6 x 5 MB), so this route takes a bigger body than the 1 MB default.
  app.post<{ Params: { id: string } }>('/api/agents/:id/messages', { bodyLimit: MESSAGE_BODY_LIMIT }, async (req, reply) => {
    const { text, images } = parseUserMessage(req.body);
    const result: SendMessageResponse = manager.sendMessage(req.params.id, text, { images });
    consoleSvc.noteUserMessage(req.params.id);
    return reply.status(202).send(result);
  });
  app.post<{ Params: { id: string } }>('/api/agents/:id/stop', async (req) => {
    manager.refuseIfExternal(req.params.id, 'stopped');
    return manager.stop(req.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/agents/:id/transcript', async (req): Promise<TranscriptResponse> => {
    const { after, before, limit } = parseTranscriptQuery(req.query);
    return manager.transcript(req.params.id, after, limit, before);
  });

  await registerAgentActions(app, { manager, console: consoleSvc, sprites });
  await registerGraphRoutes(app, { manager });
  await registerFileRoutes(app, { manager, auth, launch: deps.launchOpen });

  // ---- inbox ----
  app.get('/api/inbox', async (req) => {
    const q = parseInboxQuery(req.query);
    return q.snapshot ? consoleSvc.snapshot() : consoleSvc.list(q);
  });
  app.post<{ Params: { id: string } }>('/api/inbox/:id/resolve', async (req): Promise<ResolveInboxResponse> => {
    const { decision, comment, answer } = parseResolve(req.body);
    return { item: consoleSvc.resolve(req.params.id, decision, comment, answer) };
  });
  // Tries again to hand an accepted or vetoed answer to the agent after a failed delivery.
  app.post<{ Params: { id: string } }>('/api/inbox/:id/retry-delivery', async (req): Promise<ResolveInboxResponse> => ({
    item: consoleSvc.retryDelivery(req.params.id),
  }));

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

    tools.post('/api/console/board', async (req) => ({ text: consoleSvc.board(who(req), body(req)) }));
    tools.post('/api/console/milestones', async (req) => ({ text: consoleSvc.milestones(who(req), body(req)) }));
    tools.post('/api/console/request', async (req) => ({ text: consoleSvc.request(who(req), body(req)) }));
    tools.post('/api/console/message', async (req) => ({ text: consoleSvc.message(who(req), body(req)) }));
    // spawn answers with a promise when a check or an outline runs first (settings redFirstCheck, repoDigest): without the await the reply was `{ text: {} }`
    tools.post('/api/console/spawn', async (req) => ({ text: await consoleSvc.spawn(who(req), body(req)) }));
    tools.post('/api/console/team', async (req) => ({ text: await consoleSvc.team(who(req), body(req)) }));
    tools.post('/api/console/finish', async (req) => ({ text: await consoleSvc.finish(who(req), body(req)) }));
    tools.get<{ Querystring: { waitMs?: string } }>('/api/console/pending', async (req, reply) => {
      let gone = false;
      reply.raw.once('close', () => (gone = true)); // the caller hung up: its messages stay queued
      return consoleSvc.pending(who(req), Number(req.query.waitMs) || 0, () => gone);
    });
    tools.post('/api/console/say', async (req) => ({ text: consoleSvc.say(who(req), body(req)) }));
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
    // One message with everything the page draws from (the page applies it in a single store update). Pending inbox items and the
    // last handled ones only: the history can be long. Live changes after this still come as one message each.
    const agents = manager.listAgents();
    hub.sendTo(socket, {
      type: 'snapshot',
      agents,
      order: agents.map((a) => a.config.id),
      inbox: consoleSvc.snapshot(),
      settings: manager.getSettings(),
      usage: manager.usage(),
    });
  });

  return app;
}
