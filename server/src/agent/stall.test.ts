import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { IDLE_WORKER_STOP_MS, STALL_MS } from './manager.js';
import { DEFAULT_TOOL_MS, TOOL_SLACK_MS } from './process.js';

// C5: a parent is never woken about a worker that is working. A worker with no output and no running command for 10 minutes is
// restarted once by the console; a second stall in the same task is a failure the parent hears about. All on a fake clock: the
// manager, the console service and every process share it, and the tests call the console's tick themselves.

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const clock = { now: Date.now() };
  const rt = makeRuntime({ now: () => clock.now });
  runtimes.push(rt);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const spawn = (name: string, task: string): string => {
    expect(rt.console.spawn(boss, { owns: [], name, task })).toMatch(/^Started /);
    return rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
  };
  return { rt, clock, boss, spawn, tick: (ms: number) => { clock.now += ms; rt.console.tick(); } };
}

const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const STALL_LINE = (doing: string) =>
  `[console] You were interrupted (no output for 10 minutes) while ${doing}. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.`;

describe('C5: the stall watchdog', () => {
  it('no stall while a tool call is inside its declared time; past it, the worker is restarted once and its reply is its result; the parent is never nudged', async () => {
    const { rt, boss, spawn, tick } = setup();
    const w = spawn('w', 'longtool'); // a Bash call with a 30 minute time-out that never returns
    await until(() => rt.manager.transcript(w, 0, 100).items.some((i) => i.kind === 'tool_call'));
    const pid = rt.manager.inspect(w).pid;
    for (let i = 0; i < 3; i++) tick(STALL_MS); // 30 minutes without a line: still inside 30 min + slack
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.manager.inspect(w).pid).toBe(pid);
    expect(status(rt, w)).toMatchObject({ state: 'working', work: 'working', interrupted: null });
    expect(userTexts(rt, boss)).toEqual([]); // nothing about a worker that is working

    tick(TOOL_SLACK_MS); // past 30 min + 2 min
    await until(() => userTexts(rt, w).includes(STALL_LINE('Bash: npm test')));
    expect(rt.manager.inspect(w).pid).not.toBe(pid);
    expect(rt.manager.inspect(w).launch!.args).toContain('--resume');
    expect(rt.manager.timeline(w, 20).some((e) => e.text === 'Restarted by the console: no output for 10 minutes')).toBe(true);
    await until(() => userTexts(rt, boss).length >= 1);
    expect(userTexts(rt, boss)[0]).toMatch(/^\[result from w\]\necho: \[console\] You were interrupted \(no output for 10 minutes\)/);
  }, 20_000);

  it('a Bash call without its own time-out gets the default; a silent turn with no tool open stalls at 10 minutes', async () => {
    expect(DEFAULT_TOOL_MS).toEqual({ Bash: 120_000, other: 600_000 });
    const { rt, spawn, tick } = setup();
    const w = spawn('w', 'busy'); // one quick tool call, then silence
    await until(() => rt.manager.transcript(w, 0, 100).items.some((i) => i.kind === 'tool_result'));
    tick(STALL_MS - 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(status(rt, w).interrupted).toBeNull();
    tick(1);
    await until(() => userTexts(rt, w).includes(STALL_LINE('thinking')));
  }, 20_000);

  it('a second stall in the same task is a failure: the parent hears "failed: stalled twice"', async () => {
    const { rt, boss, spawn, tick } = setup();
    const w = spawn('w', 'hang'); // never answers, not even the restart
    await until(() => status(rt, w).state === 'working');
    tick(STALL_MS);
    await until(() => status(rt, w).state === 'working' && rt.manager.timeline(w, 20).some((e) => e.text.startsWith('Restarted by the console')));
    expect(userTexts(rt, boss)).toEqual([]);
    tick(STALL_MS);
    await until(() => status(rt, w).state === 'error');
    await until(() => userTexts(rt, boss).length >= 1);
    expect(userTexts(rt, boss)[0]).toBe('[result from w] failed: stalled twice');
    expect(status(rt, w)).toMatchObject({ work: 'error', error: 'stalled twice', interrupted: null });
  }, 20_000);

  it('a top-level agent that stalls twice ends in the error state with an inbox note', async () => {
    const { rt, tick } = setup();
    const a = rt.manager.createAgent({ name: 'solo', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(a, 'hang', { origin: 'user' });
    await until(() => status(rt, a).state === 'working');
    tick(STALL_MS);
    await until(() => status(rt, a).state === 'working' && rt.manager.timeline(a, 20).some((e) => e.text.startsWith('Restarted by the console')));
    tick(STALL_MS);
    await until(() => status(rt, a).state === 'error');
    expect(rt.console.list().filter((i) => i.kind === 'system').map((i) => i.title)).toEqual(['solo failed: stalled twice']);
  }, 20_000);

  it('a permission prompt waiting for the user is not a stall', async () => {
    const { rt, spawn, tick } = setup();
    rt.manager.updateSettings({ permissionMode: 'manual' });
    const w = spawn('w', 'busy');
    await until(() => rt.manager.transcript(w, 0, 100).items.some((i) => i.kind === 'tool_result'));
    rt.console.approveStart(w, { tool_name: 'Bash', input: { command: 'rm -rf build' } });
    tick(STALL_MS * 2);
    await new Promise((r) => setTimeout(r, 150));
    expect(status(rt, w)).toMatchObject({ state: 'working', interrupted: null });
  });
});

describe('idle workers', () => {
  it('a worker idle between turns for 5 minutes is stopped quietly; it still shows as reported; the next message resumes the session', async () => {
    const { rt, boss, spawn, tick } = setup();
    const w = spawn('w', 'hello');
    await until(() => rt.manager.getAgent(w).reported === true && status(rt, w).state === 'waiting');
    const sessionId = status(rt, w).sessionId;
    tick(IDLE_WORKER_STOP_MS - 1);
    expect(rt.manager.inspect(w).pid).toBeDefined();
    tick(1);
    await until(() => status(rt, w).state === 'stopped');
    expect(status(rt, w).work).toBe('reported');
    expect(rt.manager.teamOf(boss)[0]!.state).toBe('reported');
    expect(rt.manager.transcript(w, 0, 100).items.filter((i) => i.kind === 'status').map((i) => (i.kind === 'status' ? i.status : ''))).toEqual(['started']);
    expect(rt.console.message(boss, { to: 'w', text: 'more' })).toBe('ok');
    await until(() => rt.manager.getAgent(w).reports === 2);
    const launch = rt.manager.inspect(w).launch!;
    expect(launch.args[launch.args.indexOf('--resume') + 1]).toBe(sessionId);
  }, 20_000);
});
