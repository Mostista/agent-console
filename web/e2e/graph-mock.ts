/**
 * A mocked console server for graph screens (phase 4), so the graph can be tested without live claude runs and before the
 * real server routes exist. It answers the few routes the page boots with, keeps agent positions (PATCH, reset), serves
 * agent-to-agent messages, and pushes websocket frames on demand.
 *
 *   CONSOLE_PORT=4912 npx tsx web/e2e/graph-mock.ts            (then vite with CONSOLE_PORT=4912 CONSOLE_WEB_PORT=5912)
 *
 * Control routes (no secret, mock only):
 *   POST /mock/scenario  { name: 'one' | 'three' | 'team' | 'nested' | 'long' }  replaces all agents (reload the page afterwards)
 *   POST /mock/message   { from, to, text }   stores it and pushes an `agent.message` frame
 *   POST /mock/state     { id, state, error? }  changes an agent's state and pushes `agent.updated`
 *   POST /mock/inbox     { agentId, blocking }  adds a pending request and pushes `inbox.updated`
 *   GET  /mock/agents    the current agents (by name, with ids and positions)
 */
import http from 'node:http';
import type { AgentSummary, AgentMessageRecord, InboxItem } from '@console/shared';

const PORT = Number(process.env.CONSOLE_PORT ?? 4912);
if (PORT === 4318 || PORT === 5173) throw new Error('the graph mock must not use the dev ports');

const NOW = new Date().toISOString();
let agents: AgentSummary[] = [];
let messages: AgentMessageRecord[] = [];
let inbox: InboxItem[] = [];
let seq = 0;

function agent(id: string, name: string, o: { reportsTo?: string | null; sprite?: string; state?: AgentSummary['status']['state']; role?: 'orchestrator' | 'worker'; board?: boolean } = {}): AgentSummary {
  return {
    config: {
      id,
      name,
      role: o.role ?? 'worker',
      customRole: null,
      model: 'claude-haiku-5-5',
      effort: 'low',
      fallbackModel: null,
      fastMode: false,
      mode: 'lean',
      handoffThreshold: 200000,
      reportsTo: o.reportsTo ?? null,
      sprite: o.sprite ?? 'knight',
      cwd: null,
      systemPrompt: '',
      position: null,
    },
    status: {
      agentId: id,
      state: o.state ?? 'waiting',
      generation: 1,
      sessionId: null,
      contextTokens: 12400,
      contextWindow: 200000,
      handoffThreshold: 200000,
      tokensUsedTotal: 84000,
      tokensThisGen: 84000,
      costUsd: 0,
      fastMode: null,
      queued: 0,
      paused: false,
      board: o.board
        ? { items: [{ id: 'b1', title: 'Read brief', status: 'done' }, { id: 'b2', title: 'Write code', status: 'doing', owner: name }, { id: 'b3', title: 'Run tests', status: 'blocked', note: 'no fixture yet' }], next: 4 }
        : null,
      error: null,
      updatedAt: NOW,
    } as AgentSummary['status'],
  };
}

const SPRITES = ['knight', 'squire', 'villager', 'monk', 'barbarian', 'viking', 'sorceress', 'ranger', 'hermit', 'ogre'];

function build(name: string): AgentSummary[] {
  switch (name) {
    case 'one':
      return [agent('a1', 'solo', { sprite: 'wizard', role: 'orchestrator' })];
    case 'three':
      return [agent('a1', 'writer', { sprite: 'monk' }), agent('a2', 'tester', { sprite: 'squire', state: 'working' }), agent('a3', 'reviewer', { sprite: 'sage' })];
    case 'team': {
      const out = [agent('boss', 'orchestrator', { sprite: 'wizard', role: 'orchestrator', state: 'working', board: true })];
      ['scraper', 'parser', 'tester', 'writer', 'linter', 'builder'].forEach((n, i) =>
        out.push(agent(`w${i + 1}`, n, { reportsTo: 'boss', sprite: SPRITES[i], state: i % 3 === 0 ? 'working' : 'waiting' })),
      );
      out.push(agent('x1', 'scout', { sprite: 'ranger' }), agent('x2', 'helper', { sprite: 'villager' }));
      return out;
    }
    case 'nested': {
      const out = [agent('top', 'director', { sprite: 'wizard', role: 'orchestrator' })];
      out.push(agent('lead', 'backend lead', { reportsTo: 'top', sprite: 'paladin', role: 'orchestrator', state: 'working' }));
      ['api', 'db', 'queue'].forEach((n, i) => out.push(agent(`b${i + 1}`, n, { reportsTo: 'lead', sprite: SPRITES[i + 2] })));
      out.push(agent('solo', 'docs', { reportsTo: 'top', sprite: 'monk' }));
      out.push(agent('lead2', 'ops lead', { sprite: 'sage', role: 'orchestrator' }));
      out.push(agent('o1', 'deployer', { reportsTo: 'lead2', sprite: 'viking' }), agent('o2', 'monitor', { reportsTo: 'lead2', sprite: 'bat', state: 'error' }));
      out.push(agent('x1', 'scout', { sprite: 'ranger' }));
      return out;
    }
    case 'long':
      return [
        agent('l1', 'research-assistant-for-literature-review', { sprite: 'sage', role: 'orchestrator' }),
        agent('l2', 'a-very-long-worker-name-that-keeps-going-and-going', { reportsTo: 'l1', sprite: 'monk' }),
        agent('l3', 'short', { reportsTo: 'l1', sprite: 'squire' }),
      ];
    default:
      return [];
  }
}

agents = build('team');

