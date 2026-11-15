import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { InboxItem, ServerMessage } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { AUTO_APPROVED_COMMENT, isBypass, isConsoleTool, pendingPermissionPrompts } from './bypass.js';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

/** Two free workers (their requests reach the user inbox) on the fake CLI, with the global switch set to `mode`. */
function setup(mode: 'manual' | 'plan' | 'bypassPermissions' = 'manual') {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const a = rt.manager.createAgent({ name: 'researcher', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  const b = rt.manager.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  rt.manager.updateSettings({ permissionMode: mode });
  return { rt, svc: rt.console, a, b };
}

const inboxEvents = (rt: TestRuntime) => rt.messages.filter((m): m is Extract<ServerMessage, { type: 'inbox.updated' }> => m.type === 'inbox.updated');
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const argOf = (rt: TestRuntime, id: string, flag: string) => {
  const args = rt.manager.inspect(id).launch!.args;
  return args[args.indexOf(flag) + 1];
};
const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;

function item(over: Partial<InboxItem>): InboxItem {
  return {
    id: 'x', agentId: 'a', kind: 'approval', title: 't', detail: null, tool: 'Bash', status: 'pending', comment: null,
    createdAt: '', resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false, ...over,
  };
}

describe('pure helpers', () => {
  it('only bypassPermissions is Bypass', () => {
    expect(isBypass('bypassPermissions')).toBe(true);
    for (const m of ['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan']) expect(isBypass(m)).toBe(false);
  });

  it('the console server own tools are recognised by their full MCP name only', () => {
    for (const t of ['request', 'finish', 'message', 'board', 'spawn', 'handoff_note', 'approve']) expect(isConsoleTool(`mcp__console__${t}`)).toBe(true);
    for (const t of ['Bash', 'Write', 'request', 'mcp__other__request', 'mcp__consoles__request', 'mcp__console', 'xmcp__console__request']) expect(isConsoleTool(t)).toBe(false);
  });

  it('picks pending blocking approvals and nothing else', () => {
    const keep = item({ id: 'p1' });
    const items = [
      keep,
      item({ id: 'answered', status: 'approved' }),
      item({ id: 'expired', status: 'expired' }),
      item({ id: 'ask-approval', blocking: false }), // a `request` of kind approval: accept/veto
      item({ id: 'question', kind: 'question', blocking: false, tool: null }),
      item({ id: 'suggestion', kind: 'suggestion', blocking: false, tool: null }),
      item({ id: 'note', kind: 'system', blocking: false, tool: null }),
    ];
    expect(pendingPermissionPrompts(items)).toEqual([keep]);
  });
});

describe('switching to Bypass', () => {
  it('approves exactly the waiting permission prompts, wakes their tool calls, and leaves requests alone', async () => {
    const { rt, svc, a, b } = setup();
    const p1 = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'ls' } }).id;
    const p2 = svc.approveStart(b, { tool_name: 'Write', input: { file_path: '/x' } }).id;
    const waiting = svc.approveWait(a, p1, 5000);
    const q = svc.request(a, { title: 'Which site?', kind: 'question' }).split(' ')[1]!;
    const s = svc.request(a, { title: 'Hire a tester', kind: 'suggestion' }).split(' ')[1]!;
    const ap = svc.request(b, { title: 'Use Postgres', kind: 'approval' }).split(' ')[1]!;
    const before = inboxEvents(rt).length;

    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });

    expect(await waiting).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    expect(await svc.approveWait(b, p2, 10)).toEqual({ behavior: 'allow', updatedInput: { file_path: '/x' } });
    const all = svc.list();
    for (const id of [p1, p2]) expect(all.find((i) => i.id === id)).toMatchObject({ status: 'approved', comment: AUTO_APPROVED_COMMENT });
    expect(all.find((i) => i.id === p1)?.resolvedAt).not.toBeNull();
    for (const id of [q, s, ap]) expect(all.find((i) => i.id === id)).toMatchObject({ status: 'pending', comment: null });
    // the UI hears about each resolved card like a normal resolve
    const events = inboxEvents(rt).slice(before);
    expect(events.map((e) => [e.item.id, e.item.status]).sort()).toEqual([[p1, 'approved'], [p2, 'approved']].sort());
    // an allow carries no text and nobody asked the agent anything, so nothing is sent to it
    expect(userTexts(rt, a)).toEqual([]);
  });

  it('does nothing when no prompt is waiting, and a prompt already answered is not touched', () => {
    const { rt, svc, a } = setup();
    const id = svc.approveStart(a, { tool_name: 'Bash', input: {} }).id;
    svc.resolve(id, 'deny', 'no');
    const events = inboxEvents(rt).length;
    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });
    expect(svc.list().find((i) => i.id === id)).toMatchObject({ status: 'denied', comment: 'no' });
    expect(inboxEvents(rt)).toHaveLength(events);
  });

  it('other settings, and other modes, approve nothing', () => {
    const { rt, svc, a } = setup();
    const id = svc.approveStart(a, { tool_name: 'Bash', input: {} }).id;
    rt.manager.updateSettings({ maxConcurrentAgents: 6 });
    rt.manager.updateSettings({ permissionMode: 'acceptEdits' });
    expect(svc.list().find((i) => i.id === id)?.status).toBe('pending');
  });

  it('works through PATCH /api/settings', async () => {
    const { rt, svc, a } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const id = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'ls' } }).id;
    const res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { permissionMode: 'bypassPermissions' } });
    expect(res.statusCode).toBe(200);
    expect(svc.list().find((i) => i.id === id)).toMatchObject({ status: 'approved', comment: AUTO_APPROVED_COMMENT });
  });
});

