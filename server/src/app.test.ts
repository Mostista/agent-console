import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AgentSummary,
  ApiErrorBody,
  HealthResponse,
  SendMessageResponse,
  ServerMessage,
  Settings,
  TranscriptResponse,
  UpdateAgentResponse,
  UsageSummary,
} from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../test/helpers.js';
import { seedDefaultAgent } from './runtime.js';

describe('app', () => {
  let app: FastifyInstance;
  let rt: TestRuntime;
  beforeAll(async () => {
    process.env.LOG_LEVEL = 'silent';
    rt = makeRuntime();
    seedDefaultAgent(rt.manager);
    app = await buildTestApp(rt);
  });
  afterAll(async () => {
    await app.close();
    await rt.cleanup();
  });

  const get = async <T>(url: string) => (await app.inject({ method: 'GET', url })).json() as T;
  const send = (method: 'POST' | 'PATCH', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as object });
  const errorOf = (res: { json(): unknown }) => (res.json() as ApiErrorBody).error;

  it('GET /api/health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as HealthResponse).ok).toBe(true);
  });

  it('/ws sends hello, then one snapshot with the agents, order, inbox, settings and usage', async () => {
    const received: ServerMessage[] = [];
    const ws = await app.injectWS('/ws', { headers: { host: 'localhost:80' } }, {
      onInit(socket) {
        socket.on('message', (data: Buffer) => received.push(JSON.parse(data.toString()) as ServerMessage));
      },
    });
    await until(() => received.length >= 2);
    expect(received.map((m) => m.type).slice(0, 2)).toEqual(['hello', 'snapshot']);
    const snap = received[1] as Extract<ServerMessage, { type: 'snapshot' }>;
    expect(snap.agents).toHaveLength(1);
    expect(snap.agents[0]!.config.systemPrompt).toEqual(expect.any(String)); // the snapshot carries the full config
    expect(snap.order).toEqual(snap.agents.map((a) => a.config.id));
    expect(snap.settings.workspaceDir).toEqual(expect.any(String));
    expect(snap.usage.perAgent).toHaveLength(1);
    expect(Array.isArray(snap.inbox)).toBe(true);
    ws.terminate();
  });

  it('lists the seeded orchestrator', async () => {
    const agents = await get<AgentSummary[]>('/api/agents');
    expect(agents).toHaveLength(1);
    expect(agents[0]?.config.name).toBe('orchestrator');
  });

  it('creates, reads and patches an agent', async () => {
    expect((await send('POST', '/api/agents', { name: 'worker-1', mode: 'ultra' })).statusCode).toBe(400); // only off and lean exist
    const created = await send('POST', '/api/agents', { name: 'worker-1', model: 'claude-haiku-5-5', effort: 'low', mode: 'off' });
    expect(created.statusCode).toBe(201);
    const agent = created.json() as AgentSummary;
    expect(agent.config).toMatchObject({ name: 'worker-1', role: 'worker', mode: 'off', effort: 'low', sprite: 'knight', handoffThreshold: 100000 });
    expect(agent.status.state).toBe('idle');

    expect((await get<AgentSummary>(`/api/agents/${agent.config.id}`)).config.name).toBe('worker-1');

    const patched = await send('PATCH', `/api/agents/${agent.config.id}`, { name: 'w2', handoffThreshold: 60000 });
    expect(patched.statusCode).toBe(200);
    const body = patched.json() as UpdateAgentResponse;
    expect(body.agent.config.name).toBe('w2');
    expect(body.agent.status.handoffThreshold).toBe(60000);
    expect(body.appliesOnNextMessage).toBe(false);
  });

  it('validates request bodies with clear errors', async () => {
    const cases: Array<[string, unknown, RegExp]> = [
      ['POST', { }, /name is required/],
      ['POST', { name: 'x', model: 'haiku' }, /explicit model id/],
      ['POST', { name: 'x', mode: 'turbo' }, /mode must be one of/],
      ['POST', { name: 'x', sprite: 'dragon' }, /sprite must be one of/],
      ['POST', { name: 'x', handoffThreshold: 5 }, /handoffThreshold must be an integer/],
      ['POST', { name: 'x', bogus: 1 }, /unknown field "bogus"/],
      ['POST', [1], /JSON object/],
    ];
    for (const [, body, re] of cases) {
      const res = await send('POST', '/api/agents', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorOf(res).code).toBe('bad_request');
      expect(errorOf(res).message).toMatch(re);
    }
    const bad = await app.inject({ method: 'POST', url: '/api/agents', payload: '{oops', headers: { 'content-type': 'application/json' } });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).code).toBe('bad_request');
  });

  it('returns 404 for unknown agents and routes', async () => {
    const [orchestrator] = await get<AgentSummary[]>('/api/agents');
    expect(orchestrator).toBeDefined();
    for (const [method, url] of [['GET', '/api/agents/nope'], ['POST', '/api/agents/nope/stop'], ['GET', '/api/agents/nope/transcript']] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode, url).toBe(404);
      expect(errorOf(res).code).toBe('not_found');
    }
    const msg = await send('POST', '/api/agents/nope/messages', { text: 'x' });
    expect(msg.statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/nothing' })).statusCode).toBe(404);
  });

  it('rejects empty messages and bad transcript queries', async () => {
    const [agent] = await get<AgentSummary[]>('/api/agents');
    const id = agent?.config.id ?? '';
    expect((await send('POST', `/api/agents/${id}/messages`, { text: '  ' })).statusCode).toBe(400);
    expect((await send('POST', `/api/agents/${id}/messages`, {})).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${id}/transcript?after=-1` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${id}/transcript?after=abc` })).statusCode).toBe(400);
  });

  it('sends a message, serves the transcript with ?after, updates usage, and stops', async () => {
    const created = (await send('POST', '/api/agents', { name: 'chat' })).json() as AgentSummary;
    const id = created.config.id;
    const res = await send('POST', `/api/agents/${id}/messages`, { text: 'write chat-page.html' });
    expect(res.statusCode).toBe(202);
    expect((res.json() as SendMessageResponse).queued).toBe(false);
    // the turn wrote a file and ends without `deliver`: the deliver nudge makes a second, short turn
    await until(() => rt.manager.getAgent(id).status.state === 'waiting' && rt.manager.transcript(id, 0, 100).items.filter((i) => i.kind === 'turn_end').length === 2);

    const all = await get<TranscriptResponse>(`/api/agents/${id}/transcript`);
    expect(all.items.map((i) => i.kind)).toEqual(['status', 'user_message', 'tool_call', 'tool_result', 'assistant_text', 'turn_end', 'user_message', 'assistant_text', 'turn_end']);
    const tail = await get<TranscriptResponse>(`/api/agents/${id}/transcript?after=${all.lastSeq - 2}`);
    expect(tail.items.map((i) => i.kind)).toEqual(['assistant_text', 'turn_end']);
    expect((await get<TranscriptResponse>(`/api/agents/${id}/transcript?after=${all.lastSeq}`)).items).toEqual([]);
    // ?before pages upward: the newest `limit` items below `before`, ascending
    const newest = await get<TranscriptResponse>(`/api/agents/${id}/transcript?before=${Number.MAX_SAFE_INTEGER}&limit=2`);
    expect(newest.items.map((i) => i.kind)).toEqual(['assistant_text', 'turn_end']);
    const older = await get<TranscriptResponse>(`/api/agents/${id}/transcript?before=${newest.items[0]!.seq}&limit=2`);
    expect(older.items.map((i) => i.kind)).toEqual(['turn_end', 'user_message']);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${id}/transcript?before=0` })).statusCode).toBe(400);

    const usage = await get<UsageSummary>('/api/usage');
    expect(usage.pastHourTokens).toBeGreaterThan(0);
    expect(usage.windows.sevenDay?.utilization).toBe(0.4);
    expect(usage.perAgent.find((a) => a.agentId === id)?.tokensUsedTotal).toBeGreaterThan(0);

    const stopped = await send('POST', `/api/agents/${id}/stop`);
    expect(stopped.statusCode).toBe(200);
    expect((stopped.json() as AgentSummary).status.state).toBe('stopped');
  });

  it('GET/PATCH /api/settings validates and persists', async () => {
    const before = await get<Settings>('/api/settings');
    expect(before.permissionMode).toBe('bypassPermissions');
    expect(before.maxConcurrentAgents).toBe(8);
    const res = await send('PATCH', '/api/settings', { maxConcurrentAgents: 2, permissionMode: 'acceptEdits' });
    expect(res.statusCode).toBe(200);
    expect((await get<Settings>('/api/settings'))).toMatchObject({ maxConcurrentAgents: 2, permissionMode: 'acceptEdits' });

    expect(errorOf(await send('PATCH', '/api/settings', { permissionMode: 'yolo' })).message).toMatch(/permissionMode must be one of/);
    expect(errorOf(await send('PATCH', '/api/settings', { workspaceDir: 'relative/dir' })).message).toMatch(/absolute/);
    expect(errorOf(await send('PATCH', '/api/settings', { maxConcurrentAgents: 0 })).message).toMatch(/between 1 and 32/);
    expect((await send('PATCH', '/api/settings', {})).statusCode).toBe(400);
    await send('PATCH', '/api/settings', { maxConcurrentAgents: 8, permissionMode: 'bypassPermissions' });
  });
  it('POST /api/agents/pause-all stops working agents and reports them (and "Nothing to pause" when none)', async () => {
    const a = (await send('POST', '/api/agents', { name: 'pa-hang' })).json() as AgentSummary;
    await send('POST', `/api/agents/${a.config.id}/messages`, { text: 'hang' });
    await until(() => rt.manager.getAgent(a.config.id).status.state === 'working');
    const res = await send('POST', '/api/agents/pause-all');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ stopped: 1, names: ['pa-hang'] });
    expect(rt.manager.getAgent(a.config.id).status.state).toBe('stopped');
    expect((await send('POST', '/api/agents/pause-all')).json()).toEqual({ stopped: 0, names: [] });
  });

  it('accepts the four roles with a custom name, rejects governor and misplaced custom names', async () => {
    const ok = await send('POST', '/api/agents', { name: 'scribe', role: 'none', customRole: ' Scribe ', fallbackModel: 'claude-haiku-5-5', fastMode: false });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as AgentSummary).config).toMatchObject({ role: 'none', customRole: 'Scribe', fallbackModel: 'claude-haiku-5-5', systemPrompt: '' });
    expect((await send('POST', '/api/agents', { name: 'r', role: 'reviewer' })).statusCode).toBe(201);
    expect(errorOf(await send('POST', '/api/agents', { name: 'g', role: 'governor' })).message).toMatch(/role must be one of/);
    expect(errorOf(await send('POST', '/api/agents', { name: 'x', role: 'worker', customRole: 'Scribe' })).message).toMatch(/role "none"/);
    expect(errorOf(await send('POST', '/api/agents', { name: 'x', fallbackModel: 'sonnet' })).message).toMatch(/fallbackModel must be an explicit model id/);
    expect(errorOf(await send('POST', '/api/agents', { name: 'x', fastMode: 'yes' })).message).toMatch(/fastMode must be true or false/);
    // custom model ids: any explicit claude- id, with an optional [1m] suffix
    expect((await send('POST', '/api/agents', { name: 'c', model: 'claude-opus-4-6[1m]' })).statusCode).toBe(201);
  });
});
