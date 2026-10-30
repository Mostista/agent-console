import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

// One pause model: every agent has a `paused` flag and one `held` queue. Pause-all pauses every agent; a pause from the
// menu pauses one. See AgentManager.pauseAll / resumeAll / pause / resume.

const runtimes: TestRuntime[] = [];
function setup(): TestRuntime {
  const rt = makeRuntime();
  runtimes.push(rt);
  return rt;
}
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const mk = (rt: TestRuntime, name: string) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5' }).config.id;
const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));

describe('pause-all and per-agent pause share one queue', () => {
  it('pause-all pauses every agent, holds agent messages in order, and a user message to anyone delivers them', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    await rt.manager.pauseAll();
    expect(rt.manager.listAgents().every((x) => x.status.paused)).toBe(true);
    expect(rt.manager.isPaused).toBe(true);

    rt.manager.sendMessage(a, 'one', { automated: true });
    rt.manager.sendMessage(a, 'two', { automated: true });
    expect(status(rt, a).queued).toBe(2);
    expect(status(rt, a).state).toBe('idle'); // not woken up

    rt.manager.sendMessage(b, 'hello'); // the user spoke: the pause-all is over for everyone
    expect(rt.manager.isPaused).toBe(false);
    expect(rt.manager.listAgents().every((x) => !x.status.paused)).toBe(true);
    await until(() => userTexts(rt, a).length === 2 && userTexts(rt, b).length === 1);
    expect(userTexts(rt, a)).toEqual(['one', 'two']);
  });

  it('an agent paused on its own stays paused (and keeps its held messages) when a pause-all ends', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    rt.manager.pause(a);
    rt.manager.sendMessage(a, 'held before'); // a user message to a paused agent is held, not delivered
    await rt.manager.pauseAll();
    expect(status(rt, a).queued).toBe(1); // pause-all did not drop it
    expect(rt.manager.resumeAll()).toBe(0); // only b was paused by the pause-all
    expect(status(rt, a).paused).toBe(true);
    expect(status(rt, a).queued).toBe(1);
    expect(status(rt, b).paused).toBe(false);
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).includes('held before'));
  });

  it('a user message to a menu-paused agent is held; it does not end anything else', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    rt.manager.pause(a);
    expect(rt.manager.sendMessage(a, 'hi').queued).toBe(true);
    expect(status(rt, a)).toMatchObject({ paused: true, queued: 1, state: 'idle' });
    expect(rt.manager.transcript(a, 0, 100).items.some((i) => i.kind === 'status' && i.status === 'held')).toBe(true);
    rt.manager.resume(a);
    await until(() => userTexts(rt, a).includes('hi'));
  });

  it('resuming agents one by one ends the pause-all with the last one', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    await rt.manager.pauseAll();
    rt.manager.resume(a);
    expect(rt.manager.isPaused).toBe(true);
    expect(status(rt, b).paused).toBe(true);
    rt.manager.resume(b);
    expect(rt.manager.isPaused).toBe(false);
  });

  it('an agent created during a pause-all is paused too', async () => {
    const rt = setup();
    mk(rt, 'alpha');
    await rt.manager.pauseAll();
    const late = mk(rt, 'late');
    expect(status(rt, late).paused).toBe(true);
    rt.manager.sendMessage(late, 'x', { automated: true });
    expect(status(rt, late).state).toBe('idle');
    expect(rt.manager.resumeAll()).toBe(1);
    await until(() => userTexts(rt, late).includes('x'));
  });

  it('Stop drops what a pause held, but a fresh session keeps it', async () => {
    const rt = setup();
    const a = mk(rt, 'alpha');
    const b = mk(rt, 'beta');
    rt.manager.pause(a);
    rt.manager.pause(b);
    rt.manager.sendMessage(a, 'x');
    rt.manager.sendMessage(b, 'y');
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
