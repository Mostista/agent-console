import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerMessage, WorkState } from '@console/shared';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

// C2: pause has one meaning, for one agent or the whole team: stop now, keep everything, continue on resume.
// C3: a turn cut short by a pause is continued on the same session; the parent is not told it failed.

const runtimes: TestRuntime[] = [];
function setup(options: Parameters<typeof makeRuntime>[0] = {}): TestRuntime {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime(options);
  runtimes.push(rt);
  return rt;
}
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const mk = (rt: TestRuntime, name: string, extra: Record<string, unknown> = {}) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5', ...extra }).config.id;
const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
/** The fake's 'busy' turn has run its one tool call: it is mid-turn with no tool open. */
const toolDone = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 100).items.some((i) => i.kind === 'tool_result');
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const PAUSED_LINE = (doing: string) =>
  `[console] You were interrupted (the user paused you) while ${doing}. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.`;
/** Work states broadcast between two message indexes. */
const worksBetween = (msgs: ServerMessage[], from: number, to: number): WorkState[] =>
  msgs.slice(from, to).flatMap((m) => (m.type === 'agent.updated' ? [m.agent.status.work] : []));

describe('C2: pause all and resume all', () => {
  it('pause all stops every running turn as interrupted; resume of one agent is a 409; resume all continues every one of them; nothing shows working while paused', async () => {
    const rt = setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const solo = mk(rt, 'solo');
    rt.manager.sendMessage(boss, 'busy', { origin: 'user' });
    rt.manager.sendMessage(solo, 'busy', { origin: 'user' });
    expect(rt.console.spawn(boss, { owns: [], name: 'w1', task: 'busy' })).toMatch(/^Started w1\./);
    // Spawned before the pause, its task waits for the worker slot.
    expect(rt.console.spawn(boss, { owns: [], name: 'w2', task: 'hello' })).toMatch(/^Queued w2: it starts when a worker slot is free \(1 working, cap 1\)\./);
    const w1 = byName(rt, 'w1');
    const w2 = byName(rt, 'w2');
    await until(() => [boss, solo, w1].every((id) => status(rt, id).state === 'working' && toolDone(rt, id)));

    const mark = rt.messages.length;
    const res = await rt.manager.pauseAll();
    expect([...res.names].sort()).toEqual(['boss', 'solo', 'w1']);
    expect(res.stopped).toBe(3);
    for (const id of [boss, solo, w1]) expect(status(rt, id)).toMatchObject({ state: 'stopped', interrupted: 'pause', work: 'paused', paused: false });
    expect(rt.manager.inspect(w1).pid).toBeUndefined();
    expect(status(rt, w2)).toMatchObject({ work: 'paused', queued: 1, state: 'idle' });
    expect(rt.manager.usage().teamPaused).toBe(true);
    expect(rt.store.getSetting('teamPaused')).toBe('true');

    // Resuming one agent while the team is paused: refused, nothing moves.
    expect(() => rt.manager.resume(boss)).toThrow(/the team is paused: use Resume all/);
    // A spawn from a turn that was still running when the pause began is refused.
    expect(rt.console.spawn(boss, { owns: [], name: 'late', task: 'x' })).toBe('error: the user paused the team; end your turn');
    // Messages meanwhile are stored and wait.
    expect(rt.manager.sendMessage(solo, 'while paused', { origin: 'user' }).queued).toBe(true);
    expect(rt.manager.transcript(solo, 0, 100).items.some((i) => i.kind === 'status' && i.status === 'held' && i.detail === 'team paused')).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.manager.listAgents().every((a) => a.status.state !== 'working' && a.status.state !== 'starting')).toBe(true);
    // No parent was told anything failed.
    expect(userTexts(rt, boss).some((t) => t.includes('failed'))).toBe(false);
    expect(worksBetween(rt.messages, mark, rt.messages.length)).not.toContain('working');

    expect(rt.manager.resumeAll()).toBeGreaterThanOrEqual(1);
    expect(rt.manager.usage().teamPaused).toBe(false);
    expect(rt.store.getSetting('teamPaused')).toBeUndefined();
    await until(() => userTexts(rt, solo).includes(PAUSED_LINE('thinking')) && userTexts(rt, solo).includes('while paused'));
    await until(() => userTexts(rt, boss).includes(PAUSED_LINE('thinking')) && userTexts(rt, w1).includes(PAUSED_LINE('thinking')));
    // w1 continues its own turn and reports; then the slot frees and w2's task starts.
    await until(() => userTexts(rt, w2).some((t) => t.startsWith('hello')), 10_000); // the task, with the user's request after it
    await until(() => userTexts(rt, boss).some((t) => t.includes('[result from w1]')) && userTexts(rt, boss).some((t) => t.includes('[result from w2]')), 10_000);
    expect(userTexts(rt, boss).some((t) => t.includes('failed'))).toBe(false);
    expect(status(rt, solo).interrupted).toBeNull();
  }, 30_000);

  it('C1: a team pause survives a server restart, with the messages stored meanwhile', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-pause-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = setup({ dbFile, dataDir });
    const a = mk(first, 'a');
    await first.manager.pauseAll();
    expect(first.manager.sendMessage(a, 'stored before the restart', { origin: 'user' }).queued).toBe(true);
    await first.manager.shutdown();
    first.store.close();
    runtimes.splice(runtimes.indexOf(first), 1);

    const second = setup({ dbFile, dataDir });
    expect(second.manager.usage().teamPaused).toBe(true);
    expect(status(second, a)).toMatchObject({ queued: 1, work: 'paused' });
    expect(second.store.listQueue(a).map((r) => r.text)).toEqual(['stored before the restart']);
    second.manager.resumeAll();
    await until(() => userTexts(second, a).includes('stored before the restart'));
    await until(() => status(second, a).queued === 0);
    expect(second.store.listQueue(a)).toEqual([]);
  });
});

