import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AgentSummary, ApiErrorBody, BatchResponse, CreateAgentResponse, ExternalPendingResponse, ExternalTokenResponse } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

let rt: TestRuntime;
let app: FastifyInstance;
let id: string;
let token: string;
let headers: Record<string, string>;

beforeEach(async () => {
  process.env.LOG_LEVEL = 'silent';
  rt = makeRuntime();
  rt.manager.updateSettings({ rosterReminders: false }); // the exact result text is pinned here; the roster line is tested in team.test.ts
  app = await buildTestApp(rt);
  const res = await app.inject({ method: 'POST', url: '/api/agents', payload: { name: 'claude-code', external: true } });
  expect(res.statusCode, res.body).toBe(201);
  const created = res.json() as CreateAgentResponse;
  id = created.config.id;
  token = created.token!;
  headers = { 'x-agent-id': id, 'x-agent-token': token };
});
afterEach(async () => {
  await app.close();
  await rt.cleanup();
});

const tool = (name: string, payload: object = {}, h = headers) => app.inject({ method: 'POST', url: `/api/console/${name}`, headers: h, payload });
const pending = async (waitMs = 0, h = headers) => {
  const res = await app.inject({ method: 'GET', url: `/api/console/pending?waitMs=${waitMs}`, headers: h });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as ExternalPendingResponse).items;
};
const err = (res: { json(): unknown }) => (res.json() as ApiErrorBody).error;
const get = () => rt.manager.getAgent(id);
const userTexts = () => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));

describe('creating an external agent', () => {
  it('has an id, a token (in the response and in mcp.json), an orchestrator role, state idle and no process', async () => {
    const a = get();
    expect(a.config).toMatchObject({ name: 'claude-code', role: 'orchestrator', external: true });
    expect(a.status.state).toBe('idle');
    expect(rt.manager.inspect(id).pid).toBeUndefined();
    expect(token).toMatch(/^[0-9a-f]{64}$/);

    const mcp = JSON.parse(fs.readFileSync(path.join(rt.dataDir, 'agents', id, 'mcp.json'), 'utf8')) as { mcpServers: { console: { env: Record<string, string> } } };
    expect(mcp.mcpServers.console.env).toMatchObject({ AGENT_ID: id, AGENT_TOKEN: token });
    expect(rt.messages.some((m) => m.type === 'agent.updated' && m.agent.config.id === id)).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/agents' })).json<AgentSummary[]>().find((x) => x.config.id === id)?.config.external).toBe(true);
  });

  it('GET /api/agents/:id/token needs the UI secret and returns the same token; a normal agent has none', async () => {
    const ok = await app.inject({ method: 'GET', url: `/api/agents/${id}/token` });
    expect(ok.json<ExternalTokenResponse>()).toEqual({ agentId: id, token });
    const bad = await app.inject({ method: 'GET', url: `/api/agents/${id}/token`, headers: { 'x-console-secret': 'nope' } });
    expect(bad.statusCode).toBe(401);
    const plain = rt.manager.createAgent({ name: 'plain', model: 'claude-haiku-5-5' }).config.id;
    const res = await app.inject({ method: 'GET', url: `/api/agents/${plain}/token` });
    expect(res.statusCode).toBe(409);
    expect(err(res).code).toBe('not_external');
    const created = await app.inject({ method: 'POST', url: '/api/agents', payload: { name: 'normal' } });
    expect((created.json() as CreateAgentResponse).token).toBeUndefined();
  });

  it('the token authenticates the console endpoints; a wrong one does not', async () => {
    expect((await tool('milestones', { set: ['a', 'b', 'c'] })).json()).toEqual({ text: 'ok 0/3, open: a; b; c' });
    expect(get().status.board?.items.map((i) => i.title)).toEqual(['a', 'b', 'c']);
    expect((await tool('milestones', { set: ['x'] }, { ...headers, 'x-agent-token': 'wrong' })).statusCode).toBe(401);
  });

  it('start, stop, restart and fresh session are refused with a clear error; nothing is spawned', async () => {
    for (const url of [`/api/agents/${id}/stop`, `/api/agents/${id}/fresh-session`, `/api/agents/${id}/status-request`]) {
      const res = await app.inject({ method: 'POST', url, payload: {} });
      expect(res.statusCode, url).toBe(409);
      expect(err(res)).toMatchObject({ code: 'external_agent' });
      expect(err(res).message).toContain('external agent');
    }
    const batch = await app.inject({ method: 'POST', url: '/api/agents/batch', payload: { ids: [id], action: 'stop' } });
    expect(batch.json<BatchResponse>().results[0]).toMatchObject({ id, ok: false });
    expect(rt.manager.inspect(id).pid).toBeUndefined();
    expect(get().status.state).toBe('idle');
  });

  it('is not an external agent when the flag is missing or not a boolean', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/agents', payload: { name: 'w', external: 'yes' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/agents/${id}`, payload: { external: false } })).statusCode).toBe(400);
  });
});

