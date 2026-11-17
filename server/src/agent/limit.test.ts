import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WEEKLY_CUTOFF_DEFAULT, type InboxItem, type SendMessageResponse, type Settings, type UsageSummary } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { LIMIT_CONTINUE_GAP_MS, LIMIT_SLACK_MS } from './manager.js';
import { usageLimitKind } from './parser.js';

// C4: a usage limit is waited out: nothing starts, the UI says until when, interrupted agents continue at the reset.
// Two ways in: the weekly cutoff (a rate_limit_event at or past the `weeklyCutoff` setting; the fake CLI replays
// test/fixtures/rate-limit-97.jsonl, the week at 97% resetting 2026-11-04T12:00Z) and the plan's own refusal (the fake's "limit" turn
// ends with the real session-limit text after a warning-level rate_limit_event whose five-hour window resets 2026-10-30T00:30Z).

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(t0: number, options: { dbFile?: string; dataDir?: string } = {}) {
  process.env.LOG_LEVEL = 'silent';
  const clock = { now: t0 };
  const rt = makeRuntime({ ...options, now: () => clock.now });
  runtimes.push(rt);
  return { rt, clock };
}

const T0 = Date.parse('2026-10-30T12:00:00Z');
const WEEK_RESET = Date.parse('2026-11-04T12:00:00Z');
const PLAN_T0 = Date.parse('2026-10-29T20:00:00Z');
const FIVE_HOUR_RESET = Date.parse('2026-10-30T00:30:00Z');
const FIXTURE = 'fixture rate-limit-97.jsonl';

const mk = (rt: TestRuntime, name: string, extra: Record<string, unknown> = {}) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5', ...extra }).config.id;
const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const notes = (rt: TestRuntime): InboxItem[] => rt.console.list().filter((i) => i.kind === 'system');
const idle = (rt: TestRuntime) => rt.manager.listAgents().every((a) => a.status.state !== 'working' && a.status.state !== 'starting');
const LIMIT_LINE = (doing: string) =>
  `[console] You were interrupted (the usage limit was reached) while ${doing}. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.`;

describe('usageLimitKind: only the plan refusing a request is a limit', () => {
  it('matches the real CLI texts, weekly or the session window', () => {
    expect(usageLimitKind("You've hit your session limit · resets 10:50am (Asia/Dubai) (error type rate_limit, HTTP 429, request_id req_1)")).toBe('five_hour');
    expect(usageLimitKind("You've hit your weekly limit · resets Nov 20, 9am (Asia/Dubai)")).toBe('weekly');
    expect(usageLimitKind('Claude usage limit reached. Your limit will reset at 3pm')).toBe('five_hour');
    expect(usageLimitKind('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}} HTTP 429')).toBe('five_hour');
    expect(usageLimitKind('boom: simulated failure')).toBeNull();
    expect(usageLimitKind('API Error: 529 overloaded')).toBeNull();
  });
});

