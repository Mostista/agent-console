import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_NOTIFICATIONS, type AgentChangesResponse, type FileDiffResponse, type AgentMessageRecord, type AgentSummary, type ServerMessage, type TimelineEvent } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  process.env.LOG_LEVEL = 'silent';
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

async function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const app = await buildTestApp(rt);
  apps.push(app);
  const m = rt.manager;
  const boss = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  // Top-level agents beside the orchestrator (one the user made under an orchestrator would be its worker, without these tools).
  const w1 = m.createAgent({ name: 'scraper', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  const w2 = m.createAgent({ name: 'tester', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  return { rt, app, boss, w1, w2 };
}

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const finishedOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).finished;
const idle = async (rt: TestRuntime, id: string, text = 'hi') => {
  rt.manager.sendMessage(id, text, { origin: 'user' });
  await until(() => stateOf(rt, id) === 'waiting');
};
const timelineKinds = (rt: TestRuntime, id: string) => rt.manager.timeline(id, 100).map((e) => e.kind);
const argOf = (rt: TestRuntime, id: string, flag: string) => {
  const args = rt.manager.inspect(id).launch!.args;
  return args[args.indexOf(flag) + 1];
};

describe('summaries always carry position and finished', () => {
  it('null when unset, in the list route and in the websocket broadcasts', async () => {
    const { rt, app, boss } = await setup();
    const list = (await app.inject({ method: 'GET', url: '/api/agents' })).json() as AgentSummary[];
    for (const a of list) {
      expect(a.config.position).toBeNull();
      expect(a.finished).toBeNull();
    }
    const updates = rt.messages.filter((m): m is Extract<ServerMessage, { type: 'agent.updated' }> => m.type === 'agent.updated');
    expect(updates.length).toBeGreaterThan(0);
    for (const u of updates) {
      expect(u.agent.config.position).toBeNull();
      expect(u.agent.finished).toBeNull();
    }
    expect(rt.manager.getAgent(boss).config.position).toBeNull();
  });
});

describe('PATCH /api/agents/:id position', () => {
  it('saves a position without restarting the process, and null clears it', async () => {
    const { rt, app, w1 } = await setup();
    await idle(rt, w1);
    const pid = rt.manager.inspect(w1).pid;
    const sig = rt.manager.inspect(w1).launch;

    const res = await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { position: { x: 120.5, y: -30 } } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ appliesOnNextMessage: false, agent: { config: { position: { x: 120.5, y: -30 } } } });
    expect(rt.store.getAgent(w1)!.config.position).toEqual({ x: 120.5, y: -30 }); // persisted

    rt.manager.sendMessage(w1, 'again', { origin: 'user' });
    await until(() => rt.manager.transcript(w1, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: again'));
    expect(rt.manager.inspect(w1).pid).toBe(pid); // same process: no restart
    expect(rt.manager.inspect(w1).launch).toBe(sig);
    expect(rt.manager.getAgent(w1).status.state).not.toBe('stopped');

    // it is broadcast like any other change
    const last = [...rt.messages].reverse().find((m) => m.type === 'agent.updated' && m.agent.config.id === w1);
    expect(last?.type === 'agent.updated' && last.agent.config.position).toEqual({ x: 120.5, y: -30 });

    expect((await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { position: null } })).json()).toMatchObject({ agent: { config: { position: null } } });
    expect(rt.store.getAgent(w1)!.config.position).toBeNull();
  });

  it('works together with other fields, and rejects bad positions', async () => {
    const { rt, app, w1 } = await setup();
    const res = await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { name: 'scraper2', position: { x: 1, y: 2 } } });
    expect(res.json()).toMatchObject({ agent: { config: { name: 'scraper2', position: { x: 1, y: 2 } } } });
    for (const position of [{ x: 1 }, { x: 'a', y: 1 }, 5, { x: null, y: 0 }]) {
      expect((await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { position } })).statusCode).toBe(400);
    }
    expect(rt.manager.getAgent(w1).config.position).toEqual({ x: 1, y: 2 });
    expect((await app.inject({ method: 'PATCH', url: '/api/agents/nope', payload: { position: null } })).statusCode).toBe(404);
  });

  it('POST /api/agents/positions/reset clears every position', async () => {
    const { rt, app, boss, w1, w2 } = await setup();
    for (const [i, id] of [boss, w1, w2].entries()) await app.inject({ method: 'PATCH', url: `/api/agents/${id}`, payload: { position: { x: i, y: i } } });
    const res = await app.inject({ method: 'POST', url: '/api/agents/positions/reset' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ cleared: 3 });
    for (const id of [boss, w1, w2]) {
      expect(rt.manager.getAgent(id).config.position).toBeNull();
      expect(rt.store.getAgent(id)!.config.position).toBeNull();
    }
    expect((await app.inject({ method: 'POST', url: '/api/agents/positions/reset' })).json()).toEqual({ cleared: 0 });
  });

  it('the positions route needs the UI secret like every change', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/agents/positions/reset', headers: { 'x-console-secret': 'wrong' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /api/agents/:id/finish (mark as finished)', () => {
  it('an idle agent finishes at once with a free summary report', async () => {
    const { rt, app, w1 } = await setup();
    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(res.statusCode).toBe(200);
    const agent = (res.json() as { agent: AgentSummary }).agent;
    expect(agent.finished).toMatchObject({ tokens: 0, durationMs: 0, report: { source: 'summary', decisions: [], workedWith: [] } });
    expect(agent.finished!.report.outcome).toMatch(/^Marked as finished/);
    expect(typeof agent.finished!.at).toBe('string');
    expect(rt.store.getAgent(w1)!.finished).toEqual(agent.finished); // persisted
    expect(timelineKinds(rt, w1)).toContain('finished');
  });

  it('builds the report from milestones, the message log and the last reply, at zero tokens', async () => {
    const { rt, app, boss, w1 } = await setup();
    await idle(rt, w1, 'please work');
    rt.console.board(w1, { add: ['Plan', 'Build', 'Test'] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }] });
    expect(rt.console.message(w1, { to: 'boss', text: 'hello' })).toBe('ok');
    expect(rt.console.message(w1, { to: 'tester', text: 'hi' })).toBe('ok');
    const tokensBefore = rt.manager.getAgent(w1).status.tokensUsedTotal;

    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish`, payload: {} });
    expect(res.statusCode).toBe(200);
    const f = (res.json() as { agent: AgentSummary }).agent.finished!;
    expect(f.report.source).toBe('summary');
    expect(f.report.workedWith.map((w) => w.name)).toEqual(['boss', 'tester']);
    expect(f.report.workedWith[0]!.agentId).toBe(boss);
    expect(f.report.outcome).toContain('Board: 1 of 3 done (Plan); not done: Build, Test.');
    expect(f.report.outcome).toContain('Messaged: boss, tester.');
    expect(f.report.outcome).toContain('Last message: echo: please work');
    expect(f.tokens).toBe(tokensBefore); // no model call was made for the report
    expect(rt.manager.getAgent(w1).status.tokensUsedTotal).toBe(tokensBefore);
    expect(f.durationMs).toBeGreaterThanOrEqual(0);
    expect(rt.manager.inspect(w1).pid).toBeUndefined(); // process stopped
  });

  it('409s for a working agent without force; with force it stops the turn and finishes', async () => {
    const { rt, app, w1 } = await setup();
    rt.manager.sendMessage(w1, 'hang', { origin: 'user' });
    await until(() => stateOf(rt, w1) === 'working');

    const refused = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: 'working' } });
    expect(finishedOf(rt, w1)).toBeNull();
    expect(stateOf(rt, w1)).toBe('working');

    const ok = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish`, payload: { force: true } });
    expect(ok.statusCode).toBe(200);
    expect(finishedOf(rt, w1)?.report.source).toBe('summary');
    expect(stateOf(rt, w1)).toBe('stopped');
    expect(rt.manager.inspect(w1).pid).toBeUndefined();
  });

  it('rejects a bad body, an unknown agent and finishing twice', async () => {
    const { app, w1 } = await setup();
    expect((await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish`, payload: { force: 'yes' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/agents/nope/finish' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` })).statusCode).toBe(200);
    const again = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: 'already_finished' } });
  });

  it('a crashed agent can be marked finished (it did not finish by itself)', async () => {
    const { rt, app, w1 } = await setup();
    rt.manager.sendMessage(w1, 'crash', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.interrupted === 'error' && stateOf(rt, w1) === 'stopped'); // crashed mid-turn, retried later
    expect(finishedOf(rt, w1)).toBeNull(); // a crash never auto-finishes
    expect(timelineKinds(rt, w1)).toContain('error');
    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(res.statusCode).toBe(200);
    expect(finishedOf(rt, w1)).not.toBeNull();
  });
});

