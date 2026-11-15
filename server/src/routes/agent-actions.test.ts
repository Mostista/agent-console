import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AgentSummary, ApiErrorBody, BatchResponse, CwdCheckResponse, ServerMessage, StatusRequestResponse, UpdateAgentResponse } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { waitForReply } from './agent-actions.js';

let rt: TestRuntime;
let app: FastifyInstance;
let tmp: string;

beforeEach(async () => {
  process.env.LOG_LEVEL = 'silent';
  rt = makeRuntime();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-act-'));
  app = await buildTestApp(rt);
});
afterEach(async () => {
  await app.close();
  await rt.cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, payload: payload as object });
const post = async <T>(url: string, payload?: unknown) => {
  const res = await call('POST', url, payload ?? {});
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json() as T;
};
const err = (res: { json(): unknown }) => (res.json() as ApiErrorBody).error;
const mk = (name: string, extra: Record<string, unknown> = {}) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5', ...extra } as Parameters<typeof rt.manager.createAgent>[0]).config.id;
const stateOf = (id: string) => rt.manager.getAgent(id).status.state;
const userTexts = (id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));

describe('pause / resume', () => {
  it('stops the running turn (interrupted), stores every incoming message in order, and on resume continues the turn, then delivers them', async () => {
    const id = mk('w');
    rt.manager.sendMessage(id, 'slow', { origin: 'user' });
    await until(() => stateOf(id) === 'working');

    const paused = await post<AgentSummary>(`/api/agents/${id}/pause`);
    expect(paused.status).toMatchObject({ paused: true, interrupted: 'pause', state: 'stopped', work: 'paused' });
    // user and agent messages both go through sendMessage
    rt.manager.sendMessage(id, 'one', { origin: 'user' });
    rt.manager.sendMessage(id, 'two', { origin: 'user' });
    expect(rt.manager.getAgent(id).status.queued).toBe(2);

    await new Promise((r) => setTimeout(r, 150));
    expect(userTexts(id)).toEqual(['slow']); // nothing was delivered
    expect(stateOf(id)).toBe('stopped');

    const resumed = await post<AgentSummary>(`/api/agents/${id}/resume`);
    expect(resumed.status.paused).toBe(false);
    await until(() => userTexts(id).length === 4 && stateOf(id) === 'waiting');
    expect(userTexts(id)).toEqual(['slow', '[console] You were interrupted (the user paused you) while thinking. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.', 'one', 'two']);
    expect(rt.manager.getAgent(id).status.queued).toBe(0);
  });

  it('pausing an idle agent holds its first message; messages that were queued for a slot are held too', async () => {
    const id = mk('w');
    rt.manager.pause(id);
    expect(rt.manager.sendMessage(id, 'hello', { origin: 'user' }).queued).toBe(true);
    expect(rt.manager.getAgent(id).status.state).toBe('idle'); // no process was started
    rt.manager.resume(id);
    await until(() => userTexts(id).includes('hello'));
  });

  it('pause and resume are idempotent', () => {
    const id = mk('w');
    rt.manager.pause(id);
    rt.manager.pause(id);
    expect(rt.manager.getAgent(id).status.paused).toBe(true);
    rt.manager.resume(id);
    rt.manager.resume(id);
    expect(rt.manager.getAgent(id).status.paused).toBe(false);
  });
});

