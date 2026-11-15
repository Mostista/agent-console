import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { InboxItem, ServerMessage } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { PROTOCOL_NOTE } from './protocol.js';
import { ConsoleService } from './service.js';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

/** An orchestrator, two workers under it, a free worker and a reviewer, on the fake CLI. */
function team(manual = false) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const m = rt.manager;
  if (manual) m.updateSettings({ permissionMode: 'manual' });
  const orch = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const w1 = m.createAgent({ name: 'scraper', role: 'worker', reportsTo: orch }).config.id;
  const w2 = m.createAgent({ name: 'tester', role: 'worker', reportsTo: orch }).config.id;
  const free = m.createAgent({ name: 'loner', role: 'worker' }).config.id;
  const rev = m.createAgent({ name: 'judge', role: 'reviewer' }).config.id;
  return { rt, svc: rt.console, orch, w1, w2, free, rev };
}

const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const inboxEvents = (rt: TestRuntime) => rt.messages.filter((m): m is Extract<ServerMessage, { type: 'inbox.updated' }> => m.type === 'inbox.updated');

async function appFor(rt: TestRuntime): Promise<FastifyInstance> {
  const app = await buildTestApp(rt);
  apps.push(app);
  return app;
}

describe('the board', () => {
  it('is stored, broadcast in agent.updated and survives a reload', () => {
    const { rt, svc, w1 } = team();
    expect(svc.board(w1, { add: ['plan', 'build', 'test'] })).toBe('ok 0/3, open: b1 plan; b2 build; b3 test');
    expect(svc.board(w1, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'doing' }] })).toBe('ok 1/3, open: b2 build; b3 test');
    const status = rt.manager.getAgent(w1).status;
    expect(status.board).toEqual({
      items: [
        { id: 'b1', title: 'plan', status: 'done' },
        { id: 'b2', title: 'build', status: 'doing' },
        { id: 'b3', title: 'test', status: 'todo' },
      ],
      next: 4,
    });
    const last = [...rt.messages].reverse().find((m) => m.type === 'agent.updated' && m.agent.config.id === w1);
    expect(last?.type === 'agent.updated' && last.agent.status.board?.items.map((i) => i.status)).toEqual(['done', 'doing', 'todo']);
    expect(rt.store.listAgents().find((a) => a.config.id === w1)?.board).toEqual(status.board);
  });

  it('answers a bad call with a short error and changes nothing', () => {
    const { rt, svc, w1 } = team();
    expect(svc.board(w1, { update: { id: 'b9', status: 'done' } })).toMatch(/^error:/);
    expect(svc.board(w1, { add: 'not a list of titles' as never, update: 'x' as never })).toMatch(/^error:/);
    expect(rt.manager.getAgent(w1).status.board).toBeNull();
  });
});

describe('request routing', () => {
  it('an orchestrator, reviewer or worker without an orchestrator asks the user', () => {
    const { rt, svc, orch, rev, free } = team();
    for (const id of [orch, rev, free]) expect(svc.request(id, { title: `from ${id}`, kind: 'question' })).toMatch(/^ok [0-9a-f]{10}$/);
    const items = svc.list({ status: 'pending' });
    expect(items.map((i) => i.agentId).sort()).toEqual([orch, rev, free].sort());
    expect(items.every((i) => !i.blocking && i.status === 'pending')).toBe(true);
    expect(inboxEvents(rt)).toHaveLength(3);
  });

  it('a worker with an orchestrator is routed to it as a message and never reaches the inbox', async () => {
    const { rt, svc, orch, w1 } = team();
    const reply = svc.request(w1, { title: 'Which site first?', detail: 'two candidates', kind: 'question' });
    expect(reply).toMatch(/^ok [0-9a-f]{10} sent to boss$/);
    expect(svc.list()).toEqual([]);
    await until(() => userTexts(rt, orch).length === 1);
    expect(userTexts(rt, orch)[0]).toBe('[request from scraper] (question) Which site first? - two candidates');
  });

  it('rejects an empty title or an unknown kind', () => {
    const { svc, orch } = team();
    expect(svc.request(orch, { title: ' ', kind: 'question' })).toMatch(/^error: title/);
    expect(svc.request(orch, { title: 'x', kind: 'nope' })).toMatch(/^error: kind/);
    expect(svc.list()).toEqual([]);
  });
});

