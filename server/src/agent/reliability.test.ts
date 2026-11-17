import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { RESTART_GRACE_MS } from './manager.js';

// C1: every message (and every held report) is stored before it is acted on and survives a server restart.
// C3: a turn cut short by a server stop is continued after the restart grace, unless Pause all came first.
// C6: a reply goes to whoever started the turn.

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function open(dbFile: string, dataDir: string, clock: { now: number }): TestRuntime {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime({ dbFile, dataDir, now: () => clock.now });
  runtimes.push(rt);
  return rt;
}

/** Shuts the runtime down like a server stop, keeping the database and data folder for the next one. */
async function close(rt: TestRuntime): Promise<void> {
  await rt.manager.shutdown();
  rt.store.close();
  runtimes.splice(runtimes.indexOf(rt), 1);
}

function files() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-rel-'));
  return { dataDir, dbFile: path.join(dataDir, 'console.db') };
}

const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const results = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.startsWith('[result from'));
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const toolDone = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 100).items.some((i) => i.kind === 'tool_result');

describe('C1: stored messages survive a restart', () => {
  it('a message stored for an agent is delivered by the next server', async () => {
    const { dataDir, dbFile } = files();
    const clock = { now: Date.now() };
    const first = open(dbFile, dataDir, clock);
    const a = first.manager.createAgent({ name: 'a', model: 'claude-haiku-5-5' }).config.id;
    await first.manager.pause(a);
    expect(first.manager.sendMessage(a, 'remember me', { origin: 'user' }).queued).toBe(true);
    await close(first);

    const second = open(dbFile, dataDir, clock);
    expect(status(second, a)).toMatchObject({ paused: true, queued: 1 });
    second.manager.resume(a);
    await until(() => userTexts(second, a).includes('remember me') && status(second, a).queued === 0);
    expect(second.store.listQueue(a)).toEqual([]);
  });

  it('a report held in a batch survives a restart: the batch is rebuilt and reaches the parent with its sibling\'s', async () => {
    const { dataDir, dbFile } = files();
    const clock = { now: Date.now() };
    const first = open(dbFile, dataDir, clock);
    const boss = first.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    first.console.spawn(boss, { owns: [], name: 'quick', task: 'hello' });
    first.console.spawn(boss, { owns: [], name: 'slow', task: 'busy' });
    const quick = byName(first, 'quick');
    const slow = byName(first, 'slow');
    await until(() => first.manager.getAgent(quick).reported === true && toolDone(first, slow));
    await new Promise((r) => setTimeout(r, 150));
    expect(results(first, boss)).toEqual([]); // held: its sibling still works
    expect(first.store.getAgent(quick)!.resultSent).toBe(false); // persisted only once it reaches the parent's queue
    await close(first);

    const second = open(dbFile, dataDir, clock);
    expect(second.manager.getAgent(quick)).toMatchObject({ reported: true, reports: 1 });
    expect(status(second, slow)).toMatchObject({ interrupted: 'restart' });
    clock.now += RESTART_GRACE_MS;
    second.console.tick();
    await until(() => results(second, boss).length === 1, 10_000);
    const [msg] = results(second, boss);
    expect(msg).toMatch(/^\[result from quick\]\necho: hello[^]*\n\n\[result from slow\]\necho: \[console\] You were interrupted \(the console restarted\)/);
    expect(second.store.getAgent(quick)!.resultSent).toBe(true);
    expect(second.store.getAgent(slow)!.resultSent).toBe(true);
  }, 20_000);
});

describe('C3: the restart grace', () => {
  it('Pause all during the grace cancels it: the agents stay interrupted until Resume all, which continues them', async () => {
    const { dataDir, dbFile } = files();
    const clock = { now: Date.now() };
    const first = open(dbFile, dataDir, clock);
    const a = first.manager.createAgent({ name: 'a', model: 'claude-haiku-5-5' }).config.id;
    first.manager.sendMessage(a, 'busy', { origin: 'user' });
    await until(() => toolDone(first, a));
    await close(first); // a graceful stop marks it interrupted (restart)

    const second = open(dbFile, dataDir, clock);
    expect(status(second, a)).toMatchObject({ interrupted: 'restart', work: 'interrupted' });
    expect(second.manager.usage().resumeAfterRestart?.agents).toEqual([a]);
    await second.manager.pauseAll();
    expect(second.manager.usage().resumeAfterRestart).toBeNull();
    clock.now += RESTART_GRACE_MS * 2;
    second.console.tick();
    await new Promise((r) => setTimeout(r, 150));
    expect(second.manager.inspect(a).pid).toBeUndefined();
    expect(status(second, a)).toMatchObject({ interrupted: 'restart', work: 'paused' });
    second.manager.resumeAll();
    await until(() => userTexts(second, a).some((t) => t.startsWith('[console] You were interrupted (the console restarted) while thinking.')));
  }, 20_000);
});