describe('what finishing does to the agent', () => {
  it('stops the process, drops its stored messages and expires its open requests', async () => {
    const { rt, app, w1, w2, boss } = await setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    rt.manager.sendMessage(w1, 'hang', { origin: 'user' });
    await until(() => stateOf(rt, w1) === 'working');
    // agents the user made are top-level: the worker cap does not hold them back; w1 has a message behind its turn and an open request
    expect(rt.manager.sendMessage(w2, 'later', { origin: 'user' }).queued).toBe(false);
    expect(rt.manager.sendMessage(w1, 'queued-for-w1-behind-the-turn', { origin: 'user' }).queued).toBe(false);
    expect(rt.manager.getAgent(w1).status.queued).toBe(2); // written to the process, not taken up yet
    const requestId = rt.console.request(boss, { title: 'Pick one', kind: 'question' }).split(' ')[1]!;
    const w1Request = rt.console.request(w1, { title: 'For the user', kind: 'question' }).split(' ')[1]!;
    expect(rt.store.getInboxItem(w1Request)!.status).toBe('pending');

    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish`, payload: { force: true } });
    expect(res.statusCode).toBe(200);
    expect(rt.store.getInboxItem(w1Request)!.status).toBe('expired');
    expect(rt.store.getInboxItem(requestId)!.status).toBe('pending'); // other agents' items stay
    expect(rt.messages.some((m) => m.type === 'inbox.updated' && m.item.id === w1Request && m.item.status === 'expired')).toBe(true);
    await until(() => rt.manager.transcript(w2, 0, 100).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: later'));
    expect(rt.manager.getAgent(w1).status.queued).toBe(0);
    const statuses = rt.manager.transcript(w1, 0, 1000).items.flatMap((i) => (i.kind === 'status' ? [i.status] : []));
    expect(statuses).toContain('finished');
  });

  it('refuses messages from agents with a short error; the user\'s own message revives it and is delivered', async () => {
    const { rt, app, w1, w2 } = await setup();
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });

    expect(rt.console.message(w2, { to: 'scraper', text: 'ping' })).toBe('error: scraper has finished');
    expect(() => rt.manager.sendMessage(w1, 'from the console', { origin: 'console' })).toThrow(/scraper has finished/);
    expect(rt.manager.inspect(w1).pid).toBeUndefined(); // nothing woke it up
    expect(rt.manager.transcript(w1, 0, 100).items.some((i) => i.kind === 'user_message')).toBe(false);
    expect(rt.manager.listAgents().find((a) => a.config.id === w1)!.status.queued).toBe(0);

    const user = await app.inject({ method: 'POST', url: `/api/agents/${w1}/messages`, payload: { text: 'are you there' } });
    expect(user.statusCode).toBe(202);
    expect(finishedOf(rt, w1)).toBeNull();
    expect(timelineKinds(rt, w1)).toContain('revived');
    await until(() => rt.manager.transcript(w1, 0, 100).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: are you there'));
  });

  it('a request from a worker whose orchestrator finished goes to the user inbox instead', async () => {
    const { rt, app, boss, w1 } = await setup();
    await app.inject({ method: 'POST', url: `/api/agents/${boss}/finish` });
    const reply = rt.console.request(w1, { title: 'Anyone there?', kind: 'question' });
    expect(reply).toMatch(/^ok [0-9a-f]{10}$/);
    expect(rt.console.list({ status: 'pending' }).map((i) => i.agentId)).toEqual([w1]);
  });

  it('a finished agent is skipped by pause-all', async () => {
    const { rt, app, w1, w2 } = await setup();
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(await rt.manager.pauseAll()).toEqual({ stopped: 0, names: [] });
    expect(rt.manager.getAgent(w1).status).toMatchObject({ paused: false, work: 'finished' });
    expect(rt.manager.getAgent(w2).status).toMatchObject({ paused: false, work: 'paused' }); // the team pause, not its own flag
  });
});

describe('POST /api/agents/:id/revive', () => {
  it('brings the agent back stopped with the same session; the next message resumes it with --resume', async () => {
    const { rt, app, w1 } = await setup();
    await idle(rt, w1, 'first');
    const sessionId = rt.manager.getAgent(w1).status.sessionId!;
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    expect(finishedOf(rt, w1)).not.toBeNull();

    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/revive` });
    expect(res.statusCode).toBe(200);
    const agent = (res.json() as { agent: AgentSummary }).agent;
    expect(agent.finished).toBeNull();
    expect(agent.status.state).toBe('stopped');
    expect(agent.status.sessionId).toBe(sessionId);
    expect(rt.store.getAgent(w1)!.finished).toBeNull();
    expect(timelineKinds(rt, w1)).toContain('revived');

    rt.manager.sendMessage(w1, 'welcome back', { origin: 'user' });
    await until(() => rt.manager.transcript(w1, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: welcome back'));
    expect(argOf(rt, w1, '--resume')).toBe(sessionId);
    expect(rt.manager.inspect(w1).launch!.args).not.toContain('--session-id');
    expect(rt.manager.getAgent(w1).status.sessionId).toBe(sessionId);
  });

  it('409s for an agent that has not finished, 404 for an unknown one', async () => {
    const { app, w1 } = await setup();
    const res = await app.inject({ method: 'POST', url: `/api/agents/${w1}/revive` });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'not_finished' } });
    expect((await app.inject({ method: 'POST', url: '/api/agents/nope/revive' })).statusCode).toBe(404);
  });

  it('survives a server restart: finished is read from the database', async () => {
    const { rt, app, w1 } = await setup();
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    const row = rt.store.listAgents().find((a) => a.config.id === w1)!;
    expect(row.finished).toEqual(finishedOf(rt, w1));
  });
});

