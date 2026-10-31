/**
 * A mocked console server for persistent workers (docs/workers-spec.md): a parent "lead" with two reported workers (builder: 2 reports,
 * tester: 1 report), one worker busy on a follow-up (docs: reported=false, 1 report), and on the shelf two retired workers
 * (linter, indexer) plus one agent the user finished. Own ports only.
 *
 *   CONSOLE_PORT=4330 npx tsx web/e2e/workers-mock.ts     (then vite with CONSOLE_PORT=4330 CONSOLE_WEB_PORT=5180)
 */
import http from 'node:http';
import type { AgentSummary, TimelineEvent, TranscriptItem } from '@console/shared';

const PORT = Number(process.env.CONSOLE_PORT ?? 4943);
if (PORT === 4318 || PORT === 5173) throw new Error('the workers mock must not use the dev ports');

const T0 = Date.now() - 20 * 60_000;
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

function agent(id: string, name: string, o: { reportsTo?: string | null; spawnedBy?: string | null; sprite: string; model?: string; state?: AgentSummary['status']['state']; role?: 'orchestrator' | 'worker'; finished?: AgentSummary['finished']; reports?: number; reported?: boolean }): AgentSummary {
  return {
    config: {
      id,
      name,
      role: o.role ?? 'worker',
      customRole: null,
      model: o.model ?? 'claude-haiku-5-5',
      effort: 'low',
      fallbackModel: null,
      fastMode: false,
      mode: 'lean',
      handoffThreshold: 200000,
      reportsTo: o.reportsTo ?? null,
      sprite: o.sprite,
      cwd: null,
      systemPrompt: '',
      position: null,
      spawnedBy: o.spawnedBy ?? null,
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
      milestones: null,
      error: o.state === 'error' ? 'turn failed: error_max_turns' : null,
      updatedAt: at(0),
    } as AgentSummary['status'],
    finished: o.finished ?? null,
    reported: o.reported ?? false,
    reports: o.reports ?? 0,
  };
}

const report = (outcome: string, who = 'lead') => ({ at: at(14), durationMs: 5 * 60_000, tokens: 18_400, report: { outcome, workedWith: [{ agentId: 'lead', name: who }], decisions: [], source: 'agent' as const } });

const agents: AgentSummary[] = [
  agent('lead', 'lead', { sprite: 'wizard', role: 'orchestrator', model: 'claude-opus-5-5', state: 'waiting' }),
  agent('builder', 'builder', { sprite: 'ranger', reportsTo: 'lead', spawnedBy: 'lead', model: 'claude-sonnet-5-5', state: 'waiting', reported: true, reports: 2 }),
  agent('tester', 'tester', { sprite: 'monk', reportsTo: 'lead', spawnedBy: 'lead', model: 'claude-sonnet-5-5', state: 'waiting', reported: true, reports: 1 }),
  agent('docs', 'docs', { sprite: 'squire', reportsTo: 'lead', spawnedBy: 'lead', state: 'working', reported: false, reports: 1 }),
  agent('linter', 'linter', { sprite: 'sage', reportsTo: 'lead', spawnedBy: 'lead', reports: 1, finished: report('Lint is clean after fixing 3 unused imports.') }),
  agent('indexer', 'indexer', { sprite: 'villager', reportsTo: 'lead', spawnedBy: 'lead', reports: 2, finished: report('Listed 14 modules and their exports.') }),
  agent('solo', 'solo', { sprite: 'knight', finished: report('Wrote the changelog.', 'nobody') }),
];

const transcripts: Record<string, TranscriptItem[]> = {};
const timelines: Record<string, TimelineEvent[]> = {};

const sockets = new Set<{ send(data: string): void }>();
const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = url.pathname;
  if (p === '/api/session') return json(res, 200, { secret: 'mock-secret' });
  if (p === '/api/agents') return json(res, 200, agents);
  if (p === '/api/settings') return json(res, 200, { permissionMode: 'manual', messagePolicy: 'anyone', workspaceDir: 'C:/tmp/work', maxConcurrentAgents: 4 });
  if (p === '/api/usage') return json(res, 200, { pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null }, perAgent: [] });
  if (p === '/api/inbox') return json(res, 200, []);
  const tr = /^\/api\/agents\/([^/]+)\/transcript$/.exec(p);
  if (tr) {
    const items = transcripts[tr[1]!] ?? [];
    return json(res, 200, { items, lastSeq: items.length ? items[items.length - 1]!.seq : 0, hasMore: false });
  }
  const tl = /^\/api\/agents\/([^/]+)\/timeline$/.exec(p);
  if (tl) return json(res, 200, { events: timelines[tl[1]!] ?? [] });
  if (p === '/api/messages') return json(res, 200, { messages: [] });
  json(res, 404, { error: { code: 'not_found', message: `${req.method} ${p}` } });
});

const wsMod = (await import(/* @vite-ignore */ String('ws'))) as { WebSocketServer: new (o: { server: http.Server; path: string }) => { on(ev: 'connection', cb: (s: { send(d: string): void; on(ev: 'close', cb: () => void): void }) => void): void } };
const wss = new wsMod.WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  sockets.add(socket);
  socket.send(JSON.stringify({ type: 'hello', serverTime: new Date().toISOString(), version: 'mock' }));
  for (const a of agents) socket.send(JSON.stringify({ type: 'agent.updated', agent: a }));
  socket.on('close', () => sockets.delete(socket));
});

server.listen(PORT, '127.0.0.1', () => console.log(`[workers-mock] http://127.0.0.1:${PORT}`));