describe('C4: the plan limit', () => {
  it('the limit text enters the limit state, interrupts everyone, stores what comes meanwhile, lifts after the reset time and continues them; allowed_warning alone does not', async () => {
    const { rt, clock } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    rt.manager.sendMessage(a, 'busy', { origin: 'user' });
    await until(() => status(rt, a).state === 'working' && rt.manager.transcript(a, 0, 100).items.some((i) => i.kind === 'tool_result'));
    rt.manager.sendMessage(b, 'limit', { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    const lift = FIVE_HOUR_RESET + LIMIT_SLACK_MS;
    expect(rt.manager.usage().limit).toEqual({ kind: 'five_hour', resetsAt: new Date(FIVE_HOUR_RESET).toISOString(), since: new Date(PLAN_T0).toISOString() });
    // the warning-level event that came first set the windows but entered nothing
    expect(rt.manager.usage().windows.fiveHour).toEqual({ utilization: 0.99, resetsAt: new Date(FIVE_HOUR_RESET).toISOString() });
    await until(() => idle(rt));
    expect(status(rt, a)).toMatchObject({ state: 'stopped', interrupted: 'limit', work: 'limit' });
    expect(status(rt, b)).toMatchObject({ state: 'waiting', interrupted: 'limit', work: 'limit' }); // its turn ended with the limit: marked, not stopped again
    expect(rt.manager.inspect(b).pid).toBeDefined();
    expect(notes(rt)).toHaveLength(1);
    expect(notes(rt)[0]!.title).toMatch(/^Usage limit reached: everything waits until \d{2}:\d{2}$/);
    expect(rt.messages.some((m) => m.type === 'usage.updated' && m.usage.limit?.kind === 'five_hour')).toBe(true);
    expect(status(rt, a).error).toBeNull();

    // Meanwhile: the user's message is stored, not refused.
    expect(rt.manager.sendMessage(a, 'after the limit', { origin: 'user' }).queued).toBe(true);
    expect(rt.manager.transcript(a, 0, 100).items.some((i) => i.kind === 'status' && i.status === 'held' && i.detail === 'usage limit')).toBe(true);
    // Nothing lifts before the time.
    clock.now = lift - 1;
    rt.console.tick();
    expect(rt.manager.usage().limit).not.toBeNull();

    clock.now = lift;
    rt.console.tick();
    expect(rt.manager.usage().limit).toBeNull();
    // The first is continued at once, the next LIMIT_CONTINUE_GAP_MS later.
    await until(() => userTexts(rt, a).includes(LIMIT_LINE('thinking')));
    await new Promise((r) => setTimeout(r, 200));
    expect(userTexts(rt, b).some((t) => t.startsWith('[console] You were interrupted'))).toBe(false);
    expect(status(rt, b).interrupted).toBe('limit');
    clock.now = lift + LIMIT_CONTINUE_GAP_MS;
    rt.console.tick();
    await until(() => userTexts(rt, b).includes(LIMIT_LINE('thinking')));
    await until(() => userTexts(rt, a).includes('after the limit') && idle(rt));
    expect(userTexts(rt, a).indexOf(LIMIT_LINE('thinking'))).toBeLessThan(userTexts(rt, a).indexOf('after the limit'));
    expect(status(rt, a)).toMatchObject({ interrupted: null, work: 'ready' });
  }, 30_000);

  it('the limit comes back at the retry: it is entered again with the new time', async () => {
    const { rt, clock } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, 'limit', { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'waiting');
    clock.now = FIVE_HOUR_RESET + LIMIT_SLACK_MS;
    rt.manager.sendMessage(a, 'limitweekly', { origin: 'user' }); // the lift is checked at every message
    await until(() => rt.manager.usage().limit?.kind === 'weekly');
    // the weekly window's reset (2026-11-04) is in the future, so that is the new time
    expect(rt.manager.usage().limit?.resetsAt).toBe(new Date(WEEK_RESET).toISOString());
  }, 20_000);

  it('a weekly plan limit days away is said with its day, in the inbox note and in a queued spawn; the session limit with a clock time', async () => {
    const { rt } = setup(PLAN_T0);
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    rt.manager.sendMessage(boss, 'limitweekly', { origin: 'user' });
    await until(() => rt.manager.usage().limit?.kind === 'weekly' && status(rt, boss).state === 'waiting');
    expect(notes(rt)[0]!.title).toMatch(/^Usage limit reached: everything waits until \w{3} 4 Nov \d{2}:\d{2}$/);
    expect(rt.console.spawn(boss, { owns: [], name: 'scout', task: 'look around' })).toMatch(/^Queued scout: the usage limit was reached, it starts at \w{3} 4 Nov \d{2}:\d{2}\./);
  });

  it('B4: when the plan limit lifts and the weekly window is past the cutoff by then, the weekly cutoff starts and nobody continues', async () => {
    const { rt, clock } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, 'limit', { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'waiting');
    expect(rt.manager.usage().windows.sevenDay).toEqual({ utilization: 0.6, resetsAt: new Date(WEEK_RESET).toISOString() });
    // meanwhile the week is past the cutoff (here: the cutoff is lowered under it); the plan limit in force wins until it lifts
    rt.manager.updateSettings({ weeklyCutoff: 0.55 });
    expect(rt.manager.usage().limit?.kind).toBe('five_hour');
    clock.now = FIVE_HOUR_RESET + LIMIT_SLACK_MS;
    rt.console.tick();
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'weekly_cutoff', utilization: 0.6, cutoff: 0.55, resetsAt: new Date(WEEK_RESET).toISOString() });
    clock.now += LIMIT_CONTINUE_GAP_MS * 5;
    rt.console.tick();
    await new Promise((r) => setTimeout(r, 200));
    expect(status(rt, a)).toMatchObject({ interrupted: 'limit', work: 'limit' });
    expect(userTexts(rt, a).some((t) => t.startsWith('[console] You were interrupted'))).toBe(false);
    expect(notes(rt).map((n) => n.title)).toContain('Weekly cutoff: usage is at 60%, everything waits');
  });

  it('a turn that ends with allowed_warning alone is no limit', async () => {
    const { rt } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, 'fixture rate-limit-warning.jsonl', { origin: 'user' });
    await until(() => status(rt, a).state === 'waiting');
    expect(rt.manager.usage().windows.fiveHour?.utilization).toBe(0.9);
    expect(rt.manager.usage().limit).toBeNull();
    expect(status(rt, a)).toMatchObject({ interrupted: null, work: 'ready' });
  });
});