describe('resolving requests', () => {
  it('delivers the answer with the comment to the asking agent as a normal message', async () => {
    const { rt, svc, orch } = team();
    const id = svc.request(orch, { title: 'Use Postgres', kind: 'approval' }).split(' ')[1]!;
    const item = svc.resolve(id, 'accept', '  but pin v16 ');
    expect(item).toMatchObject({ status: 'accepted', comment: 'but pin v16', blocking: false });
    expect(item.resolvedAt).not.toBeNull();
    await until(() => userTexts(rt, orch).length === 1);
    expect(userTexts(rt, orch)[0]).toBe('[console] Your request "Use Postgres" was ACCEPTED. Comment: but pin v16');
    expect(inboxEvents(rt).at(-1)?.item.status).toBe('accepted');
  });

  it('a veto without a comment says VETOED only', async () => {
    const { rt, svc, rev } = team();
    const id = svc.request(rev, { title: 'Add a linter', kind: 'suggestion' }).split(' ')[1]!;
    svc.resolve(id, 'veto', null);
    await until(() => userTexts(rt, rev).length === 1);
    expect(userTexts(rt, rev)[0]).toBe('[console] Your request "Add a linter" was VETOED.');
  });

  it('starts an agent that is not running, and cannot be answered twice or with the wrong decision', async () => {
    const { rt, svc, orch } = team();
    expect(rt.manager.getAgent(orch).status.state).toBe('idle');
    const id = svc.request(orch, { title: 'T', kind: 'question' }).split(' ')[1]!;
    expect(() => svc.resolve(id, 'approve', null)).toThrow(/accept or veto/);
    svc.resolve(id, 'accept', null);
    expect(() => svc.resolve(id, 'veto', null)).toThrow(/already accepted/);
    await until(() => rt.manager.getAgent(orch).status.state === 'waiting');
    expect(() => svc.resolve('missing', 'accept', null)).toThrow(/not found/);
  });
});