describe('fresh session', () => {
  it('stops the process and starts a new session: no memory, settings stay, the old transcript stays readable', async () => {
    const id = mk('w', { effort: 'high' });
    rt.manager.sendMessage(id, 'remember me', { origin: 'user' });
    await until(() => stateOf(id) === 'waiting');
    const before = rt.manager.getAgent(id);
    expect(before.status.contextTokens).toBeGreaterThan(0);

    const after = await post<AgentSummary>(`/api/agents/${id}/fresh-session`);
    expect(after.status).toMatchObject({ generation: 2, contextTokens: 0, tokensThisGen: 0, state: 'idle', board: null });
    expect(after.status.sessionId).not.toBe(before.status.sessionId);
    expect(after.status.tokensUsedTotal).toBe(before.status.tokensUsedTotal); // used-so-far is a history, not memory
    expect(after.config.effort).toBe('high');
    expect(userTexts(id)).toEqual(['remember me']);
    const sessions = rt.store.listSessions(id);
    expect(sessions.map((s) => [s.gen, s.reason])).toEqual([[1, 'fresh'], [2, null]]);

    rt.manager.sendMessage(id, 'again', { origin: 'user' });
    await until(() => userTexts(id).includes('again') && stateOf(id) === 'waiting');
    const args = rt.manager.inspect(id).launch!.args;
    expect(args).toContain('--session-id'); // a brand-new conversation, not --resume
    expect(args[args.indexOf('--session-id') + 1]).toBe(after.status.sessionId);
  });

  it('does nothing to an agent that never started', async () => {
    const id = mk('w');
    const res = await post<AgentSummary>(`/api/agents/${id}/fresh-session`);
    expect(res.status.generation).toBe(1);
    expect(rt.store.listSessions(id)).toHaveLength(0);
  });
});

describe('duplicate', () => {
  it('copies the config under a unique "<name> 2", with an empty chat', async () => {
    const boss = mk('boss', { role: 'orchestrator' });
    const id = mk('coder', { reportsTo: boss, effort: 'high', systemPrompt: 'be brief' });
    rt.manager.sendMessage(id, 'hi', { origin: 'user' });
    await until(() => stateOf(id) === 'waiting');
    rt.manager.setCwd(id, tmp);

    const res = await call('POST', `/api/agents/${id}/duplicate`);
    expect(res.statusCode).toBe(201);
    const copy = res.json() as AgentSummary;
    expect(copy.config).toMatchObject({ name: 'coder 2', model: 'claude-haiku-5-5', effort: 'high', systemPrompt: 'be brief', reportsTo: boss, cwd: tmp });
    expect(copy.config.id).not.toBe(id);
    expect(copy.status.state).toBe('idle');
    expect(rt.manager.transcript(copy.config.id, 0, 10).items).toEqual([]);

    const again = await post<AgentSummary>(`/api/agents/${id}/duplicate`);
    expect(again.config.name).toBe('coder 3');
    const ofCopy = await post<AgentSummary>(`/api/agents/${copy.config.id}/duplicate`);
    expect(ofCopy.config.name).toBe('coder 4'); // "coder 2" -> not "coder 2 2"
  });
});

describe('delete (archive)', () => {
  it('stops the process, hides the agent, keeps its rows, expires its requests and frees its team', async () => {
    const boss = mk('boss', { role: 'orchestrator' });
    const worker = mk('worker', { reportsTo: boss });
    rt.manager.sendMessage(boss, 'hello', { origin: 'user' });
    await until(() => stateOf(boss) === 'waiting');
    const pid = rt.manager.inspect(boss).pid;
    expect(pid).toBeGreaterThan(0);
    rt.store.insertInboxItem({
      id: 'q1', agentId: boss, kind: 'question', title: 'ok?', detail: null, tool: null, status: 'pending', comment: null,
      createdAt: new Date().toISOString(), resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false,
    });
    rt.messages.length = 0;

    const res = await call('DELETE', `/api/agents/${boss}`);
    expect(res.statusCode).toBe(200);

    expect(rt.manager.listAgents().map((a) => a.config.id)).toEqual([worker]);
    expect((await call('GET', `/api/agents/${boss}`)).statusCode).toBe(404);
    expect(rt.manager.getAgent(worker).config.reportsTo).toBeNull();
    expect(rt.store.archivedAt(boss)).not.toBeNull();
    expect(rt.store.listTranscript(boss, 0, 100).length).toBeGreaterThan(0);
    expect(rt.store.getAgent(boss)).toBeDefined(); // the row is still there
    expect(rt.store.getInboxItem('q1')?.status).toBe('expired');
    const kinds = rt.messages.map((m: ServerMessage) => m.type);
    expect(kinds).toContain('agent.removed');
    expect(kinds).toContain('inbox.updated');
    expect(() => process.kill(pid!, 0)).toThrow(); // process is gone

    // restarting the server keeps it hidden
    const row = rt.store.listAgents();
    expect(row.map((r) => r.config.id)).toEqual([worker]);
  });
});