describe('C4: the weekly cutoff', () => {
  it('a rate_limit_event at 97% interrupts every running turn, keeps queued work, says until when, and files one inbox note', async () => {
    const { rt } = setup(T0);
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    expect(rt.manager.getSettings().weeklyCutoff).toBe(WEEKLY_CUTOFF_DEFAULT);
    const hanging = mk(rt, 'hanging');
    const reporter = mk(rt, 'reporter');
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const idleOne = mk(rt, 'idle');
    rt.manager.sendMessage(hanging, 'hang', { origin: 'user' });
    rt.manager.spawnSubagent(boss, { name: 'w1', task: 'hang', owns: [] });
    const queued = rt.manager.spawnSubagent(boss, { name: 'w2', task: 'later', owns: [] }).config.id;
    expect(status(rt, queued)).toMatchObject({ work: 'queued', queued: 1 });
    await until(() => status(rt, hanging).state === 'working');
    rt.manager.sendMessage(reporter, FIXTURE, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);

    const usage = rt.manager.usage();
    expect(usage.windows.sevenDay).toEqual({ utilization: 0.97, resetsAt: '2026-11-04T12:00:00.000Z' });
    expect(usage.limit).toEqual({ kind: 'weekly_cutoff', utilization: 0.97, cutoff: 0.96, resetsAt: '2026-11-04T12:00:00.000Z', since: new Date(T0).toISOString() });
    await until(() => idle(rt));
    expect(rt.manager.inspect(hanging).pid).toBeUndefined(); // the process is gone, not waiting for a turn boundary
    expect(status(rt, hanging)).toMatchObject({ state: 'stopped', interrupted: 'limit', work: 'limit' });
    expect(status(rt, queued)).toMatchObject({ state: 'idle', queued: 1, work: 'limit' }); // its task is kept
    expect(status(rt, idleOne)).toMatchObject({ state: 'idle', work: 'idle' });
    expect(rt.manager.listAgents().every((a) => !a.status.paused)).toBe(true); // a limit is not a pause
    expect(rt.manager.usage().teamPaused).toBe(false);

    await until(() => notes(rt).length === 1);
    const [note] = notes(rt);
    expect(note).toMatchObject({ kind: 'system', agentId: reporter, status: 'expired' });
    expect(note!.title).toBe('Weekly cutoff: usage is at 97%, everything waits');
    expect(note!.detail).toMatch(/reached 97% \(the cutoff is 96%\)\. Interrupted 3 agents \(/);
    expect(note!.detail).toMatch(/Nothing starts until it resets \w{3} 4 Nov \d{2}:\d{2}; messages and spawns meanwhile are stored/);
    expect(rt.messages.some((m) => m.type === 'usage.updated' && m.usage.limit?.utilization === 0.97)).toBe(true);
  }, 20_000);

  it('the user, the agents and spawns are stored, not refused; the user side gets a 202 queued; everything is delivered in order when the week resets', async () => {
    const { rt, clock } = setup(T0);
    const app = await buildTestApp(rt);
    apps.push(app);
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const worker = mk(rt, 'worker', { role: 'worker' }); // a top-level peer: the boss's message to it is an agent message
    rt.manager.sendMessage(boss, FIXTURE, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    await until(() => idle(rt));

    const res = await app.inject({ method: 'POST', url: `/api/agents/${worker}/messages`, payload: { text: 'one' } });
    expect(res.statusCode).toBe(202);
    expect(res.json<SendMessageResponse>().queued).toBe(true);
    expect(rt.console.message(boss, { to: 'worker', text: 'two' })).toBe('ok');
    expect(rt.console.spawn(boss, { owns: [], name: 'scout', task: 'look around' })).toMatch(/^Queued scout: the usage limit was reached, it starts at \w{3} 4 Nov \d{2}:\d{2}\./);
    expect((await app.inject('/api/usage')).json<UsageSummary>().limit?.kind).toBe('weekly_cutoff');
    await new Promise((r) => setTimeout(r, 150));
    expect(status(rt, worker)).toMatchObject({ state: 'idle', queued: 2, work: 'limit' });
    expect(userTexts(rt, worker)).toEqual([]);

    // the week resets: the next look at the console lifts the limit and delivers everything in order
    clock.now = WEEK_RESET + 1000;
    rt.console.tick();
    expect(rt.manager.usage().limit).toBeNull();
    const scout = rt.manager.listAgents().find((a) => a.config.name === 'scout')!.config.id;
    await until(() => userTexts(rt, worker).length === 2 && userTexts(rt, scout).length === 1);
    expect(userTexts(rt, worker)).toEqual(['one', '[message from boss] two']);
    expect(rt.manager.sendMessage(worker, 'three', { origin: 'user' }).queued).toBe(false);
  }, 20_000);

  it('a later event under the cutoff (a turn that ends as it is stopped) lifts it and its agents continue', async () => {
    const { rt } = setup(T0);
    const slow = mk(rt, 'slow');
    const reporter = mk(rt, 'reporter');
    const other = mk(rt, 'other');
    rt.manager.sendMessage(slow, 'slow', { origin: 'user' }); // a 400 ms turn whose own rate_limit_event reads 40%
    await until(() => status(rt, slow).state === 'working');
    rt.manager.sendMessage(reporter, FIXTURE, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    rt.manager.sendMessage(other, 'held one', { origin: 'agent' });
    expect(status(rt, other).queued).toBe(1);
    // the stop closes the slow agent's stdin; its turn still ends within the grace period and reports the week at 40%
    await until(() => rt.manager.usage().limit === null);
    expect(rt.manager.usage().windows.sevenDay?.utilization).toBe(0.4);
    await until(() => userTexts(rt, other).includes('held one'));
    await until(() => userTexts(rt, slow).includes(LIMIT_LINE('thinking')));
    expect(notes(rt)).toHaveLength(1); // the note was written once
  }, 20_000);

  it('moving the setting re-measures the last window: lowered under it, the limit is on; raised above it, it lifts', async () => {
    const { rt } = setup(T0);
    rt.manager.updateSettings({ weeklyCutoff: 0.99 });
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, FIXTURE, { origin: 'user' });
    await until(() => status(rt, a).state === 'waiting');
    expect(rt.manager.usage().limit).toBeNull(); // 97% is under a 99% cutoff

    rt.manager.updateSettings({ weeklyCutoff: 0.9 });
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'weekly_cutoff', utilization: 0.97, cutoff: 0.9 });
    expect(notes(rt)).toHaveLength(1); // written at once
    expect(notes(rt)[0]!.detail).toMatch(/the cutoff is 90%\)\. No agent was running\./);
    expect(status(rt, a)).toMatchObject({ state: 'waiting', interrupted: null }); // idle between turns: nothing to stop
    expect(rt.manager.sendMessage(a, 'after', { origin: 'agent' }).queued).toBe(true);

    rt.manager.updateSettings({ weeklyCutoff: 0.99 });
    expect(rt.manager.usage().limit).toBeNull();
    await until(() => userTexts(rt, a).includes('after'));
  });

  it('the setting is validated', async () => {
    const { rt } = setup(T0);
    const app = await buildTestApp(rt);
    apps.push(app);
    const bad = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { weeklyCutoff: 0.3 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/between 0.5 and 1/);
    const ok = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { weeklyCutoff: 0.9 } });
    expect(ok.json<Settings>().weeklyCutoff).toBe(0.9);
  });

  it('survives a server restart (the last window on record is still past the cutoff), with the interrupted agent and its messages', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-limit-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = setup(T0, { dbFile, dataDir });
    const a = mk(first.rt, 'a');
    const b = mk(first.rt, 'b');
    first.rt.manager.sendMessage(b, 'busy', { origin: 'user' });
    await until(() => status(first.rt, b).state === 'working');
    first.rt.manager.sendMessage(a, FIXTURE, { origin: 'user' });
    await until(() => first.rt.manager.usage().limit !== null);
    await until(() => idle(first.rt));
    first.rt.manager.sendMessage(b, 'stored', { origin: 'user' });
    await first.rt.manager.shutdown();
    first.rt.store.close();
    runtimes.splice(runtimes.indexOf(first.rt), 1);

    const second = setup(T0, { dbFile, dataDir });
    expect(second.rt.manager.usage().limit).toMatchObject({ kind: 'weekly_cutoff', utilization: 0.97, resetsAt: '2026-11-04T12:00:00.000Z' });
    expect(status(second.rt, b)).toMatchObject({ interrupted: 'limit', work: 'limit', queued: 1 });
    expect(second.rt.manager.usage().resumeAfterRestart).toBeNull(); // a limit mark waits for the limit, not for the restart grace
    second.clock.now = WEEK_RESET + 1;
    second.rt.console.tick();
    expect(second.rt.manager.usage().limit).toBeNull();
    second.clock.now += LIMIT_CONTINUE_GAP_MS; // a is continued first, b one gap later
    second.rt.console.tick();
    await until(() => userTexts(second.rt, b).includes('stored'));
    expect(userTexts(second.rt, b).some((t) => t.startsWith('[console] You were interrupted (the usage limit was reached)'))).toBe(true);
  }, 20_000);
});
