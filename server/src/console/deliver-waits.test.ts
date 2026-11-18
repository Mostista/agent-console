import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}

/** The wait ends with the roster line, like the refusals. */
const WAITING = /^waiting: 1 worker still running \(hang\). End your turn now: the result arrives as a message, then call deliver.\nteam: hang working <1m$/;

describe('deliver with running workers', () => {
  it('replies a wait without the error prefix, and nothing changes', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { owns: [], name: 'hang', task: 'hang' })).toMatch(/^Started hang/);
    const reply = await svc.deliver(boss, { outcome: 'Done', next: [] });
    expect(reply).toMatch(WAITING);
    expect(reply.startsWith('error:')).toBe(false);
    expect(rt.manager.getAgent(boss).finished).toBeNull();
    expect(rt.manager.getAgent(boss).delivered ?? null).toBeNull();
    expect(rt.manager.getAgent(boss).status.state).not.toBe('stopped');
    expect(rt.manager.listAgents().find((a) => a.config.name === 'hang')!.finished).toBeNull();
  });

  it('lists several workers in the plural', async () => {
    const { svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'a', task: 'hang' });
    svc.spawn(boss, { owns: [], name: 'b', task: 'hang' });
    expect(await svc.deliver(boss, { outcome: 'Done', next: [] })).toMatch(/^waiting: 2 workers still running \(a, b\). End your turn now: the result arrives as a message, then call deliver.\nteam: a working <1m · b working <1m$/);
  });

  it('a later deliver succeeds once the workers have reported', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'hang', task: 'hang' });
    expect(await svc.deliver(boss, { outcome: 'Done', next: [] })).toMatch(/^waiting:/);
    await rt.manager.stop(rt.manager.listAgents().find((a) => a.config.name === 'hang')!.config.id);
    await until(() => rt.manager.unreportedWorkers(boss).length === 0 && rt.manager.queuedFor(boss) === 0 && rt.manager.getAgent(boss).status.state === 'waiting'); // the failure notice read
    expect(await svc.deliver(boss, { outcome: 'Done', next: [] })).toMatch(/^ok: delivered/);
  });

  it('an open question still refuses with the error, even with workers running', async () => {
    const { svc, boss } = setup();
    svc.request(boss, { title: 'Which colour?', kind: 'question' });
    expect(await svc.deliver(boss, { outcome: 'Done', next: [] })).toMatch(/^error: you cannot deliver yet: your question "Which colour\?" is still unanswered/);
    svc.spawn(boss, { owns: [], name: 'hang', task: 'hang' });
    const both = await svc.deliver(boss, { outcome: 'Done', next: [] });
    expect(both).toMatch(/^error: you cannot deliver yet: .*still unanswered.*worker is still working/s);
  });
});