describe('rename', () => {
  it('rejects a name another agent uses with 409 name_taken (case-insensitive), allows keeping its own', async () => {
    const a = mk('alpha');
    mk('beta');
    const clash = await call('PATCH', `/api/agents/${a}`, { name: 'Beta' });
    expect(clash.statusCode).toBe(409);
    expect(err(clash)).toMatchObject({ code: 'name_taken' });
    expect((await call('PATCH', `/api/agents/${a}`, { name: 'alpha' })).statusCode).toBe(200);
    expect((await call('PATCH', `/api/agents/${a}`, { name: 'gamma' })).statusCode).toBe(200);
    expect(rt.manager.getAgent(a).config.name).toBe('gamma');
  });
});

describe('working folders', () => {
  it('check: ok, missing, invalid', async () => {
    const check = async (p: unknown) => (await post<CwdCheckResponse>('/api/cwd/check', { path: p })).status;
    expect(await check(tmp)).toBe('ok');
    expect(await check(path.join(tmp, 'new', 'deep'))).toBe('missing');
    expect(await check('relative/dir')).toBe('invalid');
    expect(await check('')).toBe('invalid');
    const file = path.join(tmp, 'f.txt');
    fs.writeFileSync(file, 'x');
    expect(await check(file)).toBe('invalid');
    expect(await check(path.join(file, 'inside'))).toBe('invalid');
  });

  it('sets a per-agent folder: missing needs create, the process uses it from the next message, null goes back to the global one', async () => {
    const id = mk('w');
    const target = path.join(tmp, 'proj');
    const missing = await call('POST', `/api/agents/${id}/cwd`, { path: target });
    expect(missing.statusCode).toBe(409);
    expect(err(missing).code).toBe('folder_missing');
    expect(fs.existsSync(target)).toBe(false);
    expect((await call('POST', `/api/agents/${id}/cwd`, { path: 'nope' })).statusCode).toBe(400);

    rt.manager.sendMessage(id, 'one', { origin: 'user' });
    await until(() => stateOf(id) === 'waiting');
    expect(rt.manager.inspect(id).launch!.cwd).toBe(rt.manager.getSettings().workspaceDir);
    const pid = rt.manager.inspect(id).pid;

    const set = await post<UpdateAgentResponse>(`/api/agents/${id}/cwd`, { path: target, create: true });
    expect(fs.statSync(target).isDirectory()).toBe(true);
    expect(set.agent.config.cwd).toBe(path.normalize(target));
    expect(set.appliesOnNextMessage).toBe(true);
    expect(rt.manager.inspect(id).pid).toBe(pid); // nothing happens until the next message

    rt.manager.sendMessage(id, 'two', { origin: 'user' });
    await until(() => userTexts(id).includes('two') && stateOf(id) === 'waiting');
    expect(rt.manager.inspect(id).pid).not.toBe(pid);
    expect(rt.manager.inspect(id).launch!.cwd).toBe(path.normalize(target));
    expect(rt.manager.inspect(id).launch!.args).toContain('--resume'); // same conversation

    const cleared = await post<UpdateAgentResponse>(`/api/agents/${id}/cwd`, { path: null });
    expect(cleared.agent.config.cwd).toBeNull();
  });

  it('the global folder for all agents sets workspaceDir and clears every override', async () => {
    const a = mk('a');
    const b = mk('b');
    mk('c');
    rt.manager.setCwd(a, tmp);
    rt.manager.setCwd(b, tmp);
    const target = path.join(tmp, 'ws');
    expect((await call('POST', '/api/workspace/all', { path: target })).statusCode).toBe(409);
    const res = await post<{ cleared: number }>('/api/workspace/all', { path: target, create: true });
    expect(res.cleared).toBe(2);
    expect(rt.manager.getSettings().workspaceDir).toBe(path.normalize(target));
    expect(rt.manager.listAgents().map((x) => x.config.cwd)).toEqual([null, null, null]);
  });
});