describe('the console own tools never wait for the user', () => {
  it('Plan mode prompts for them even with --allowedTools, so the prompt is allowed at once without a card; Bash still waits', async () => {
    for (const mode of ['manual', 'plan'] as const) {
      const { rt, svc, a } = setup(mode);
      rt.manager.updateSettings({ permissionMode: mode });
      const input = { title: 'test?', kind: 'question' };
      const own = svc.approveStart(a, { tool_name: 'mcp__console__request', input }).id;
      expect(svc.list()).toEqual([]);
      expect(inboxEvents(rt)).toEqual([]);
      expect(await svc.approveWait(a, own, 10)).toEqual({ behavior: 'allow', updatedInput: input });
      const bash = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'rm -rf x' } }).id;
      expect(svc.list({ status: 'pending' }).map((i) => [i.id, i.tool, i.blocking])).toEqual([[bash, 'Bash', true]]);
      expect(await svc.approveWait(a, bash, 10)).toBeNull();
    }
  });
});

describe('a prompt that arrives while Bypass is set', () => {
  it('is allowed at once and never reaches the inbox', async () => {
    const { rt, svc, a } = setup('bypassPermissions');
    const { id } = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'npm test' } });
    expect(svc.list()).toEqual([]);
    expect(inboxEvents(rt)).toEqual([]);
    expect(await svc.approveWait(a, id, 10)).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' } });
    expect(await svc.approveWait(a, id, 10)).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' } }); // a retried poll
  });

  it('only the asking agent can read the answer, and it is dropped when that agent stops', async () => {
    const { svc, a, b } = setup('bypassPermissions');
    const { id } = svc.approveStart(a, { tool_name: 'Bash', input: {} });
    await expect(svc.approveWait(b, id, 5)).rejects.toThrow(/not found/);
    svc.onAgentStopped(a);
    await expect(svc.approveWait(a, id, 5)).rejects.toThrow(/not found/);
  });

  it('switching away makes new prompts wait for the user again, without touching the ones already allowed', async () => {
    const { rt, svc, a } = setup('bypassPermissions');
    const auto = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'one' } }).id;
    rt.manager.updateSettings({ permissionMode: 'manual' });
    expect(await svc.approveWait(a, auto, 10)).toMatchObject({ behavior: 'allow' });
    const next = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'two' } }).id;
    expect(svc.list({ status: 'pending' }).map((i) => i.id)).toEqual([next]);
    expect(await svc.approveWait(a, next, 10)).toBeNull();
  });

  it('over HTTP: POST answers allow, GET returns it immediately', async () => {
    const { rt, svc, a } = setup('bypassPermissions');
    const app = await buildTestApp(rt);
    apps.push(app);
    const headers = { 'x-agent-id': a, 'x-agent-token': svc.tokenFor(a) };
    const start = await app.inject({ method: 'POST', url: '/api/console/approve', headers, payload: { tool_name: 'Bash', input: { command: 'echo hi' } } });
    expect(start.statusCode).toBe(200);
    const { id } = start.json() as { id: string };
    const got = await app.inject({ method: 'GET', url: `/api/console/approve/${id}?waitMs=5000`, headers });
    expect(got.json()).toEqual({ done: true, result: { behavior: 'allow', updatedInput: { command: 'echo hi' } } });
    expect(svc.list()).toEqual([]);
  });
});