describe('messages between agents', () => {
  it('delivers "[message from <name>] text" to the recipient and starts it', async () => {
    const { rt, svc, orch, w1 } = team();
    expect(svc.message(w1, { to: 'boss', text: 'done with step 1' })).toBe('ok');
    await until(() => userTexts(rt, orch).length === 1);
    expect(userTexts(rt, orch)[0]).toBe('[message from scraper] done with step 1');
    expect(svc.message(orch, { to: w1, text: 'good, next' })).toBe('ok'); // by id
    await until(() => userTexts(rt, w1).length === 1);
    expect(userTexts(rt, w1)[0]).toBe('[message from boss] good, next');
  });

  it('enforces who may talk to whom (team policy)', () => {
    const { rt, svc, orch, w1, w2, free, rev } = team();
    rt.manager.updateSettings({ messagePolicy: 'team' });
    expect(svc.message(w1, { to: 'tester', text: 'hi' })).toBe('ok'); // same orchestrator
    expect(svc.message(w1, { to: 'loner', text: 'hi' })).toMatch(/^error: not allowed/);
    expect(svc.message(w1, { to: 'judge', text: 'hi' })).toBe('ok'); // anyone may message a reviewer
    expect(svc.message(free, { to: 'boss', text: 'hi' })).toMatch(/Reports to/);
    expect(svc.message(rev, { to: 'loner', text: 'hi' })).toBe('ok'); // reviewer: anyone
    expect(svc.message(orch, { to: 'loner', text: 'hi' })).toMatch(/^error: not allowed/); // not on its team
    expect(svc.message(w2, { to: 'nobody', text: 'hi' })).toMatch(/^error: no agent/);
    expect(svc.message(w2, { to: 'tester', text: 'hi' })).toMatch(/yourself/);
    expect(svc.message(w2, { to: 'boss', text: ' ' })).toMatch(/text is required/);
  });

  it('changing the message policy does not make a running agent outdated (no restart, no cache loss)', async () => {
    const { rt, w1 } = team();
    rt.manager.sendMessage(w1, 'x', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.state === 'waiting');
    const base = rt.manager.updateAgent(w1, { name: 'scraper' }).appliesOnNextMessage;
    expect(base).toBe(false);
    for (const policy of ['team', 'orchestrator', 'anyone'] as const) {
      rt.manager.updateSettings({ messagePolicy: policy });
      expect(rt.manager.updateAgent(w1, { name: 'scraper' }).appliesOnNextMessage).toBe(false);
    }
  });

  it('defaults to anyone, and follows the orchestrator-only policy', () => {
    const { rt, svc, w1, free } = team();
    expect(rt.manager.getSettings().messagePolicy).toBe('anyone');
    expect(svc.message(free, { to: 'tester', text: 'hi' })).toBe('ok');
    rt.manager.updateSettings({ messagePolicy: 'orchestrator' });
    expect(svc.message(w1, { to: 'tester', text: 'hi' })).toMatch(/^error: not allowed/);
    expect(svc.message(w1, { to: 'boss', text: 'hi' })).toBe('ok');
  });

  it('answers "rate limited" with the time it lifts past 6 messages to the same peer in 5 minutes, and logs one quiet system card', () => {
    const { rt, svc, w1, w2 } = team();
    for (let i = 0; i < 6; i++) expect(svc.message(w1, { to: 'tester', text: `n${i}` })).toBe('ok');
    expect(svc.message(w1, { to: 'tester', text: 'again' })).toMatch(/^rate limited: you sent 6 messages to tester in 5 minutes\. The console will deliver this message after \d\d:\d\d; do not resend it/);
    expect(svc.message(w1, { to: 'tester', text: 'again' })).toMatch(/^rate limited: .*\(It replaces your earlier waiting message to tester\.\)$/);
    const notes = svc.list().filter((i) => i.kind === 'system');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ agentId: w1, status: 'expired', blocking: false });
    expect(notes[0]!.title).toMatch(/rate limited/);
    expect(notes[0]!.detail).toMatch(/wait until \d\d:\d\d/);
    expect(inboxEvents(rt).some((e) => e.item.kind === 'system')).toBe(true);
    expect(svc.list({ status: 'pending' })).toEqual([]);
    expect(() => svc.resolve(notes[0]!.id, 'accept', null)).toThrow(/cannot be answered/);
    // the limit is per pair: a reply from the other side, or a message to another peer, is fine
    expect(svc.message(w2, { to: 'scraper', text: 'ok' })).toBe('ok');
    expect(svc.message(w1, { to: 'judge', text: 'ok' })).toBe('ok');
  });

  it('a worker and its orchestrator are never rate limited: 20 messages each way in a row', () => {
    const { svc, orch, w1 } = team();
    for (let i = 0; i < 20; i++) {
      expect(svc.message(w1, { to: 'boss', text: `report ${i}` })).toBe('ok');
      expect(svc.message(orch, { to: 'scraper', text: `next ${i}` })).toBe('ok');
    }
    expect(svc.list().filter((i) => i.kind === 'system')).toEqual([]);
  });

  it('stops a ping-pong between peers after 3 round trips until the user speaks to one of them', () => {
    const { svc, free, rev } = team();
    for (let i = 0; i < 3; i++) {
      expect(svc.message(free, { to: 'judge', text: 'q' })).toBe('ok');
      expect(svc.message(rev, { to: 'loner', text: 'a' })).toBe('ok');
    }
    expect(svc.message(free, { to: 'judge', text: 'q' })).toMatch(/^blocked: you and judge have been going back and forth .* after \d\d:\d\d, or sooner if the user writes to either of you/);
    expect(svc.list().some((i) => i.kind === 'system' && /back and forth/.test(i.title))).toBe(true);
    svc.noteUserMessage(rev);
    expect(svc.message(free, { to: 'judge', text: 'q' })).toBe('ok');
  });

  it('a user answer to a card also resets the chain', () => {
    const { svc, free, rev } = team();
    for (let i = 0; i < 3; i++) {
      svc.message(free, { to: 'judge', text: 'q' });
      svc.message(rev, { to: 'loner', text: 'a' });
    }
    const id = svc.request(rev, { title: 'x', kind: 'question' }).split(' ')[1]!;
    svc.resolve(id, 'accept', null);
    expect(svc.message(free, { to: 'judge', text: 'q' })).toBe('ok');
  });
});