const sockets = new Set<{ send(data: string): void }>();
const push = (frame: unknown) => {
  for (const s of sockets) s.send(JSON.stringify(frame));
};

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

const server = http.createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    const m = req.method ?? 'GET';
    if (p === '/api/session') return json(res, 200, { secret: 'mock-secret' });
    if (p === '/api/agents' && m === 'GET') return json(res, 200, agents);
    if (p === '/api/settings') return json(res, 200, { permissionMode: 'manual', messagePolicy: 'anyone', workspaceDir: 'C:/tmp/work', maxConcurrentAgents: 4 });
    if (p === '/api/usage') return json(res, 200, { pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null }, perAgent: [] });
    if (p === '/api/inbox') return json(res, 200, inbox);
    if (p === '/api/agents/positions/reset' && m === 'POST') {
      if (req.headers['x-console-secret'] !== 'mock-secret') return json(res, 401, { error: { code: 'bad_secret', message: 'bad secret' } });
      for (const a of agents) {
        a.config.position = null;
        push({ type: 'agent.updated', agent: a });
      }
      return json(res, 200, { ok: true });
    }
    const patch = /^\/api\/agents\/([^/]+)$/.exec(p);
    if (patch && m === 'PATCH') {
      if (req.headers['x-console-secret'] !== 'mock-secret') return json(res, 401, { error: { code: 'bad_secret', message: 'bad secret' } });
      const a = agents.find((x) => x.config.id === patch[1]);
      if (!a) return json(res, 404, { error: { code: 'not_found', message: 'no such agent' } });
      const body = await readBody(req);
      if ('position' in body) a.config.position = body.position as AgentSummary['config']['position'];
      push({ type: 'agent.updated', agent: a });
      return json(res, 200, { agent: a, appliesOnNextMessage: false });
    }
    if (/^\/api\/agents\/[^/]+\/transcript$/.test(p)) return json(res, 200, { items: [], lastSeq: 0, hasMore: false });
    if (p === '/api/messages') {
      const a = url.searchParams.get('a');
      const b = url.searchParams.get('b');
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const list = messages.filter((x) => (x.from === a && x.to === b) || (x.from === b && x.to === a)).slice().reverse().slice(0, limit);
      return json(res, 200, { messages: list });
    }
    if (p === '/mock/scenario' && m === 'POST') {
      const body = await readBody(req);
      for (const a of agents) push({ type: 'agent.removed', agentId: a.config.id });
      agents = build(String(body.name));
      messages = [];
      inbox = [];
      for (const a of agents) push({ type: 'agent.updated', agent: a });
      return json(res, 200, { agents: agents.length });
    }
    if (p === '/mock/message' && m === 'POST') {
      const b = await readBody(req);
      const rec: AgentMessageRecord = { id: `msg${++seq}`, from: String(b.from), to: String(b.to), at: new Date().toISOString(), text: String(b.text ?? 'hello') };
      messages.push(rec);
      push({ type: 'agent.message', message: rec });
      return json(res, 200, rec);
    }
    if (p === '/mock/add' && m === 'POST') {
      const b = await readBody(req);
      const a = agent(String(b.id), String(b.name), { reportsTo: (b.reportsTo as string | undefined) ?? null, sprite: (b.sprite as string | undefined) ?? 'villager' });
      agents.push(a);
      push({ type: 'agent.updated', agent: a });
      return json(res, 200, { ok: true });
    }
    if (p === '/mock/state' && m === 'POST') {
      const b = await readBody(req);
      const a = agents.find((x) => x.config.id === b.id);
      if (!a) return json(res, 404, { error: 'no agent' });
      a.status.state = b.state as AgentSummary['status']['state'];
      a.status.error = (b.error as string | undefined) ?? null;
      push({ type: 'agent.updated', agent: a });
      return json(res, 200, { ok: true });
    }
    if (p === '/mock/inbox' && m === 'POST') {
      const b = await readBody(req);
      const item: InboxItem = {
        id: `in${++seq}`,
        agentId: String(b.agentId),
        kind: b.blocking ? 'approval' : 'question',
        title: b.blocking ? 'Run npm test?' : 'Which database?',
        detail: null,
        tool: b.blocking ? 'Bash' : null,
        status: 'pending',
        comment: null,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        blocking: Boolean(b.blocking),
        agentSays: null,
        longInput: false,
        deliveryFailed: false,
      } as InboxItem;
      inbox.push(item);
      push({ type: 'inbox.updated', item });
      return json(res, 200, item);
    }
    if (p === '/mock/agents') return json(res, 200, agents.map((a) => ({ id: a.config.id, name: a.config.name, position: a.config.position })));
    json(res, 404, { error: { code: 'not_found', message: `${m} ${p}` } });
  })().catch((e: unknown) => json(res, 500, { error: { code: 'mock', message: String(e) } }));
});

// `ws` ships with @fastify/websocket; loaded by name so this script needs no type package for it.
const wsMod = (await import(/* @vite-ignore */ String('ws'))) as { WebSocketServer: new (o: { server: http.Server; path: string }) => { on(ev: 'connection', cb: (s: { send(d: string): void; on(ev: 'close', cb: () => void): void }) => void): void } };
const wss = new wsMod.WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  sockets.add(socket);
  socket.send(JSON.stringify({ type: 'hello', serverTime: new Date().toISOString(), version: 'mock' }));
  for (const a of agents) socket.send(JSON.stringify({ type: 'agent.updated', agent: a }));
  socket.on('close', () => sockets.delete(socket));
});

server.listen(PORT, '127.0.0.1', () => console.log(`[graph-mock] http://127.0.0.1:${PORT}`));