describe('batch', () => {
  it('applies one action to many agents and reports per id, including failures', async () => {
    const a = mk('a');
    const b = mk('b');
    const res = await post<BatchResponse>('/api/agents/batch', { action: 'update', ids: [a, 'missing-id', b], patch: { model: 'claude-sonnet-5-5' } });
    expect(res.results).toEqual([
      { id: a, ok: true, error: null },
      { id: 'missing-id', ok: false, error: expect.stringContaining('not found') },
      { id: b, ok: true, error: null },
    ]);
    expect(rt.manager.getAgent(a).config.model).toBe('claude-sonnet-5-5');
    expect(rt.manager.getAgent(b).config.model).toBe('claude-sonnet-5-5');
  });

  it('pause, resume, message, stop, cwd and delete', async () => {
    const a = mk('a');
    const b = mk('b');
    const ids = [a, b];
    await post('/api/agents/batch', { action: 'pause', ids });
    expect(rt.manager.listAgents().every((x) => x.status.paused)).toBe(true);
    await post('/api/agents/batch', { action: 'message', ids, text: 'hello all' });
    expect(rt.manager.getAgent(a).status.queued).toBe(1);
    await post('/api/agents/batch', { action: 'resume', ids });
    await until(() => userTexts(a).includes('hello all') && userTexts(b).includes('hello all'));
    await until(() => stateOf(a) === 'waiting' && stateOf(b) === 'waiting');

    await post('/api/agents/batch', { action: 'stop', ids });
    await until(() => stateOf(a) === 'stopped' && stateOf(b) === 'stopped');

    const bad = await call('POST', '/api/agents/batch', { action: 'cwd', ids, path: path.join(tmp, 'missing') });
    expect(bad.statusCode).toBe(409); // a shared argument fails the whole request
    await post('/api/agents/batch', { action: 'cwd', ids, path: path.join(tmp, 'made'), create: true });
    expect(rt.manager.getAgent(a).config.cwd).toBe(path.normalize(path.join(tmp, 'made')));

    const del = await post<BatchResponse>('/api/agents/batch', { action: 'delete', ids });
    expect(del.results.every((r) => r.ok)).toBe(true);
    expect(rt.manager.listAgents()).toHaveLength(0);
  });

  it('validates the request', async () => {
    expect((await call('POST', '/api/agents/batch', { action: 'pause', ids: [] })).statusCode).toBe(400);
    expect((await call('POST', '/api/agents/batch', { action: 'explode', ids: ['x'] })).statusCode).toBe(400);
    expect((await call('POST', '/api/agents/batch', { action: 'update', ids: ['x'], patch: { model: 'haiku' } })).statusCode).toBe(400); // alias rejected
    expect((await call('POST', '/api/agents/batch', { action: 'message', ids: ['x'], text: '  ' })).statusCode).toBe(400);
  });
});