describe('POST /api/shelf/remove-all', () => {
  it('archives every finished agent and only those', async () => {
    const { rt, app, boss, w1, w2 } = await setup();
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    await app.inject({ method: 'POST', url: `/api/agents/${w2}/finish` });
    const res = await app.inject({ method: 'POST', url: '/api/shelf/remove-all' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 2 });
    expect(rt.manager.listAgents().map((a) => a.config.id)).toEqual([boss]);
    expect(rt.store.listAgents().map((a) => a.config.id)).toEqual([boss]);
    expect(rt.store.archivedAt(w1)).not.toBeNull(); // soft delete: the rows stay
    expect(rt.store.getAgent(w1)!.finished).not.toBeNull();
    const removed = rt.messages.filter((m) => m.type === 'agent.removed').map((m) => (m.type === 'agent.removed' ? m.agentId : ''));
    expect(removed.sort()).toEqual([w1, w2].sort());
    expect((await app.inject({ method: 'POST', url: '/api/shelf/remove-all' })).json()).toEqual({ removed: 0 });
  });
});

describe('message log and GET /api/messages', () => {
  it('stores every delivered agent message, broadcasts it, and lists both directions newest first', async () => {
    const { rt, app, boss, w1, w2 } = await setup();
    expect(rt.console.message(w1, { to: 'boss', text: 'one' })).toBe('ok');
    expect(rt.console.message(boss, { to: 'scraper', text: 'two' })).toBe('ok');
    expect(rt.console.message(w1, { to: 'tester', text: 'other pair' })).toBe('ok');
    expect(rt.console.message(w1, { to: 'boss', text: 'three' })).toBe('ok');

    const broadcast = rt.messages.filter((m): m is Extract<ServerMessage, { type: 'agent.message' }> => m.type === 'agent.message');
    expect(broadcast.map((m) => m.message.text)).toEqual(['one', 'two', 'other pair', 'three']);
    expect(broadcast[0]!.message).toMatchObject({ from: w1, to: boss });

    const res = await app.inject({ method: 'GET', url: `/api/messages?a=${w1}&b=${boss}` });
    expect(res.statusCode).toBe(200);
    const { messages } = res.json() as { messages: AgentMessageRecord[] };
    expect(messages.map((m) => m.text)).toEqual(['three', 'two', 'one']);
    expect(messages.map((m) => [m.from, m.to])).toEqual([[w1, boss], [boss, w1], [w1, boss]]);
    expect(((await app.inject({ method: 'GET', url: `/api/messages?a=${boss}&b=${w1}&limit=2` })).json() as { messages: unknown[] }).messages).toHaveLength(2);
    expect(((await app.inject({ method: 'GET', url: `/api/messages?a=${w2}&b=${boss}` })).json() as { messages: unknown[] }).messages).toEqual([]);
    expect(((await app.inject({ method: 'GET', url: `/api/messages?a=${w1}` })).json() as { messages: unknown[] }).messages).toHaveLength(4);
  });

  it('caps the stored text at 2000 characters and validates the query', async () => {
    const { rt, app, boss, w1 } = await setup();
    rt.console.message(w1, { to: 'boss', text: 'x'.repeat(5000) });
    const { messages } = (await app.inject({ method: 'GET', url: `/api/messages?a=${w1}&b=${boss}` })).json() as { messages: AgentMessageRecord[] };
    expect(messages[0]!.text).toHaveLength(2000);
    expect((await app.inject({ method: 'GET', url: '/api/messages' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/messages?a=${w1}&limit=500` })).statusCode).toBe(400);
  });

  it('does not log messages that were refused', async () => {
    const { rt, boss, w1 } = await setup();
    rt.manager.updateSettings({ messagePolicy: 'orchestrator' });
    const w2 = rt.manager.listAgents().find((a) => a.config.name === 'tester')!.config.id;
    expect(rt.console.message(w1, { to: 'tester', text: 'nope' })).toMatch(/^error: not allowed/);
    expect(rt.console.message(w1, { to: 'ghost', text: 'nope' })).toMatch(/^error: no agent/);
    expect(rt.manager.messages(w1, w2, 10)).toEqual([]);
    expect(rt.manager.messages(w1, boss, 10)).toEqual([]);
  });
});

describe('timeline', () => {
  it('records started, milestones, messages, requests, handoff notes, finished and revived, newest first', async () => {
    const { rt, app, boss, w1 } = await setup();
    await idle(rt, w1);
    rt.console.board(w1, { add: ['Draft intro', 'Write body', 'Edit'] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }] });
    rt.console.message(w1, { to: 'boss', text: 'hey' });
    rt.console.request(w1, { title: 'Which site first?', kind: 'question' });
    rt.console.handoffNote(w1, 'notes');
    rt.console.request(w1, { title: 'Need a decision', kind: 'approval' });
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/finish` });
    await app.inject({ method: 'POST', url: `/api/agents/${w1}/revive` });

    const res = await app.inject({ method: 'GET', url: `/api/agents/${w1}/timeline` });
    expect(res.statusCode).toBe(200);
    const { events } = res.json() as { events: TimelineEvent[] };
    expect(events.map((e) => e.kind)).toEqual(['revived', 'finished', 'request', 'handoff', 'request', 'message_sent', 'milestone', 'milestone', 'started']);
    const byKind = (k: string) => events.filter((e) => e.kind === k);
    expect(byKind('milestone')[0]!.text).toBe('Done 2 of 3: Write body');
    expect(byKind('message_sent')[0]).toMatchObject({ text: 'Messaged boss', otherAgentId: boss });
    expect(byKind('request').map((e) => e.text)).toEqual(['Asked you: Need a decision', 'Asked you: Which site first?']);
    expect(byKind('request')[1]!.otherAgentId).toBeUndefined();
    expect(byKind('finished')[0]!.text).toBe('Marked as finished');
    for (const e of events) {
      expect(e.agentId).toBe(w1);
      expect(Date.parse(e.at)).not.toBeNaN();
      expect(e.text.length).toBeLessThanOrEqual(160);
    }

    // the recipient sees "message_received"
    expect(rt.manager.timeline(boss, 10).map((e) => [e.kind, e.otherAgentId])).toContainEqual(['message_received', w1]);
    // limit and unknown agent
    expect(((await app.inject({ method: 'GET', url: `/api/agents/${w1}/timeline?limit=3` })).json() as { events: unknown[] }).events).toHaveLength(3);
    expect((await app.inject({ method: 'GET', url: '/api/agents/nope/timeline' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${w1}/timeline?limit=0` })).statusCode).toBe(400);
  });

  it('broadcasts timeline.appended for each event', async () => {
    const { rt, w1 } = await setup();
    await idle(rt, w1);
    rt.console.board(w1, { add: ['a', 'b', 'c'] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }] });
    const live = rt.messages.filter((m): m is Extract<ServerMessage, { type: 'timeline.appended' }> => m.type === 'timeline.appended' && m.event.agentId === w1);
    expect(live.map((m) => m.event.kind)).toEqual(['started', 'milestone']);
    expect(live[1]!.event.text).toBe('Done 1 of 3: a');
  });

  it('GET /api/timeline: every agent, newest first, with the same limit rules', async () => {
    const { rt, app, boss, w1, w2 } = await setup();
    await idle(rt, w1);
    rt.console.board(w1, { add: ['a'] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }] });
    expect(rt.console.message(w2, { to: 'boss', text: 'hey' })).toBe('ok');
    await until(() => stateOf(rt, boss) === 'waiting');
    const res = await app.inject({ method: 'GET', url: '/api/timeline' });
    expect(res.statusCode).toBe(200);
    const { events } = res.json() as { events: TimelineEvent[] };
    expect(new Set(events.map((e) => e.agentId))).toEqual(new Set([boss, w1, w2]));
    const at = events.map((e) => Date.parse(e.at));
    expect([...at].sort((x, y) => y - x)).toEqual(at); // newest first
    expect(events).toEqual(rt.store.listTeamTimeline(500));
    expect(events.find((e) => e.agentId === w2 && e.kind === 'message_sent')).toMatchObject({ text: 'Messaged boss', otherAgentId: boss });
    expect(((await app.inject({ method: 'GET', url: '/api/timeline?limit=2' })).json() as { events: TimelineEvent[] }).events).toEqual(events.slice(0, 2));
    for (const limit of ['0', '501', 'x']) expect((await app.inject({ method: 'GET', url: `/api/timeline?limit=${limit}` })).statusCode).toBe(400);
  });

  it('a new milestone list is not a "reached" event, and a repeated done is not recorded twice', async () => {
    const { rt, w1 } = await setup();
    rt.console.board(w1, { add: ['a', 'b', 'c'] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }] });
    rt.console.board(w1, { update: [{ id: 'b1', status: 'done' }] });
    rt.console.board(w1, { add: ['x', 'y', 'z'] });
    expect(timelineKinds(rt, w1).filter((k) => k === 'milestone')).toHaveLength(1);
  });

  it('records a crash as an error line, and a config-change restart is not a second "started"', async () => {
    const { rt, w1 } = await setup();
    await idle(rt, w1);
    rt.manager.updateAgent(w1, { effort: 'high' });
    rt.manager.sendMessage(w1, 'after change', { origin: 'user' });
    await until(() => rt.manager.transcript(w1, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: after change'));
    expect(timelineKinds(rt, w1).filter((k) => k === 'started')).toHaveLength(1);
    rt.manager.sendMessage(w1, 'crash', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.interrupted === 'error');
    const err = rt.manager.timeline(w1, 10).filter((e) => e.kind === 'error').at(-1)!;
    expect(err.text).toMatch(/^Crashed: /);
  });
});

describe('settings: notifications', () => {
  it('default to DEFAULT_NOTIFICATIONS, save a full valid object, and reject invalid ones', async () => {
    const { rt, app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toMatchObject({ notifications: DEFAULT_NOTIFICATIONS });

    const next = { ...DEFAULT_NOTIFICATIONS, finished: { enabled: false, sound: true }, milestones: { enabled: true, sound: false, every: 3, scope: 'agent' }, when: 'always' };
    const res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { notifications: next } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ notifications: next });
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toMatchObject({ notifications: next });
    expect(rt.manager.getSettings().notifications).toEqual(next);
    expect(rt.manager.getSettings().permissionMode).toBe('bypassPermissions'); // other settings untouched

    for (const bad of [
      { ...next, when: 'sometimes' },
      { ...next, milestones: { ...next.milestones, every: 0 } },
      { ...next, milestones: { ...next.milestones, every: 101 } },
      { ...next, milestones: { ...next.milestones, scope: 'everyone' } },
      { ...next, waiting: { enabled: 'yes', sound: true } },
      { waiting: next.waiting },
    ]) {
      expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { notifications: bad } })).statusCode).toBe(400);
    }
    expect(rt.manager.getSettings().notifications).toEqual(next);
  });

  it('survive a restart (stored in the database)', async () => {
    const { rt, app } = await setup();
    const next = { ...DEFAULT_NOTIFICATIONS, errors: { enabled: true, sound: true } };
    await app.inject({ method: 'PATCH', url: '/api/settings', payload: { notifications: next } });
    expect(JSON.parse(rt.store.getSetting('notifications')!)).toEqual(next);
    rt.store.setSetting('notifications', '{ not json');
    expect(rt.manager.getSettings().notifications).toEqual(DEFAULT_NOTIFICATIONS); // garbage falls back to the defaults
  });
});

describe('GET /api/agents/:id/changes and /changes/diff', () => {
  const write = async (rt: TestRuntime, id: string, names: string) => {
    rt.manager.sendMessage(id, `write ${names}`, { origin: 'user' });
    await until(() => rt.manager.transcript(id, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text === `echo: write ${names}`) && stateOf(rt, id) === 'waiting');
  };

  it('lists the files the agent changed, newest first, and the diff of one file', async () => {
    const { rt, app, w1 } = await setup();
    expect((await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes` })).json()).toEqual({ files: [] });
    await write(rt, w1, 'site/index.html');
    await write(rt, w1, 'site/index.html app.js');
    const res = await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes` });
    expect(res.statusCode).toBe(200);
    const { files } = res.json() as AgentChangesResponse;
    expect(files.map((f) => f.label).sort()).toEqual(['app.js', 'site/index.html']);
    const page = files.find((f) => f.label === 'site/index.html')!;
    expect(page).toMatchObject({ created: true, added: 6, removed: 0 });
    expect(page.edits.map((e) => [e.tool, e.created, e.agentName])).toEqual([['Write', true, 'scraper'], ['Write', false, 'scraper']]);

    const diff = await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes/diff?path=${encodeURIComponent(page.path)}` });
    expect(diff.statusCode).toBe(200);
    const body = diff.json() as FileDiffResponse;
    expect(body).toMatchObject({ path: page.path, label: 'site/index.html' });
    expect(body.parts).toHaveLength(2);
    expect(body.parts[0]!.lines.every((l) => l.t === '+')).toBe(true);
    expect(body.parts[0]!.lines).toHaveLength(3);
    expect(body.parts[0]!.cut).toBe(0);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes/diff?path=nope.js` })).json()).toMatchObject({ label: 'nope.js', parts: [] });
  });

  it("an orchestrator's changes include its workers'", async () => {
    const { rt, app, boss } = await setup();
    rt.console.spawn(boss, { owns: ['page.html'], name: 'maker', task: 'write page.html' });
    const maker = rt.manager.listAgents().find((a) => a.config.name === 'maker')!.config.id;
    await until(() => rt.manager.transcript(maker, 0, 1000).items.some((i) => i.kind === 'tool_result'));
    await until(() => (rt.manager.changes(boss).files.length === 1));
    const { files } = (await app.inject({ method: 'GET', url: `/api/agents/${boss}/changes` })).json() as AgentChangesResponse;
    expect(files.map((f) => [f.label, f.edits[0]!.agentName])).toEqual([['page.html', 'maker']]);
  });

  it('a missing or empty path is a 400; an unknown agent is a 404', async () => {
    const { app, w1 } = await setup();
    expect((await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes/diff` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${w1}/changes/diff?path=` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/agents/ghost/changes' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/agents/ghost/changes/diff?path=a.js' })).statusCode).toBe(404);
  });
});