describe('handoff notes', () => {
  it('are stored', () => {
    const { rt, svc, w1 } = team();
    expect(svc.handoffNote(w1, 'state: halfway')).toBe('ok');
    expect(rt.store.latestHandoffNote(w1)?.text).toBe('state: halfway');
    expect(svc.handoffNote(w1, '')).toMatch(/^error/);
  });
});

describe('permission prompts (approve)', () => {
  it('waits for the answer, then returns allow with the original input', async () => {
    const { rt, svc, w1 } = team(true);
    const { id } = svc.approveStart(w1, { tool_name: 'Bash', input: { command: 'rm -rf dist', description: 'Clear dist' } });
    const item = svc.list({ status: 'pending' })[0]!;
    expect(item).toMatchObject({ id, agentId: w1, kind: 'approval', blocking: true, tool: 'Bash', title: 'Bash', agentSays: 'Clear dist', detail: 'rm -rf dist', longInput: false });
    expect(await svc.approveWait(w1, id, 10)).toBeNull(); // still waiting: the caller polls again
    const waiting = svc.approveWait(w1, id, 5000);
    svc.resolve(id, 'approve', null);
    expect(await waiting).toEqual({ behavior: 'allow', updatedInput: { command: 'rm -rf dist', description: 'Clear dist' } });
    expect(inboxEvents(rt).at(-1)?.item.status).toBe('approved');
  });

  it('deny returns the message with the comment', async () => {
    const { svc, w1 } = team(true);
    const { id } = svc.approveStart(w1, { tool_name: 'Write', input: { file_path: '/x/y.txt' } });
    expect(svc.list({ status: 'pending' })[0]).toMatchObject({ title: 'Write', agentSays: null, detail: '/x/y.txt' });
    svc.resolve(id, 'deny', 'not there');
    expect(await svc.approveWait(w1, id, 1000)).toEqual({ behavior: 'deny', message: 'The user denied this action. Comment: not there' });
  });

  it('only approve/deny answer it, and only the asking agent may wait on it', async () => {
    const { svc, w1, w2 } = team(true);
    const { id } = svc.approveStart(w1, { tool_name: 'Bash', input: { command: 'ls' } });
    expect(() => svc.resolve(id, 'accept', null)).toThrow(/approve or deny/);
    await expect(svc.approveWait(w2, id, 5)).rejects.toThrow(/not found/);
  });

  it('expires when the agent stops, and wakes the waiting call with a deny', async () => {
    const { rt, svc, w1 } = team(true);
    const { id } = svc.approveStart(w1, { tool_name: 'Bash', input: { command: 'ls' } });
    const waiting = svc.approveWait(w1, id, 5000);
    svc.onAgentStopped(w1);
    expect(await waiting).toMatchObject({ behavior: 'deny' });
    expect(svc.list().find((i) => i.id === id)?.status).toBe('expired');
    expect(inboxEvents(rt).at(-1)?.item.status).toBe('expired');
    expect(() => svc.resolve(id, 'approve', null)).toThrow(/already expired/);
  });

  it('a real agent exit expires its open prompt', async () => {
    const { rt, svc, w1 } = team(true);
    rt.manager.sendMessage(w1, 'slow', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.state === 'working');
    const { id } = svc.approveStart(w1, { tool_name: 'Bash', input: {} });
    await rt.manager.stop(w1);
    await until(() => svc.list().find((i) => i.id === id)?.status === 'expired');
  });

  it('prompts left open by a previous server are expired at start-up', () => {
    const { rt, svc, w1 } = team(true);
    svc.approveStart(w1, { tool_name: 'Bash', input: {} });
    svc.request(w1, { title: 'plain', kind: 'question' }); // routed to an orchestrator: not stored
    new ConsoleService({ store: rt.store, agents: rt.manager, broadcast: () => undefined });
    expect(rt.store.listInboxItems({ status: 'pending' })).toEqual([]);
    expect(rt.store.listInboxItems().map((i) => i.status)).toEqual(['expired']);
  });

  it('a comment on approve travels as a message, since an allow carries no text', async () => {
    const { rt, svc, w1 } = team(true);
    const { id } = svc.approveStart(w1, { tool_name: 'Bash', input: { command: 'ls' } });
    svc.resolve(id, 'approve', 'ok but be careful');
    await until(() => userTexts(rt, w1).length === 1);
    expect(userTexts(rt, w1)[0]).toBe('[console] You approved Bash. Comment: ok but be careful');
  });
});

