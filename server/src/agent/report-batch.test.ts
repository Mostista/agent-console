import { afterEach, describe, expect, it } from 'vitest';
import { REPORT_HOLD_MS, ReportBatcher, joinReports, shouldHold, type HeldReport } from './report-batch.js';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const report = (name: string, heldAt = 0, failed = false): HeldReport => ({ childId: `id-${name}`, childName: name, message: `[result from ${name}]\nok`, logText: 'ok', failed, heldAt });

describe('shouldHold', () => {
  const base = { enabled: true, failed: false, othersWorking: 1, oldestHeldAt: null, now: 1_000_000 };
  it('holds a result while another worker still works and nothing has waited too long', () => {
    expect(shouldHold(base)).toBe(true);
    expect(shouldHold({ ...base, oldestHeldAt: base.now - REPORT_HOLD_MS + 1 })).toBe(true);
  });
  it('does not hold with the setting off, for a failure, with no other worker working, or once the oldest has waited REPORT_HOLD_MS', () => {
    expect(shouldHold({ ...base, enabled: false })).toBe(false);
    expect(shouldHold({ ...base, failed: true })).toBe(false);
    expect(shouldHold({ ...base, othersWorking: 0 })).toBe(false);
    expect(shouldHold({ ...base, oldestHeldAt: base.now - REPORT_HOLD_MS })).toBe(false);
  });
});

describe('joinReports and ReportBatcher', () => {
  it('joins the messages by a blank line and puts the roster on its own line when there is one', () => {
    expect(joinReports([report('a'), report('b')], 'team: a reported')).toBe('[result from a]\nok\n\n[result from b]\nok\nteam: a reported');
    expect(joinReports([report('a')], '')).toBe('[result from a]\nok');
  });
  it('keeps arrival order per parent; take and drop clear', () => {
    const b = new ReportBatcher();
    expect(b.oldest('p')).toBeNull();
    b.hold('p', report('a', 5));
    b.hold('p', report('b', 9));
    b.hold('q', report('c', 7));
    expect(b.oldest('p')).toBe(5);
    expect(b.parents()).toEqual(['p', 'q']);
    expect(b.held('p').map((r) => r.childName)).toEqual(['a', 'b']);
    expect(b.take('p').map((r) => r.childName)).toEqual(['a', 'b']);
    expect(b.held('p')).toEqual([]);
    expect(b.drop('q')).toHaveLength(1);
    expect(b.parents()).toEqual([]);
  });
});

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(reportBatch: boolean) {
  process.env.LOG_LEVEL = 'silent';
  let t = Date.now();
  const rt = makeRuntime({ now: () => t });
  runtimes.push(rt);
  rt.manager.updateSettings({ maxConcurrentAgents: 12, rosterReminders: true, reportBatch });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  const spawn = (name: string, task: string): string => {
    expect(rt.console.spawn(boss, { name, task })).toMatch(/^Started /);
    return rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
  };
  return { rt, boss, spawn, advance: (ms: number) => (t += ms), now: () => t };
}

const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const resultTexts = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.includes('[result from'));
const reported = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).reported === true;
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const settle = (rt: TestRuntime, ...hung: string[]) =>
  until(() => rt.manager.listAgents().every((a) => hung.includes(a.config.id) || (a.status.state !== 'working' && a.status.state !== 'starting')), 10_000);
/** A "merge" task keeps the worker's turn open until another message arrives (the fake CLI): the worker reports when told to. */
const mergeOpen = (rt: TestRuntime, id: string) => userTexts(rt, id).includes('merge');

describe('reportBatch in the manager', () => {
  it('off: two workers, two separate messages to the parent with the roster on each', async () => {
    const { rt, boss, spawn } = setup(false);
    spawn('a', 'hello');
    const b = spawn('b', 'merge');
    await until(() => resultTexts(rt, boss).length === 1);
    await until(() => mergeOpen(rt, b));
    rt.manager.sendMessage(b, 'x', { automated: true });
    await until(() => resultTexts(rt, boss).length === 2);
    const [first, second] = resultTexts(rt, boss);
    expect(first).toMatch(/^\[result from a\]\necho: hello\n\(a: [^\n]+\)\nteam: [^\n]+$/);
    expect(second).toMatch(/^\[result from b\]\necho: merge\+x\n\(b: [^\n]+\)\nteam: [^\n]+$/);
    await settle(rt);
  });

  it('on: the first report is held while the sibling works, then both arrive in ONE message with one roster line', async () => {
    const { rt, boss, spawn } = setup(true);
    const a = spawn('a', 'hello');
    const b = spawn('b', 'merge');
    await until(() => reported(rt, a) && mergeOpen(rt, b));
    await new Promise((r) => setTimeout(r, 200));
    expect(resultTexts(rt, boss)).toEqual([]);
    rt.manager.sendMessage(b, 'x', { automated: true });
    await until(() => resultTexts(rt, boss).length === 1);
    const [msg] = resultTexts(rt, boss);
    expect(msg).toMatch(/^\[result from a\]\necho: hello\n\(a: [^\n]+\)\n\n\[result from b\]\necho: merge\+x\n\(b: [^\n]+\)\nteam: [^\n]+$/);
    expect(count(msg!, /\nteam: /g)).toBe(1);
    expect(rt.manager.timeline(boss, 100).filter((e) => e.kind === 'message_received').map((e) => e.text)).toEqual(expect.arrayContaining(['Result from a', 'Result from b']));
    await settle(rt);
    expect(resultTexts(rt, boss)).toHaveLength(1);
  });

  it('on: a single worker report is delivered at once', async () => {
    const { rt, boss, spawn } = setup(true);
    spawn('a', 'hello');
    await until(() => resultTexts(rt, boss).length === 1);
    expect(resultTexts(rt, boss)[0]).toMatch(/^\[result from a\]\necho: hello\n\(a: [^\n]+\)\nteam: [^\n]+$/);
    await settle(rt);
  });

  it('on: a worker that fails while a report is held flushes both in one message, the failure last', async () => {
    const { rt, boss, spawn } = setup(true);
    const a = spawn('a', 'hello');
    const b = spawn('b', 'hang');
    await until(() => reported(rt, a));
    await new Promise((r) => setTimeout(r, 200));
    expect(resultTexts(rt, boss)).toEqual([]);
    await rt.manager.stop(b);
    await until(() => resultTexts(rt, boss).length === 1);
    const [msg] = resultTexts(rt, boss);
    expect(msg).toMatch(/^\[result from a\]\necho: hello\n\(a: [^\n]+\)\n\n\[result from b\] failed/);
    expect(count(msg!, /\nteam: /g)).toBe(1);
    await settle(rt);
  });

  it('on: a held report is delivered after REPORT_HOLD_MS while the sibling still works', async () => {
    const { rt, boss, spawn, advance, now } = setup(true);
    const a = spawn('a', 'hello');
    const b = spawn('b', 'hang');
    await until(() => reported(rt, a));
    rt.manager.flushDueReports(now());
    expect(resultTexts(rt, boss)).toEqual([]);
    advance(REPORT_HOLD_MS);
    rt.manager.flushDueReports(now());
    await until(() => resultTexts(rt, boss).length === 1);
    expect(resultTexts(rt, boss)[0]).toMatch(/^\[result from a\]\necho: hello\n\(a: [^\n]+\)\nteam: [^\n]+$/);
    await settle(rt, b);
  });
});
