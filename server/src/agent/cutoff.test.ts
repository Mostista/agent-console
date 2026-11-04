import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WEEKLY_CUTOFF_DEFAULT, type InboxItem, type Settings, type UsageSummary } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

// The weekly cutoff (docs/autonomy-plan.md T2). The fake CLI replays test/fixtures/rate-limit-97.jsonl, a real-shaped
// rate_limit_event with the week at 97% and a reset at 2026-11-04T12:00Z, when it is sent "fixture rate-limit-97.jsonl".
// The runtime clock is injected and starts before that reset, so the cutoff is live; moving it past the reset lifts it.

const T0 = Date.parse('2026-10-30T12:00:00Z');
const RESET = Date.parse('2026-11-04T12:00:00Z');
const FIXTURE = 'fixture rate-limit-97.jsonl';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(options: { dbFile?: string; dataDir?: string } = {}) {
  process.env.LOG_LEVEL = 'silent';
  const clock = { now: T0 };
  const rt = makeRuntime({ ...options, now: () => clock.now });
  runtimes.push(rt);
  return { rt, clock };
}

const mk = (rt: TestRuntime, name: string, extra: Record<string, unknown> = {}) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5', ...extra }).config.id;
const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const heldItems = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.filter((i) => i.kind === 'status' && i.status === 'held');
const notes = (rt: TestRuntime): InboxItem[] => rt.console.list().filter((i) => i.kind === 'system');
const usageMessages = (rt: TestRuntime) => rt.messages.flatMap((m) => (m.type === 'usage.updated' ? [m.usage] : []));

/** Sends the fixture to `id` and waits for the cutoff to be on and every process gone. */
async function trip(rt: TestRuntime, id: string): Promise<void> {
  rt.manager.sendMessage(id, FIXTURE);
  await until(() => rt.manager.isCutOff());
  await until(() => rt.manager.listAgents().every((a) => a.status.state !== 'working' && a.status.state !== 'starting'));
}

const REFUSAL = /^weekly cutoff: usage is at 97%, resets \w{3} \d{1,2} \w{3} \d{2}:\d{2}$/;

