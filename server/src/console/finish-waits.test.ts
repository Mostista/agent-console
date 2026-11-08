import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(finishWaits: boolean) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ finishWaits });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}

const WAITING = /^waiting: 1 worker still running \(hang\); finish again when they report$/;

describe('finishWaits (finish with running workers)', () => {
  it('on: replies a wait without the error prefix, and nothing changes', async () => {
    const { rt, svc, boss } = setup(true);
    expect(svc.spawn(boss, { name: 'hang', task: 'hang' })).toMatch(/^Started hang/);
    const reply = await svc.finish(boss, { outcome: 'Done' });
    expect(reply).toMatch(WAITING);
    expect(reply.startsWith('error:')).toBe(false);
    expect(rt.manager.getAgent(boss).finished).toBeNull();
    expect(rt.manager.getAgent(boss).status.state).not.toBe('stopped');
    expect(rt.manager.listAgents().find((a) => a.config.name === 'hang')!.finished).toBeNull();
  });

  it('lists several workers in the plural', async () => {
    const { svc, boss } = setup(true);
    svc.spawn(boss, { name: 'a', task: 'hang' });
    svc.spawn(boss, { name: 'b', task: 'hang' });
    expect(await svc.finish(boss, { outcome: 'Done' })).toMatch(/^waiting: 2 workers still running \(a, b\); finish again when they report$/);
  });

  it('off: the old error stays', async () => {
    const { svc, boss } = setup(false);
    svc.spawn(boss, { name: 'hang', task: 'hang' });
    expect(await svc.finish(boss, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: 1 subagent is still running/);
  });

  it('a later finish succeeds once the workers have reported', async () => {
    const { rt, svc, boss } = setup(true);
    svc.spawn(boss, { name: 'hang', task: 'hang' });
    expect(await svc.finish(boss, { outcome: 'Done' })).toMatch(/^waiting:/);
    await rt.manager.stop(rt.manager.listAgents().find((a) => a.config.name === 'hang')!.config.id);
    await until(() => rt.manager.runningSubagents(boss).length === 0);
    expect(await svc.finish(boss, { outcome: 'Done' })).toMatch(/^ok: you are finished/);
  });

  it('an open question still refuses with the error, even with workers running', async () => {
    const { svc, boss } = setup(true);
    svc.request(boss, { title: 'Which colour?', kind: 'question' });
    expect(await svc.finish(boss, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: your question "Which colour\?" is still unanswered/);
    svc.spawn(boss, { name: 'hang', task: 'hang' });
    const both = await svc.finish(boss, { outcome: 'Done' });
    expect(both).toMatch(/^error: you cannot finish yet: .*still unanswered.*subagent is still running/s);
  });
});
