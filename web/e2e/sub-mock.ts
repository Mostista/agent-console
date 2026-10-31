/**
 * A mocked console server for the subagent screens (docs/subagents-spec.md): a parent "lead" with three live subagents
 * (scout working, drafter working, checker in error) and two finished ones on the shelf (indexer, summarizer).
 * The parent's chat has spawn cards and result cards (one long, one failed). Own ports only.
 *
 *   CONSOLE_PORT=4943 npx tsx web/e2e/sub-mock.ts     (then vite with CONSOLE_PORT=4943 CONSOLE_WEB_PORT=5943)
 */
import http from 'node:http';
import type { AgentSummary, TimelineEvent, TranscriptItem } from '@console/shared';

const PORT = Number(process.env.CONSOLE_PORT ?? 4943);
if (PORT === 4318 || PORT === 5173) throw new Error('the subagent mock must not use the dev ports');

const T0 = Date.now() - 20 * 60_000;
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

function agent(id: string, name: string, o: { reportsTo?: string | null; spawnedBy?: string | null; sprite: string; model?: string; state?: AgentSummary['status']['state']; role?: 'orchestrator' | 'worker'; finished?: AgentSummary['finished'] }): AgentSummary {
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
  };
}

const report = (outcome: string) => ({ at: at(14), durationMs: 5 * 60_000, tokens: 18_400, report: { outcome, workedWith: [{ agentId: 'lead', name: 'lead' }], decisions: [], source: 'agent' as const } });

const agents: AgentSummary[] = [
  agent('lead', 'lead', { sprite: 'wizard', role: 'orchestrator', model: 'claude-opus-5-5', state: 'working' }),
  agent('scout', 'scout', { sprite: 'ranger', reportsTo: 'lead', spawnedBy: 'lead', state: 'working' }),
  agent('drafter', 'drafter', { sprite: 'monk', reportsTo: 'lead', spawnedBy: 'lead', model: 'claude-sonnet-5-5', state: 'working' }),
  agent('checker', 'checker', { sprite: 'squire', reportsTo: 'lead', spawnedBy: 'lead', state: 'error' }),
  agent('indexer', 'indexer', { sprite: 'sage', reportsTo: 'lead', spawnedBy: 'lead', finished: report('Listed 14 modules and their exports; the api module has no tests.') }),
  agent('summarizer', 'summarizer', { sprite: 'villager', reportsTo: 'lead', spawnedBy: 'lead', finished: report('Wrote a three-line summary of the README.') }),
];

let seq = 0;
const base = (min: number) => ({ seq: ++seq, ts: at(min) });
const user = (text: string, min: number): TranscriptItem => ({ kind: 'user_message', ...base(min), text });
const say = (id: string, text: string, min: number): TranscriptItem => ({ kind: 'assistant_text', ...base(min), messageId: id, blockIndex: 0, text });
const spawn = (id: string, name: string, task: string, model: 'haiku' | 'sonnet' | undefined, min: number, answer?: { ok: boolean; text: string }): TranscriptItem[] => [
  { kind: 'tool_call', ...base(min), toolUseId: id, name: 'mcp__console__spawn', input: { name, task, ...(model ? { model } : {}) }, startedAt: at(min) },
  { kind: 'tool_result', ...base(min), toolUseId: id, ok: answer?.ok ?? true, preview: answer?.text ?? `Started ${name}. Its result will arrive as a message "[result from ${name}]".`, fullLength: 80, durationMs: 40 },
];

const LONG = `## Modules

I read every file under \`server/src\` and listed what each exports.

- **agent/** \`AgentManager\`, \`spawnAgent\`, \`buildArgs\`, \`parseEvent\`
- **store/** \`Db\`, \`TranscriptStore\`, \`InboxStore\`
- **routes/** \`registerAgents\`, \`registerInbox\`, \`registerShelf\`, \`registerUsage\`
- **mcp/** \`consoleTools\`, \`tokenAuth\`

### Gaps

1. \`routes/usage\` has no tests at all.
2. \`store/Db\` is only covered through the managers.
3. \`mcp/tokenAuth\` rejects an empty bearer header but nothing tests that.

### Suggested order

Start with \`routes/usage\`, then \`tokenAuth\`. The rest is fine as it is.

Full table of exports is in \`notes/exports.md\`.`;