describe('the running process picks Bypass up at a turn boundary', () => {
  it('a turn in progress is never cut; the next message restarts it on the same session without the prompt tool', async () => {
    const { rt, a } = setup();
    rt.manager.sendMessage(a, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, a) === 'working');
    const pid = rt.manager.inspect(a).pid;
    const session = rt.manager.getAgent(a).status.sessionId;
    expect(argOf(rt, a, '--permission-prompt-tool')).toBe('mcp__console__approve');

    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });
    expect(rt.manager.inspect(a).pid).toBe(pid); // still the same process mid-turn

    await until(() => stateOf(rt, a) === 'waiting');
    expect(rt.manager.inspect(a).pid).toBe(pid); // the turn finished on it, and an idle agent is not relaunched for nothing
    expect(rt.manager.getAgent(a).status.sessionId).toBe(session);

    rt.manager.sendMessage(a, 'next', { origin: 'user' });
    await until(() => rt.manager.inspect(a).pid !== pid && stateOf(rt, a) === 'waiting');
    const args = rt.manager.inspect(a).launch!.args;
    expect(argOf(rt, a, '--permission-mode')).toBe('bypassPermissions');
    expect(args).not.toContain('--permission-prompt-tool');
    expect(argOf(rt, a, '--resume')).toBe(session);
    expect(rt.manager.getAgent(a).status.sessionId).toBe(session);
  });

  it('a message sent mid-turn waits for the turn to end, then goes to the restarted process', async () => {
    const { rt, a } = setup();
    rt.manager.sendMessage(a, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, a) === 'working' && rt.manager.getAgent(a).status.queued === 0); // taken up
    const pid = rt.manager.inspect(a).pid;
    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });
    rt.manager.sendMessage(a, 'after', { origin: 'user' });
    expect(rt.manager.inspect(a).pid).toBe(pid);
    expect(rt.manager.getAgent(a).status.queued).toBe(1);
    await until(() => rt.manager.inspect(a).pid !== pid && userTexts(rt, a).includes('after') && stateOf(rt, a) === 'waiting');
    expect(argOf(rt, a, '--permission-mode')).toBe('bypassPermissions');
    expect(rt.manager.getAgent(a).status.queued).toBe(0);
  });

  it('a turn blocked on a prompt is released by the switch and then ends on the old process', async () => {
    const { rt, svc, a } = setup();
    rt.manager.sendMessage(a, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, a) === 'working');
    const pid = rt.manager.inspect(a).pid;
    const id = svc.approveStart(a, { tool_name: 'Bash', input: { command: 'ls' } }).id;
    const waiting = svc.approveWait(a, id, 5000); // what the approve tool of the old process is doing
    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });
    expect(await waiting).toMatchObject({ behavior: 'allow' });
    // more calls in the same turn, still on the old process, are allowed on arrival
    const later = svc.approveStart(a, { tool_name: 'Write', input: {} }).id;
    expect(await svc.approveWait(a, later, 10)).toMatchObject({ behavior: 'allow' });
    expect(svc.list({ status: 'pending' })).toEqual([]);
    await until(() => stateOf(rt, a) === 'waiting');
    expect(rt.manager.inspect(a).pid).toBe(pid);
  });

  it('a paused agent picks it up when it is resumed', async () => {
    const { rt, a } = setup();
    rt.manager.sendMessage(a, 'first', { origin: 'user' });
    await until(() => stateOf(rt, a) === 'waiting');
    const pid = rt.manager.inspect(a).pid;
    rt.manager.pause(a);
    rt.manager.updateSettings({ permissionMode: 'bypassPermissions' });
    rt.manager.sendMessage(a, 'held message', { origin: 'user' });
    expect(rt.manager.inspect(a).pid).toBe(pid);
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).includes('held message') && stateOf(rt, a) === 'waiting');
    expect(rt.manager.inspect(a).pid).not.toBe(pid);
    expect(rt.manager.inspect(a).launch!.args).not.toContain('--permission-prompt-tool');
  });
});