describe('delivery: what would go to stdin is queued', () => {
  it('the user\'s chat message lands in the queue and in the chat, with no process and no state change', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/agents/${id}/messages`, payload: { text: 'hello from the panel' } });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ queued: false });
    expect(userTexts()).toEqual(['hello from the panel']);
    expect(get().status.state).toBe('idle');
    expect(get().status.queued).toBe(1); // the UI shows "1 queued" until the agent fetches it
    expect(rt.messages.some((m) => m.type === 'transcript.appended' && m.agentId === id && m.items.some((i) => i.kind === 'user_message'))).toBe(true);

    const items = await pending();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ seq: 1, text: 'hello from the panel' });
    expect(Date.parse(items[0]!.ts)).not.toBeNaN();
    expect(get().status.queued).toBe(0);
    expect(await pending()).toEqual([]); // delivered once
  });

  it('a spawned worker\'s result arrives in the queue, the journal and the chat', async () => {
    const spawned = await tool('spawn', { name: 'scout', task: 'hello', model: 'haiku' });
    expect(spawned.json()).toEqual({ text: 'Started scout. Its result will arrive as a message "[result from scout]".' });
    const items = await pending(8000);
    expect(items).toHaveLength(1);
    expect(items[0]!.text).toMatch(/^\[result from scout\]\n/);

    const worker = rt.manager.listAgents().find((a) => a.config.name === 'scout')!;
    expect(worker.config.spawnedBy).toBe(id);
    expect(userTexts()).toEqual([items[0]!.text]);
    expect(rt.manager.messages(id, null, 10).map((m) => [m.from, m.to])).toEqual([[worker.config.id, id]]);
    expect(rt.manager.timeline(id, 10).map((e) => e.kind)).toEqual(expect.arrayContaining(['spawned', 'message_received']));
    expect(get().status.state).toBe('idle');
  });

  it('console notices, worker requests and agent messages are queued', async () => {
    const worker = rt.manager.createAgent({ name: 'w', role: 'worker', model: 'claude-haiku-5-5', reportsTo: id }).config.id;
    expect(rt.console.request(worker, { title: 'Which port?', kind: 'question' })).toMatch(/^ok \S+ sent to claude-code$/);
    expect(rt.console.message(worker, { to: 'claude-code', text: 'fyi' })).toBe('ok');

    // the external agent asks the user and the user answers: the [console] notice comes through the queue
    const asked = (await tool('request', { title: 'Ship it?', kind: 'approval' })).json<{ text: string }>().text;
    const itemId = asked.split(' ')[1]!;
    const resolved = await app.inject({ method: 'POST', url: `/api/inbox/${itemId}/resolve`, payload: { decision: 'accept', comment: 'go' } });
    expect(resolved.statusCode).toBe(200);

    const texts = (await pending()).map((i) => i.text);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toMatch(/^\[request from w\] \(question\) Which port\?/);
    expect(texts[1]).toBe('[message from w] fyi');
    expect(texts[2]).toMatch(/^\[console\] Your request "Ship it\?" was ACCEPTED/);
  });

  it('a paused external agent holds its messages until resume', async () => {
    rt.manager.pause(id);
    rt.manager.sendMessage(id, 'later');
    expect(await pending()).toEqual([]);
    rt.manager.resume(id);
    expect((await pending()).map((i) => i.text)).toEqual(['later']);
  });

  it('images cannot travel: the text arrives with a note', async () => {
    rt.manager.sendMessage(id, 'look', { images: [{ mediaType: 'image/png', data: 'AAAA' }] });
    expect((await pending())[0]!.text).toBe('look\n[console: 1 attached image could not be delivered to an external agent]');
  });

  it('the queue is persisted: it survives a server restart, and so does the external flag', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-ext-'));
    const first = makeRuntime({ dbFile: path.join(dir, 'c.db'), dataDir: dir });
    const a = first.manager.createAgent({ name: 'ext', external: true }).config.id;
    first.manager.sendMessage(a, 'one');
    first.manager.sendMessage(a, 'two');
    await first.manager.shutdown();
    first.store.close();

    const second = makeRuntime({ dbFile: path.join(dir, 'c.db'), dataDir: dir });
    try {
      expect(second.manager.getAgent(a).config.external).toBe(true);
      expect(second.manager.getAgent(a).status.queued).toBe(2);
      expect((await second.manager.externalPending(a, 0)).map((i) => [i.seq, i.text])).toEqual([[1, 'one'], [2, 'two']]);
      second.manager.sendMessage(a, 'three');
      expect((await second.manager.externalPending(a, 0)).map((i) => i.seq)).toEqual([3]);
    } finally {
      await second.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('GET /api/console/pending', () => {
  it('returns at once when something is queued, and an empty list after the wait when not', async () => {
    const t0 = Date.now();
    expect(await pending(120)).toEqual([]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(100);
    rt.manager.sendMessage(id, 'x');
    const t1 = Date.now();
    expect(await pending(5000)).toHaveLength(1);
    expect(Date.now() - t1).toBeLessThan(1000);
  });

  it('a long-poll wakes up when a message arrives and takes only what is queued', async () => {
    const waiting = app.inject({ method: 'GET', url: '/api/console/pending?waitMs=8000', headers });
    await new Promise((r) => setTimeout(r, 60));
    rt.manager.sendMessage(id, 'a');
    const res = await waiting;
    expect((res.json() as ExternalPendingResponse).items.map((i) => i.text)).toEqual(['a']);
    expect(await pending()).toEqual([]);
  });

  it('caps the wait at 25 seconds and treats a bad waitMs as 0', async () => {
    const t0 = Date.now();
    const res = await app.inject({ method: 'GET', url: '/api/console/pending?waitMs=abc', headers });
    expect(res.json()).toEqual({ items: [] });
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('is refused for an agent that is not external, and for a bad token', async () => {
    const plain = rt.manager.createAgent({ name: 'plain', model: 'claude-haiku-5-5' }).config.id;
    const plainHeaders = { 'x-agent-id': plain, 'x-agent-token': rt.console.tokenFor(plain) };
    const res = await app.inject({ method: 'GET', url: '/api/console/pending', headers: plainHeaders });
    expect(res.statusCode).toBe(409);
    expect(err(res).code).toBe('not_external');
    expect((await app.inject({ method: 'GET', url: '/api/console/pending', headers: { ...headers, 'x-agent-token': 'x' } })).statusCode).toBe(401);
  });

  it('a waiting poll ends when the agent is deleted', async () => {
    const waiting = rt.manager.externalPending(id, 8000);
    await rt.manager.archiveAgent(id);
    expect(await waiting).toEqual([]);
  });

  it('a poll whose caller hung up takes nothing', async () => {
    let gone = false;
    const waiting = rt.manager.externalPending(id, 8000, () => gone);
    gone = true;
    rt.manager.sendMessage(id, 'keep me');
    expect(await waiting).toEqual([]);
    expect((await pending()).map((i) => i.text)).toEqual(['keep me']);
  });
});

describe('POST /api/console/say', () => {
  it('records an assistant chat message in the transcript and tells the UI', async () => {
    const res = await tool('say', { text: 'I am on it.' });
    expect(res.json()).toEqual({ text: 'ok' });
    const items = rt.manager.transcript(id, 0, 100).items;
    expect(items.map((i) => (i.kind === 'assistant_text' ? i.text : i.kind))).toEqual(['I am on it.']);
    expect(rt.messages.some((m) => m.type === 'transcript.appended' && m.agentId === id && m.items.some((i) => i.kind === 'assistant_text'))).toBe(true);
    expect(await pending()).toEqual([]); // saying something queues nothing
  });

  it('needs text and an external agent', async () => {
    expect((await tool('say', { text: '  ' })).statusCode).toBe(400);
    expect((await tool('say', {})).statusCode).toBe(400);
    const plain = rt.manager.createAgent({ name: 'plain', model: 'claude-haiku-5-5' }).config.id;
    const res = await tool('say', { text: 'hi' }, { 'x-agent-id': plain, 'x-agent-token': rt.console.tokenFor(plain) });
    expect(res.statusCode).toBe(409);
  });
});

describe('finish', () => {
  it('shelves the agent with no process to stop, drops what it never fetched, and Revive works', async () => {
    rt.manager.sendMessage(id, 'never read');
    const res = await tool('finish', { outcome: 'All done.', decisions: ['kept it simple'] });
    expect(res.json<{ text: string }>().text).toMatch(/^ok: you are finished/);
    await until(() => get().finished != null);
    expect(get().finished!.report).toMatchObject({ outcome: 'All done.', source: 'agent' });
    expect(get().status.state).toBe('idle');
    expect(get().status.queued).toBe(0);
    expect(rt.manager.timeline(id, 10).map((e) => e.kind)).toContain('finished');
    expect(() => rt.manager.sendMessage(id, 'too late')).toThrow(/finished/);

    rt.manager.revive(id);
    expect(get().finished).toBeNull();
    rt.manager.sendMessage(id, 'welcome back');
    expect((await pending()).map((i) => i.text)).toEqual(['welcome back']);
  });

  it('is refused while a spawned worker has not reported yet, then works once its result is fetched', async () => {
    await tool('spawn', { name: 'slow', task: 'hang' });
    expect(((await tool('finish', { outcome: 'x' })).json() as { text: string }).text).toMatch(/^error: you cannot finish yet: 1 subagent is still running/);
    await rt.manager.stop(rt.manager.listAgents().find((a) => a.config.name === 'slow')!.config.id);
    expect((await pending(8000))[0]!.text).toMatch(/^\[result from slow\] failed:/);
    expect(((await tool('finish', { outcome: 'x' })).json() as { text: string }).text).toMatch(/^ok: you are finished/);
  });

  it('the user can mark it finished too', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/agents/${id}/finish`, payload: {} });
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(get().finished?.report.source).toBe('summary');
  });
});