describe('C2/C3: pausing one agent', () => {
  it('pause mid-turn stops the worker as interrupted; resume continues it on the same session with the interrupted line; its reply reaches the parent as its result, not as a failure', async () => {
    const rt = setup();
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    expect(rt.console.spawn(boss, { owns: [], name: 'w', task: 'busy' })).toMatch(/^Started w\./);
    const w = byName(rt, 'w');
    await until(() => status(rt, w).state === 'working' && toolDone(rt, w));
    const sessionId = status(rt, w).sessionId;

    const paused = await rt.manager.pause(w);
    expect(paused.status).toMatchObject({ paused: true, interrupted: 'pause', work: 'paused', state: 'stopped' });
    expect(rt.store.getAgent(w)).toMatchObject({ paused: true, interrupted: 'pause' });
    expect(await rt.manager.pause(w)).toMatchObject({ status: { paused: true } }); // idempotent
    await new Promise((r) => setTimeout(r, 150));
    expect(userTexts(rt, boss)).toEqual([]); // the parent hears nothing
    expect(rt.manager.teamOf(boss)[0]!.state).toBe('paused');
    expect(rt.manager.unreportedWorkers(boss)).toEqual(['w']);

    rt.manager.resume(w);
    await until(() => userTexts(rt, w).includes(PAUSED_LINE('thinking')));
    const launch = rt.manager.inspect(w).launch!;
    expect(launch.args[launch.args.indexOf('--resume') + 1]).toBe(sessionId);
    await until(() => userTexts(rt, boss).length >= 1);
    expect(userTexts(rt, boss)[0]).toMatch(/^\[result from w\]\necho: \[console\] You were interrupted \(the user paused you\)/);
    expect(status(rt, w)).toMatchObject({ paused: false, interrupted: null });
  }, 20_000);

  it("a paused agent that is idle is not stopped; the user's message is stored, shown as held, and delivered on resume", async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    await rt.manager.pause(a);
    expect(rt.manager.sendMessage(a, 'hi', { origin: 'user' }).queued).toBe(true);
    expect(status(rt, a)).toMatchObject({ paused: true, queued: 1, state: 'idle', work: 'paused', interrupted: null });
    expect(rt.manager.transcript(a, 0, 100).items.some((i) => i.kind === 'status' && i.status === 'held' && i.detail === 'paused')).toBe(true);
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).includes('hi'));
    expect(userTexts(rt, a)).toEqual(['hi']); // nothing was interrupted, so no interrupted line
  });

  it('an agent paused on its own stays paused when Resume all ends the team pause', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    await rt.manager.pause(a);
    rt.manager.sendMessage(a, 'held before', { origin: 'user' });
    await rt.manager.pauseAll();
    rt.manager.sendMessage(b, 'held for b', { origin: 'agent' });
    expect(rt.manager.resumeAll()).toBe(1); // b's message
    expect(status(rt, a)).toMatchObject({ paused: true, queued: 1, work: 'paused' });
    await until(() => userTexts(rt, b).includes('held for b'));
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).includes('held before'));
  });

  it('Stop drops what a pause held, a fresh session keeps it', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    await rt.manager.pause(a);
    await rt.manager.pause(b);
    rt.manager.sendMessage(a, 'x', { origin: 'user' });
    rt.manager.sendMessage(b, 'y', { origin: 'user' });
    await rt.manager.stop(a);
    expect(status(rt, a).queued).toBe(0);
    await rt.manager.freshSession(b);
    expect(status(rt, b)).toMatchObject({ paused: true, queued: 1 });
  });

  it('names stay unique: duplicates get the next free number, a rename onto a taken name is a 409', () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const copy1 = rt.manager.duplicateAgent(a);
    const copy2 = rt.manager.duplicateAgent(a);
    const copy3 = rt.manager.duplicateAgent(copy1.config.id);
    expect([copy1.config.name, copy2.config.name, copy3.config.name]).toEqual(['alpha 2', 'alpha 3', 'alpha 4']);
    expect(() => rt.manager.updateAgent(copy1.config.id, { name: 'ALPHA' })).toThrow(/already exists/);
    rt.manager.updateAgent(copy1.config.id, { name: ' alpha 2 ' }); // its own name, trimmed: fine
    expect(rt.manager.getAgent(copy1.config.id).config.name).toBe('alpha 2');
  });
});