describe('launch wiring', () => {
  const argOf = (rt: TestRuntime, id: string, flag: string) => {
    const args = rt.manager.inspect(id).launch!.args;
    return args[args.indexOf(flag) + 1];
  };
  const mcpFile = (rt: TestRuntime, id: string) => JSON.parse(fs.readFileSync(path.join(rt.dataDir, 'agents', id, 'mcp.json'), 'utf8')) as {
    mcpServers: { console: { command: string; args: string[]; env: Record<string, string> } };
  };

  it('every agent gets the console server: its id, a random token, the URL; no prompt tool in Bypass', async () => {
    const { rt, svc, w1, w2 } = team();
    rt.manager.sendMessage(w1, 'x', { origin: 'user' });
    rt.manager.sendMessage(w2, 'x', { origin: 'user' });
    await until(() => [w1, w2].every((id) => rt.manager.getAgent(id).status.state === 'waiting'));
    const args = rt.manager.inspect(w1).launch!.args;
    expect(args).toContain('--strict-mcp-config');
    expect(argOf(rt, w1, '--mcp-config')).toBe(path.join(rt.dataDir, 'agents', w1, 'mcp.json'));
    expect(args).not.toContain('--permission-prompt-tool');
    expect(argOf(rt, w1, '--allowedTools')).toBe('mcp__console');
    const c = mcpFile(rt, w1).mcpServers.console;
    expect(c.env.AGENT_ID).toBe(w1);
    expect(c.env.CONSOLE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(c.env.AGENT_TOKEN).toMatch(/^[0-9a-f]{64}$/);
    expect(c.env.AGENT_TOKEN).toBe(svc.tokenFor(w1));
    expect(c.env.AGENT_TOKEN).not.toBe(mcpFile(rt, w2).mcpServers.console.env.AGENT_TOKEN);
    expect(c.env.CONSOLE_APPROVE).toBeUndefined();
    expect(c.command).toBe(process.execPath);
  });

  it('outside Bypass the console approve tool answers permission prompts, and a mode change restarts on the next message', async () => {
    const { rt, w1 } = team();
    rt.manager.sendMessage(w1, 'x', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.state === 'waiting');
    const pid = rt.manager.inspect(w1).pid;
    expect(rt.manager.inspect(w1).launch!.args).not.toContain('--permission-prompt-tool');

    rt.manager.updateSettings({ permissionMode: 'manual' });
    rt.manager.sendMessage(w1, 'y', { origin: 'user' });
    await until(() => rt.manager.inspect(w1).pid !== pid && rt.manager.getAgent(w1).status.state === 'waiting');
    expect(argOf(rt, w1, '--permission-mode')).toBe('manual');
    expect(argOf(rt, w1, '--permission-prompt-tool')).toBe('mcp__console__approve');
    expect(argOf(rt, w1, '--allowedTools')).toBe('mcp__console');
    expect(mcpFile(rt, w1).mcpServers.console.env.CONSOLE_APPROVE).toBe('1');
  });

  it('appends the protocol note, naming the orchestrator for agents that report to one', async () => {
    const { rt, orch, w1 } = team();
    rt.manager.sendMessage(orch, 'x', { origin: 'user' });
    rt.manager.sendMessage(w1, 'x', { origin: 'user' });
    await until(() => [orch, w1].every((id) => rt.manager.getAgent(id).status.state === 'waiting'));
    expect(argOf(rt, w1, '--append-system-prompt')).toContain(PROTOCOL_NOTE);
    expect(argOf(rt, w1, '--append-system-prompt')).toMatch(/You report to boss\.$/);
    expect(argOf(rt, orch, '--append-system-prompt')).not.toContain('You report to');
    expect(PROTOCOL_NOTE.split(/\s+/).length).toBeLessThanOrEqual(110);
  });
});

describe('reportsTo', () => {
  it('must name an existing orchestrator other than the agent itself, and can be cleared', () => {
    const { rt, orch, w1, w2 } = team();
    expect(rt.manager.getAgent(w1).config.reportsTo).toBe(orch);
    expect(() => rt.manager.updateAgent(w1, { reportsTo: w2 })).toThrow(/orchestrator/);
    expect(() => rt.manager.updateAgent(orch, { reportsTo: orch })).toThrow(/itself/);
    expect(() => rt.manager.updateAgent(w1, { reportsTo: 'ghost' })).toThrow(/no agent/);
    expect(() => rt.manager.createAgent({ name: 'x', reportsTo: w2 })).toThrow(/orchestrator/);
    expect(rt.manager.updateAgent(w1, { reportsTo: null }).agent.config.reportsTo).toBeNull();
    expect(rt.store.getAgent(w1)?.config.reportsTo).toBeNull();
    expect(rt.manager.updateAgent(w1, { reportsTo: orch }).agent.config.reportsTo).toBe(orch);
    expect(rt.store.getAgent(w1)?.config.reportsTo).toBe(orch);
  });

  it('changes the protocol note, so a running agent restarts on its next message', async () => {
    const { rt, orch, w1 } = team();
    rt.manager.sendMessage(w1, 'x', { origin: 'user' });
    await until(() => rt.manager.getAgent(w1).status.state === 'waiting');
    const pid = rt.manager.inspect(w1).pid;
    expect(rt.manager.updateAgent(w1, { reportsTo: null }).appliesOnNextMessage).toBe(true);
    rt.manager.sendMessage(w1, 'y', { origin: 'user' });
    await until(() => rt.manager.inspect(w1).pid !== pid && rt.manager.getAgent(w1).status.state === 'waiting');
    expect(rt.manager.inspect(w1).launch!.args.join(' ')).not.toContain('You report to');
    void orch;
  });
});

describe('HTTP: inbox routes and token auth', () => {
  const asAgent = (id: string, token: string) => ({ 'x-agent-id': id, 'x-agent-token': token });

  it('rejects calls with no token, a wrong token, or another agent\'s token', async () => {
    const { rt, svc, w1, w2 } = team();
    const app = await appFor(rt);
    const post = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/api/console/board', headers, payload: { add: ['a', 'b', 'c'] } });
    expect((await post({})).statusCode).toBe(401);
    expect((await post(asAgent(w1, 'nope'))).statusCode).toBe(401);
    expect((await post(asAgent(w1, svc.tokenFor(w2)))).statusCode).toBe(401); // a token only works for its own agent
    expect((await post(asAgent('ghost', svc.tokenFor(w1)))).statusCode).toBe(401);
    expect(rt.manager.getAgent(w1).status.board).toBeNull();
    const ok = await post(asAgent(w1, svc.tokenFor(w1)));
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ text: 'ok 0/3, open: b1 a; b2 b; b3 c' });
    expect(rt.manager.getAgent(w1).status.board?.items.map((i) => i.title)).toEqual(['a', 'b', 'c']);
    // the browser API itself needs no token
    expect((await app.inject({ method: 'GET', url: '/api/inbox' })).statusCode).toBe(200);
  });

  it('request -> GET /api/inbox -> POST resolve, end to end', async () => {
    const { rt, svc, orch } = team();
    const app = await appFor(rt);
    const headers = asAgent(orch, svc.tokenFor(orch));
    const created = await app.inject({ method: 'POST', url: '/api/console/request', headers, payload: { title: 'Ship it?', detail: 'all green', kind: 'approval' } });
    const id = (created.json() as { text: string }).text.split(' ')[1]!;
    const pending = (await app.inject({ method: 'GET', url: '/api/inbox?status=pending' })).json() as InboxItem[];
    expect(pending.map((i) => i.id)).toEqual([id]);
    expect(pending[0]).toMatchObject({ agentId: orch, kind: 'approval', title: 'Ship it?', detail: 'all green', status: 'pending', blocking: false });

    const bad = await app.inject({ method: 'POST', url: `/api/inbox/${id}/resolve`, payload: { decision: 'maybe' } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({ method: 'POST', url: `/api/inbox/${id}/resolve`, payload: { decision: 'accept', comment: 'go' } });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { item: InboxItem }).item).toMatchObject({ status: 'accepted', comment: 'go' });
    expect((await app.inject({ method: 'POST', url: `/api/inbox/${id}/resolve`, payload: { decision: 'accept' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/inbox/zzz/resolve', payload: { decision: 'accept' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/inbox?status=pending' })).json()).toEqual([]);
    expect(((await app.inject({ method: 'GET', url: '/api/inbox' })).json() as InboxItem[]).map((i) => i.id)).toEqual([id]);
    expect((await app.inject({ method: 'GET', url: '/api/inbox?status=bogus' })).statusCode).toBe(400);
    await until(() => userTexts(rt, orch).length === 1);
  });

  it('approve over HTTP: POST opens the card, GET long-polls, resolve releases it', async () => {
    const { rt, svc, w1 } = team(true);
    const app = await appFor(rt);
    const headers = asAgent(w1, svc.tokenFor(w1));
    const start = await app.inject({ method: 'POST', url: '/api/console/approve', headers, payload: { tool_name: 'Bash', input: { command: 'echo hi' } } });
    const { id } = start.json() as { id: string };
    const early = await app.inject({ method: 'GET', url: `/api/console/approve/${id}?waitMs=20`, headers });
    expect(early.json()).toEqual({ done: false });
    const late = app.inject({ method: 'GET', url: `/api/console/approve/${id}?waitMs=5000`, headers });
    await app.inject({ method: 'POST', url: `/api/inbox/${id}/resolve`, payload: { decision: 'deny', comment: 'no' } });
    expect((await late).json()).toEqual({ done: true, result: { behavior: 'deny', message: 'The user denied this action. Comment: no' } });
  });

  it('a user message through the API resets the loop guard', async () => {
    const { rt, svc, free, rev } = team();
    const app = await appFor(rt);
    for (let i = 0; i < 3; i++) {
      svc.message(free, { to: 'judge', text: 'q' });
      svc.message(rev, { to: 'loner', text: 'a' });
    }
    expect(svc.message(free, { to: 'judge', text: 'q' })).toMatch(/^blocked: /);
    await app.inject({ method: 'POST', url: `/api/agents/${free}/messages`, payload: { text: 'carry on' } });
    expect(svc.message(free, { to: 'judge', text: 'q' })).toBe('ok');
  });

  it('PATCH and POST agents accept reportsTo and reject a non-orchestrator', async () => {
    const { rt, orch, w1, w2 } = team();
    const app = await appFor(rt);
    const ok = await app.inject({ method: 'POST', url: '/api/agents', payload: { name: 'newbie', role: 'worker', reportsTo: orch } });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as { config: { reportsTo: string } }).config.reportsTo).toBe(orch);
    const bad = await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { reportsTo: w2 } });
    expect(bad.statusCode).toBe(400);
    const cleared = await app.inject({ method: 'PATCH', url: `/api/agents/${w1}`, payload: { reportsTo: null } });
    expect((cleared.json() as { agent: { config: { reportsTo: string | null } } }).agent.config.reportsTo).toBeNull();
  });
});