describe('C7: an agent the user creates under an orchestrator is its worker in every respect', () => {
  it('shows in team as idle with the hint, takes a task by message, and its reply arrives as a result', async () => {
    const clock = { now: Date.now() };
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime({ now: () => clock.now });
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    const designer = rt.manager.createAgent({ name: 'designer', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' });
    expect(designer.config).toMatchObject({ spawnedBy: boss, spawned: false, reportsTo: boss });
    expect(rt.store.getAgent(designer.config.id)!.config).toMatchObject({ spawnedBy: boss, spawned: false });
    expect(rt.manager.teamOf(boss).map((e) => e.state)).toEqual(['idle']);
    expect(rt.console.team(boss)).toBe('designer: idle (no task yet: message it to give it work)');
    expect(rt.manager.runningSubagents(boss)).toEqual([]); // no task: it does not hold the finish up

    expect(rt.console.message(boss, { to: 'designer', text: 'hello' })).toBe('ok');
    expect(userTexts(rt, designer.config.id)).toEqual([]);
    await until(() => results(rt, boss).length === 1);
    expect(results(rt, boss)[0]).toMatch(/^\[result from designer\]\necho: hello/);
    expect(rt.manager.getAgent(designer.config.id)).toMatchObject({ reports: 1, reported: true });
    expect(rt.manager.teamOf(boss).map((e) => e.state)).toEqual(['reported']);
    expect(rt.console.request(designer.config.id, { title: 'x', kind: 'suggestion' })).toMatch(/^error: kind must be one of question, approval/); // the worker's request
  });

  it("the orchestrator's finish retires the workers it spawned, never a member the user made", async () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    const mine = rt.manager.createAgent({ name: 'designer', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' }).config.id;
    rt.console.spawn(boss, { owns: [], name: 'x', task: 'x' }); // told about designer
    expect(rt.console.spawn(boss, { owns: [], name: 'helper', task: 'hello' })).toMatch(/^Started helper\./);
    await until(() => rt.manager.getAgent(byName(rt, 'helper')).reported === true);
    expect(rt.console.finish(boss, { outcome: 'done' })).toMatch(/ok: you are finished/);
    await until(() => rt.manager.getAgent(byName(rt, 'helper')).finished != null);
    expect(rt.manager.getAgent(mine).finished ?? null).toBeNull();
    expect(rt.manager.getAgent(mine).status.work).toBe('idle');
  });

  it('the first spawn after a member joins points the orchestrator at it instead of starting a new worker; the next spawn goes through', () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.createAgent({ name: 'designer', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' });
    rt.manager.createAgent({ name: 'writer', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' });
    expect(rt.console.spawn(boss, { owns: [], name: 'extra', task: 'hello' })).toBe(
      'not started: your team already has designer, writer with no task yet. Give this work to one of them with message, or call spawn again to start a new worker as well.',
    );
    expect(rt.manager.listAgents().map((a) => a.config.name)).not.toContain('extra');
    // told once: the orchestrator may still decide it needs another worker
    expect(rt.console.spawn(boss, { owns: [], name: 'extra', task: 'hello' })).toMatch(/^Started extra\./);
    // a member that joins later is announced the same way, once
    rt.manager.createAgent({ name: 'tester', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' });
    expect(rt.console.spawn(boss, { owns: [], name: 'more', task: 'hello' })).toBe(
      'not started: your team already has tester with no task yet. Give this work to it with message, or call spawn again to start a new worker as well.',
    );
    expect(rt.console.spawn(boss, { owns: [], name: 'more', task: 'hello' })).toMatch(/^Started more\./);
  });
});

describe('C8: a worker that asked its parent a question still owes its result', () => {
  it("the parent's finish waits for the answer and the report after it; the asking state is persisted", async () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    expect(rt.console.spawn(boss, { owns: [], name: 'w', task: 'slow' })).toMatch(/^Started w\./);
    const w = byName(rt, 'w');
    expect(rt.console.request(w, { title: 'Blue or green?', kind: 'question' })).toMatch(/^ok [0-9a-f]{10} sent to boss$/);
    expect(rt.store.getAgent(w)!.askedParent).toBe(true);
    await until(() => rt.manager.transcript(w, 0, 100).items.some((i) => i.kind === 'turn_end') && status(rt, w).state === 'waiting');
    await new Promise((r) => setTimeout(r, 150));
    expect(results(rt, boss)).toEqual([]); // that turn end is no report: the worker waits for the answer
    expect(status(rt, w).work).toBe('asking');
    expect(rt.manager.teamOf(boss)[0]!.state).toBe('asking');
    expect(rt.manager.runningSubagents(boss)).toEqual(['w']);
    expect(rt.console.finish(boss, { outcome: 'done' })).toBe('error: you cannot finish yet: w is waiting for your answer to its question: answer it with message.\nteam: w asking');
    expect(rt.manager.getAgent(boss).finished).toBeNull();

    expect(rt.console.message(boss, { to: 'w', text: 'blue' })).toBe('ok');
    expect(rt.store.getAgent(w)!.askedParent).toBe(false);
    await until(() => results(rt, boss).length === 1);
    expect(results(rt, boss)[0]).toMatch(/^\[result from w\]\necho: blue/);
    await until(() => rt.manager.teamOf(boss)[0]!.state === 'reported');
    expect(rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
  });
});

describe('C10: owns', () => {
  it('spawn requires owns, refuses a path a live sibling owns, and a retired sibling no longer owns anything', async () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    expect(rt.console.spawn(boss, { name: 'w', task: 'hello' })).toBe('error: owns is required: the files the worker writes ([] when it writes none)');
    expect(rt.manager.listAgents()).toHaveLength(1);
    expect(rt.console.spawn(boss, { name: 'ui', task: 'hello', owns: ['web/'] })).toMatch(/^Started ui\./);
    expect(rt.console.spawn(boss, { name: 'api', task: 'hang', owns: ['server/app.ts'] })).toMatch(/^Started api\./);
    expect(rt.console.spawn(boss, { name: 'page', task: 'x', owns: ['docs/a.md', 'WEB/index.html'] })).toBe('error: WEB/index.html is owned by ui: message ui instead');
    expect(rt.console.spawn(boss, { name: 'srv', task: 'x', owns: ['server'] })).toBe('error: server is owned by api: message api instead');
    expect(rt.console.spawn(boss, { name: 'none', task: 'x', owns: [] })).toMatch(/^Started none\./); // owns nothing: never overlaps
    expect(() => rt.manager.spawnSubagent(boss, { name: 'm', task: 'x', owns: ['web/x'] })).toThrow('web/x is owned by ui: message ui instead');
    const ui = byName(rt, 'ui');
    await until(() => rt.manager.getAgent(ui).reported === true && status(rt, ui).state === 'waiting');
    await rt.manager.retireWorker(boss, ui);
    expect(rt.console.spawn(boss, { name: 'ui2', task: 'x', owns: ['web/'] })).toMatch(/^Started ui2\./);
    // another orchestrator's workers are not siblings
    const other = rt.manager.createAgent({ name: 'other', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    expect(rt.console.spawn(other, { name: 'api-b', task: 'x', owns: ['server/app.ts'] })).toMatch(/^Started api-b\./);
  });

  it("manager.spawnSubagent itself refuses a parent that is not an orchestrator", () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const solo = rt.manager.createAgent({ name: 'solo', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    expect(() => rt.manager.spawnSubagent(solo, { name: 'w', task: 'x', owns: [] })).toThrow('only an orchestrator can spawn workers');
    expect(rt.manager.listAgents()).toHaveLength(1);
  });

  it('owns is persisted and read back after a restart; an empty list launches the owns guard that blocks every write', async () => {
    const { dataDir, dbFile } = files();
    const clock = { now: Date.now() };
    const first = open(dbFile, dataDir, clock);
    const boss = first.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    first.console.spawn(boss, { name: 'maker', task: 'hello', owns: ['src/a.ts', 'tests/'] });
    first.console.spawn(boss, { name: 'checker', task: 'hello', owns: [] });
    const maker = byName(first, 'maker');
    const checker = byName(first, 'checker');
    await until(() => results(first, boss).length > 0 && [maker, checker].every((id) => first.manager.getAgent(id).reported === true));
    const env = first.manager.inspect(checker).launch!.env;
    expect([env.CONSOLE_OWNS, env.CONSOLE_OWNS_SET]).toEqual(['[]', '1']);
    const settings = fs.readFileSync(path.join(dataDir, 'agents', checker, 'settings.json'), 'utf8');
    expect(settings).toContain('owns-guard-hook.mjs');
    await close(first);

    const second = open(dbFile, dataDir, clock);
    expect(second.store.getAgent(maker)!.owns).toEqual(['src/a.ts', 'tests/']);
    expect(second.store.getAgent(checker)!.owns).toEqual([]);
    // the overlap check reads the restored lists
    expect(second.console.spawn(boss, { name: 'late', task: 'x', owns: ['tests/unit.ts'] })).toBe('error: tests/unit.ts is owned by maker: message maker instead');
    expect(second.console.message(boss, { to: 'maker', text: 'more' })).toBe('ok');
    await until(() => second.manager.inspect(maker).launch !== null && status(second, maker).state === 'waiting');
    const env2 = second.manager.inspect(maker).launch!.env;
    expect([JSON.parse(env2.CONSOLE_OWNS!), env2.CONSOLE_OWNS_SET]).toEqual([['src/a.ts', 'tests/'], '1']);
  }, 20_000);
});

describe('the stale-question nudge', () => {
  it('is sent once per question, recorded in the store, and not again after a restart', async () => {
    const { dataDir, dbFile } = files();
    const clock = { now: Date.now() };
    const first = open(dbFile, dataDir, clock);
    const lead = first.manager.createAgent({ name: 'lead', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    const reply = first.console.request(lead, { title: 'Which colour?', kind: 'question' });
    const item = reply.split(' ')[1]!;
    const nudges = (rt: TestRuntime) => [...userTexts(rt, lead), ...rt.store.listQueue(lead).map((r) => r.text)].filter((t) => t.includes('has had no answer'));
    clock.now += 10 * 60_000;
    first.console.tick();
    expect(first.store.nudgedAt(item)).not.toBeNull();
    await until(() => userTexts(first, lead).some((t) => t.includes('"Which colour?" has had no answer for 10 min')));
    first.console.tick();
    expect(nudges(first)).toHaveLength(1);
    await until(() => status(first, lead).state === 'waiting');
    await close(first);

    const second = open(dbFile, dataDir, clock);
    clock.now += 30 * 60_000;
    second.console.tick();
    await new Promise((r) => setTimeout(r, 150));
    expect(nudges(second)).toHaveLength(1);
    expect(second.store.getInboxItem(item)!.status).toBe('pending');
  }, 20_000);
});

describe('C6: a reply goes to whoever started the turn', () => {
  it("the user's message to a worker is answered in its chat only; the parent's follow-up is answered with a result", async () => {
    const clock = { now: Date.now() };
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime({ now: () => clock.now });
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.console.spawn(boss, { owns: [], name: 'w', task: 'hello' });
    const w = byName(rt, 'w');
    await until(() => results(rt, boss).length === 1 && status(rt, w).state === 'waiting');

    rt.manager.sendMessage(w, 'how is it going', { origin: 'user' });
    await until(() => rt.manager.transcript(w, 0, 100).items.some((i) => i.kind === 'assistant_text' && i.text === 'echo: how is it going') && status(rt, w).state === 'waiting');
    await new Promise((r) => setTimeout(r, 150));
    expect(results(rt, boss)).toHaveLength(1);
    expect(rt.manager.getAgent(w)).toMatchObject({ reports: 1, reported: true });
    expect(rt.manager.teamOf(boss)[0]!.state).toBe('reported');

    expect(rt.console.message(boss, { to: 'w', text: 'one more thing' })).toBe('ok');
    await until(() => results(rt, boss).length === 2);
    expect(results(rt, boss)[1]).toMatch(/^\[result from w\]\necho: one more thing/);
  });
});