const lead: TranscriptItem[] = [
  user('Map the server code, summarise the README and check the tests still pass. Use helpers for the parts that do not depend on each other.', 0),
  say('m1', 'I will split this into independent parts and start a few subagents.', 1),
  ...spawn('t1', 'indexer', 'List every module under server/src and what it exports.\nReturn a short markdown list and note modules without tests.', 'haiku', 1),
  ...spawn('t2', 'summarizer', 'Summarise README.md in three lines.', 'haiku', 1),
  ...spawn('t3', 'checker', 'Run the server tests and report which ones fail, with the first error line of each.', 'sonnet', 1),
  ...spawn('t4', 'scout', 'Find out which of the console routes are not covered by any test and list them with their file and line.', undefined, 2),
  ...spawn('t5', 'ghost', 'A subagent that no longer exists in the list.', 'haiku', 2),
  ...spawn('t6', 'extra', 'One more than the limit.', 'haiku', 2, { ok: false, text: 'Too many running subagents (6). Wait for one to finish.' }),
  say('m2', 'All started. I will wait for their results before answering.', 3),
  { kind: 'turn_end', ...base(3), usage: { input: 10, cacheCreation: 0, cacheRead: 0, output: 5 }, durationMs: 41_000, isError: false, subtype: 'success', resultText: '', costUsd: 0 },
  user('[result from summarizer]\nThe README describes a local dashboard that runs Claude agents as CLI processes. It binds to 127.0.0.1 only. It needs Node 24.', 6),
  user('[result from indexer]\n' + LONG, 9),
  user('[result from checker] failed: turn failed (error_max_turns)', 12),
  say('m3', 'Two results are in, one failed. Waiting for scout and drafter.', 13),
];

const scoutT: TranscriptItem[] = [
  user('Find out which of the console routes are not covered by any test and list them with their file and line.', 2),
  say('s1', 'Looking at the routes folder first.', 3),
  { kind: 'tool_call', ...base(3), toolUseId: 'b1', name: 'Grep', input: { pattern: 'app\\.(get|post|patch|delete)\\(' }, startedAt: at(3) },
  { kind: 'tool_result', ...base(3), toolUseId: 'b1', ok: true, preview: 'server/src/routes/usage.ts:12', fullLength: 30, durationMs: 90 },
];

const transcripts: Record<string, TranscriptItem[]> = { lead, scout: scoutT };

const timelines: Record<string, TimelineEvent[]> = {
  lead: [
    { id: 'e9', agentId: 'lead', at: at(12), kind: 'message_received', text: 'Result from checker (failed)', otherAgentId: 'checker' },
    { id: 'e8', agentId: 'lead', at: at(9), kind: 'message_received', text: 'Result from indexer', otherAgentId: 'indexer' },
    { id: 'e7', agentId: 'lead', at: at(2), kind: 'spawned', text: 'Started subagent scout', otherAgentId: 'scout' },
    { id: 'e6', agentId: 'lead', at: at(1), kind: 'spawned', text: 'Started subagent checker', otherAgentId: 'checker' },
    { id: 'e5', agentId: 'lead', at: at(1), kind: 'spawned', text: 'Started subagent indexer', otherAgentId: 'indexer' },
    { id: 'e1', agentId: 'lead', at: at(0), kind: 'started', text: 'Started' },
  ],
  scout: [
    { id: 'f2', agentId: 'scout', at: at(3), kind: 'message_sent', text: 'Result sent to lead', otherAgentId: 'lead' },
    { id: 'f1', agentId: 'scout', at: at(2), kind: 'spawned', text: 'Spawned by lead', otherAgentId: 'lead' },
  ],
};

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

server.listen(PORT, '127.0.0.1', () => console.log(`[sub-mock] http://127.0.0.1:${PORT}`));
