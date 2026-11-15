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
    first.console.spawn(boss, { name: 'quick', task: 'hello' });
    first.console.spawn(boss, { name: 'slow', task: 'busy' });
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

describe('C6: a reply goes to whoever started the turn', () => {
  it("the user's message to a worker is answered in its chat only; the parent's follow-up is answered with a result", async () => {
    const clock = { now: Date.now() };
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime({ now: () => clock.now });
    runtimes.push(rt);
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.console.spawn(boss, { name: 'w', task: 'hello' });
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