describe('weekly cutoff: a rate_limit_event at 97% stops everything', () => {
  it('stops every running and queued agent with a process stop, marks the console cut off until the reset, and files one inbox note', async () => {
    const { rt } = setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 2 });
    expect(rt.manager.getSettings().weeklyCutoff).toBe(WEEKLY_CUTOFF_DEFAULT);
    const hanging = mk(rt, 'hanging');
    const reporter = mk(rt, 'reporter');
    const queued = mk(rt, 'queued');
    const idle = mk(rt, 'idle');
    rt.manager.sendMessage(hanging, 'hang');
    await until(() => stateOf(rt, hanging) === 'working');
    rt.manager.sendMessage(reporter, FIXTURE);
    await until(() => stateOf(rt, reporter) === 'working');
    expect(rt.manager.sendMessage(queued, 'later').queued).toBe(true); // no free slot
    await until(() => rt.manager.isCutOff());

    const usage = rt.manager.usage();
    expect(usage.windows.sevenDay).toEqual({ utilization: 0.97, resetsAt: '2026-11-04T12:00:00.000Z' });
    expect(usage.cutoff).toMatchObject({ utilization: 0.97, cutoff: 0.96, resetsAt: '2026-11-04T12:00:00.000Z', since: new Date(T0).toISOString() });

    await until(() => stateOf(rt, hanging) === 'stopped' && stateOf(rt, reporter) === 'stopped');
    expect(rt.manager.inspect(hanging).pid).toBeUndefined(); // the process is gone, not waiting for a turn boundary
    expect(rt.manager.inspect(reporter).pid).toBeUndefined();
    expect(rt.manager.getAgent(queued).status.queued).toBe(0); // its queued message was dropped, like pause-all
    expect(stateOf(rt, queued)).toBe('idle');
    expect(stateOf(rt, idle)).toBe('idle');
    expect(rt.manager.listAgents().every((a) => !a.status.paused)).toBe(true); // a cutoff is not a pause
    expect(rt.manager.isPaused).toBe(false);

    await until(() => notes(rt).length === 1);
    const [note] = notes(rt);
    expect(note).toMatchObject({ kind: 'system', agentId: reporter, status: 'expired' });
    expect(note!.title).toBe('Weekly cutoff: usage is at 97%, everything stopped');
    expect(note!.detail).toMatch(/reached 97% \(the cutoff is 96%\)\. Stopped 3 agents \(/);
    expect(note!.detail).toMatch(/refused until it resets \w{3} 4 Nov \d{2}:\d{2}; messages agents send meanwhile are held/);
    // The UI learns about it over the websocket.
    expect(usageMessages(rt).some((u: UsageSummary) => u.cutoff?.utilization === 0.97)).toBe(true);
  });

  it('refuses every start, user message and spawn with "weekly cutoff: usage is at 97%, resets <date>"', async () => {
    const { rt } = setup();
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const worker = mk(rt, 'worker', { role: 'worker', reportsTo: boss });
    await trip(rt, boss);

    // the user (a start of a stopped agent, and a message to an idle one)
    expect(() => rt.manager.sendMessage(boss, 'hello')).toThrow(REFUSAL);
    expect(() => rt.manager.sendMessage(worker, 'hello')).toThrow(REFUSAL);
    expect(stateOf(rt, worker)).toBe('idle');
    // the agents' tools
    expect(rt.console.message(boss, { to: 'worker', text: 'go' })).toMatch(REFUSAL);
    expect(rt.console.spawn(boss, { name: 'scout', task: 'look around' })).toMatch(REFUSAL);
    expect(() => rt.manager.spawnSubagent(boss, { name: 'scout', task: 'look around', model: 'haiku' })).toThrow(REFUSAL);
    expect(rt.manager.listAgents().map((a) => a.config.name).sort()).toEqual(['boss', 'worker']); // nothing was made
    expect(userTexts(rt, worker)).toEqual([]);
    // the refusal did not count against the loop guard: once the cutoff lifts the same message goes through
    expect(rt.manager.cutoffRefusal()).toMatch(REFUSAL);
  });

  it('the user\'s side gets a 409 weekly_cutoff, and the setting is validated', async () => {
    const { rt } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const a = mk(rt, 'a');
    const bad = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { weeklyCutoff: 0.3 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/between 0.5 and 1/);
    const ok = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { weeklyCutoff: 0.9 } });
    expect(ok.json<Settings>().weeklyCutoff).toBe(0.9);
    await trip(rt, a);
    const res = await app.inject({ method: 'POST', url: `/api/agents/${a}/messages`, payload: { text: 'hi' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'weekly_cutoff', message: expect.stringMatching(REFUSAL) });
    expect((await app.inject('/api/usage')).json<UsageSummary>().cutoff?.utilization).toBe(0.97);
  });

  it('holds what the console and agents send meanwhile (like pause-all) and releases it when the reset time has passed', async () => {
    const { rt, clock } = setup();
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const worker = mk(rt, 'worker', { role: 'worker', reportsTo: boss });
    await trip(rt, boss);

    rt.manager.sendMessage(worker, 'one', { automated: true });
    rt.manager.sendMessage(boss, 'two', { automated: true });
    rt.manager.sendMessage(worker, 'three', { automated: true });
    await new Promise((r) => setTimeout(r, 150));
    expect(stateOf(rt, worker)).toBe('idle'); // nothing started
    expect(stateOf(rt, boss)).toBe('stopped');
    expect(rt.manager.getAgent(worker).status.queued).toBe(2);
    expect(heldItems(rt, worker)).toHaveLength(2);
    expect(heldItems(rt, worker)[0]).toMatchObject({ status: 'held', detail: 'weekly cutoff' });
    // neither resume nor resume-all moves anything while cut off
    expect(rt.manager.resumeAll()).toBe(0);
    rt.manager.resume(worker);
    expect(rt.manager.getAgent(worker).status.queued).toBe(2);

    // the week resets: the next look at the console lifts the cutoff and delivers everything in order
    clock.now = RESET + 1000;
    expect(rt.manager.usage().cutoff).toBeNull();
    expect(rt.manager.isCutOff()).toBe(false);
    await until(() => userTexts(rt, worker).length === 2 && userTexts(rt, boss).length === 2);
    expect(userTexts(rt, worker)).toEqual(['one', 'three']);
    expect(userTexts(rt, boss)[1]).toBe('two');
    expect(rt.manager.cutoffRefusal()).toBeNull();
    expect(rt.manager.sendMessage(worker, 'four').queued).toBe(false); // the user can write again
  });

  it('a later event under the cutoff (an agent finishing its turn as it is stopped) lifts it and releases the held messages', async () => {
    const { rt } = setup();
    const slow = mk(rt, 'slow');
    const reporter = mk(rt, 'reporter');
    const other = mk(rt, 'other');
    rt.manager.sendMessage(slow, 'slow'); // a 400 ms turn whose own rate_limit_event reads 40%
    await until(() => stateOf(rt, slow) === 'working');
    rt.manager.sendMessage(reporter, FIXTURE);
    await until(() => rt.manager.isCutOff());
    rt.manager.sendMessage(other, 'held one', { automated: true });
    expect(rt.manager.getAgent(other).status.queued).toBe(1);
    // the stop closes the slow agent's stdin; its turn still ends within the grace period and reports the week at 40%
    await until(() => !rt.manager.isCutOff());
    expect(rt.manager.usage().windows.sevenDay?.utilization).toBe(0.4);
    await until(() => userTexts(rt, other).includes('held one'));
    expect(notes(rt)).toHaveLength(1); // the note was written once
  });

  it('moving the setting re-measures the last window: lowered under it stops everything, raised above it lifts the cutoff', async () => {
    const { rt } = setup();
    rt.manager.updateSettings({ weeklyCutoff: 0.99 });
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, FIXTURE);
    await until(() => stateOf(rt, a) === 'waiting');
    expect(rt.manager.isCutOff()).toBe(false); // 97% is under a 99% cutoff
    expect(rt.manager.usage().cutoff).toBeNull();

    rt.manager.updateSettings({ weeklyCutoff: 0.9 });
    expect(rt.manager.isCutOff()).toBe(true);
    expect(rt.manager.usage().cutoff).toMatchObject({ utilization: 0.97, cutoff: 0.9 });
    expect(notes(rt)).toHaveLength(1); // written at once
    expect(notes(rt)[0]!.detail).toMatch(/the cutoff is 90%\)\. No agent was running\./);
    expect(stateOf(rt, a)).toBe('waiting'); // idle between turns: nothing to stop (as pause-all), and nothing can reach it
    expect(() => rt.manager.sendMessage(a, 'x')).toThrow(REFUSAL);

    rt.manager.sendMessage(a, 'after', { automated: true });
    rt.manager.updateSettings({ weeklyCutoff: 0.99 });
    expect(rt.manager.isCutOff()).toBe(false);
    await until(() => userTexts(rt, a).includes('after'));
  });

  it('an agent the user paused keeps its held messages through the cutoff and its release', async () => {
    const { rt, clock } = setup();
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    rt.manager.pause(a);
    rt.manager.sendMessage(a, 'while paused');
    await trip(rt, b);
    rt.manager.sendMessage(a, 'while cut off', { automated: true });
    expect(rt.manager.getAgent(a).status.queued).toBe(2);
    clock.now = RESET + 1000;
    expect(rt.manager.isCutOff()).toBe(false);
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.manager.getAgent(a)).toMatchObject({ status: { paused: true, queued: 2, state: 'idle' } });
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).length === 2);
    expect(userTexts(rt, a)).toEqual(['while paused', 'while cut off']);
  });

  it('a cutoff survives a server restart (the last window on record is still past the cutoff and unreset)', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-cutoff-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = setup({ dbFile, dataDir });
    const a = mk(first.rt, 'a');
    await trip(first.rt, a);
    await first.rt.manager.shutdown();
    first.rt.store.close();
    runtimes.splice(runtimes.indexOf(first.rt), 1);

    const second = setup({ dbFile, dataDir });
    expect(second.rt.manager.isCutOff()).toBe(true);
    expect(second.rt.manager.usage().cutoff).toMatchObject({ utilization: 0.97, resetsAt: '2026-11-04T12:00:00.000Z' });
    expect(() => second.rt.manager.sendMessage(a, 'hello')).toThrow(REFUSAL);
    second.clock.now = RESET + 1;
    expect(second.rt.manager.isCutOff()).toBe(false);
  });
});