describe('talk', () => {
  it('lists targets with the routing reason, refuses a forbidden pair, and sends the instruction otherwise', async () => {
    rt.manager.updateSettings({ messagePolicy: 'team' });
    const boss = mk('boss', { role: 'orchestrator' });
    const w1 = mk('w1', { reportsTo: boss });
    const w2 = mk('w2', { reportsTo: boss });
    const loner = mk('loner');

    const targets = (await call('GET', `/api/agents/${loner}/talk-targets`)).json() as Array<{ id: string; allowed: boolean; reason: string | null }>;
    expect(targets.find((t) => t.id === w1)).toMatchObject({ allowed: false });
    expect(targets.find((t) => t.id === w1)?.reason).toMatch(/no orchestrator/);

    const denied = await call('POST', `/api/agents/${loner}/talk`, { targetId: w1, topic: 'the plan' });
    expect(denied.statusCode).toBe(409);
    expect(err(denied).code).toBe('not_allowed');
    expect(userTexts(loner)).toEqual([]);

    const ok = await call('POST', `/api/agents/${w1}/talk`, { targetId: w2, topic: 'the API shape' });
    expect(ok.statusCode).toBe(200);
    await until(() => userTexts(w1).length === 1);
    expect(userTexts(w1)).toEqual(['Talk to w2 about: the API shape. Use the message tool.']);
    const toBoss = (await call('GET', `/api/agents/${w1}/talk-targets`)).json() as Array<{ id: string; allowed: boolean }>;
    expect(toBoss.filter((t) => t.allowed).map((t) => t.id).sort()).toEqual([boss, w2].sort());
  });

  it('team message: orchestrators with a team only', async () => {
    const boss = mk('boss', { role: 'orchestrator' });
    const w = mk('w');
    expect(err(await call('POST', `/api/agents/${w}/team-message`, { text: 'x' })).code).toBe('not_orchestrator');
    expect(err(await call('POST', `/api/agents/${boss}/team-message`, { text: 'x' })).code).toBe('no_team');
    rt.manager.updateAgent(w, { reportsTo: boss });
    mk('w3', { reportsTo: boss });
    const res = await post<{ recipients: number }>(`/api/agents/${boss}/team-message`, { text: 'standup at noon' });
    expect(res.recipients).toBe(2);
    await until(() => userTexts(boss).length === 1);
    expect(userTexts(boss)[0]).toBe('Use the message tool to send this to w, w3: standup at noon');
  });
});

describe('status request', () => {
  it('sends the prompt and returns the reply when the turn ends', async () => {
    const id = mk('w');
    const res = await post<StatusRequestResponse>(`/api/agents/${id}/status-request`);
    expect(res.text).toBe('echo: Reply with a one-line status update only.');
    expect(userTexts(id)).toEqual(['Reply with a one-line status update only.']);
  });

  it('refuses a paused agent, and a second request gets its own reply', async () => {
    const id = mk('w');
    rt.manager.pause(id);
    expect((await call('POST', `/api/agents/${id}/status-request`)).statusCode).toBe(409);
    rt.manager.resume(id);
    await post(`/api/agents/${id}/status-request`);
    const second = await post<StatusRequestResponse>(`/api/agents/${id}/status-request`);
    expect(second.text).toContain('status update');
  });

  it('waitForReply gives up with null when nothing arrives', async () => {
    const manager = { transcript: () => ({ items: [], lastSeq: 0 }) };
    expect(await waitForReply(manager, 'x', 'p', 0, 60, 10)).toBeNull();
  });

  it('waitForReply ignores subagent items and takes the first turn end after the prompt', async () => {
    const items = [
      { seq: 1, ts: 't', kind: 'turn_end', resultText: 'old turn', parentToolUseId: undefined },
      { seq: 2, ts: 't', kind: 'user_message', text: 'p' },
      { seq: 3, ts: 't', kind: 'assistant_text', text: 'sub says hi', parentToolUseId: 'tool1' },
      { seq: 4, ts: 't', kind: 'turn_end', resultText: 'All good.\nMore detail', usage: {} },
    ];
    const manager = { transcript: (_id: string, after: number) => ({ items: items.filter((i) => i.seq > after) as never, lastSeq: 4 }) };
    expect(await waitForReply(manager, 'x', 'p', 0, 500, 10)).toBe('All good.');
  });
});
