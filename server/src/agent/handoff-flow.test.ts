/**
 * Threshold handoff against the fake CLI (docs/autonomy-plan.md T4). The fake reports about 1.2k context from the first turn, so a
 * threshold of 1000 is past at once: the first turn end asks for the note, the second completes the handoff.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
function setup(options: Parameters<typeof makeRuntime>[0] = {}): TestRuntime {
  const rt = makeRuntime(options);
  runtimes.push(rt);
  return rt;
}
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const genOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.generation;
const items = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items;
const userTexts = (rt: TestRuntime, id: string) => items(rt, id).flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const assistantTexts = (rt: TestRuntime, id: string) => items(rt, id).flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));
const statuses = (rt: TestRuntime, id: string) => items(rt, id).flatMap((i) => (i.kind === 'status' ? [i.status] : []));
const asks = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.startsWith('[console] Your context is'));
const continuations = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.includes('continuing your own work after a context handoff'));
const argOf = (rt: TestRuntime, id: string, flag: string) => {
  const args = rt.manager.inspect(id).launch!.args;
  return args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
};
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

describe('threshold handoff with the fake CLI', () => {
  it('a console agent past a low threshold is asked for its note, the note it saves starts gen 2 on a new session with milestones kept', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'lead', role: 'orchestrator', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(id, 'hello');
    const gen1 = rt.manager.getAgent(id).status.sessionId!;
    const pid1 = rt.manager.inspect(id).pid;

    // The first turn end asked for the note (the context, about 1.2k, is past 1k) and the agent is working on it: the turn boundary
    // never shows as waiting, the ask goes out right there.
    await until(() => asks(rt, id).length === 1);
    expect(genOf(rt, id)).toBe(1);
    expect(stateOf(rt, id)).toBe('working');
    expect(rt.console.milestones(id, { set: ['plan', 'build', 'verify'], completed: 1 })).toMatch(/^ok/);
    expect(asks(rt, id)[0]).toContain('Call handoff_note now');
    expect(asks(rt, id)[0]).toContain('goal, done, in progress, next steps, decisions, key files, how to verify');
    expect(rt.console.handoffNote(id, 'Goal: finish the thing.\nDone: half.\nNext: the rest.')).toBe('ok');

    await until(() => genOf(rt, id) === 2 && stateOf(rt, id) === 'waiting');
    const s = rt.manager.getAgent(id).status;
    expect(s.sessionId).not.toBe(gen1);
    expect(argOf(rt, id, '--session-id')).toBe(s.sessionId);
    expect(argOf(rt, id, '--resume')).toBeUndefined();
    expect(rt.manager.inspect(id).pid).not.toBe(pid1);
    expect(s.board!.items.map((i) => [i.title, i.status])).toEqual([['plan', 'done'], ['build', 'doing'], ['verify', 'todo']]);
    expect(s.contextTokens).toBeGreaterThan(0); // the new generation reported its first turn
    expect(s.tokensThisGen).toBeLessThan(s.tokensUsedTotal); // totals span both generations

    // The note is gen 2's first message, the old session ended with reason handoff, and the chain shows both generations.
    expect(continuations(rt, id)).toHaveLength(1);
    expect(continuations(rt, id)[0]).toBe('[console] You are continuing your own work after a context handoff (gen 2). Your note:\n\nGoal: finish the thing.\nDone: half.\nNext: the rest.');
    const sessions = rt.store.listSessions(id);
    expect(sessions.map((x) => [x.gen, x.reason])).toEqual([
      [1, 'handoff'],
      [2, null],
    ]);
    expect(sessions[0]!.contextTokens).toBeGreaterThanOrEqual(1000);
    const chain = rt.manager.generations(id);
    expect(chain.map((g) => [g.gen, g.reason, g.endedAt !== null])).toEqual([
      [1, 'handoff', true],
      [2, null, false],
    ]);
    expect(chain[0]!.contextTokens).toBe(sessions[0]!.contextTokens);
    expect(chain[1]!.contextTokens).toBe(s.contextTokens);

    // Transcript status line and journal lines; the agent was never shown as stopped.
    expect(statuses(rt, id)).toEqual(['started', 'handoff', 'started']);
    const handoffEvents = rt.manager.timeline(id, 50).filter((e) => e.kind === 'handoff').map((e) => e.text);
    expect(handoffEvents).toEqual([
      'Handed off to gen 2 at 1.2k context (note saved)',
      'Wrote a handoff note',
      'Asked for a handoff note: context 1.2k is past 1k',
    ]);
    expect(rt.messages.some((m) => m.type === 'agent.updated' && m.agent.config.id === id && m.agent.status.state === 'stopped')).toBe(false);
  });

  it('never a second handoff right after one: the turn that reads the note does not ask again, a later turn does', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(id, 'hello');
    await until(() => genOf(rt, id) === 2 && stateOf(rt, id) === 'waiting');
    await settle();
    // gen 2's first turn end (context still past 1k) asked for nothing
    expect(asks(rt, id)).toHaveLength(1);
    expect(genOf(rt, id)).toBe(2);
    // the next ordinary turn end does: gen 3 follows
    rt.manager.sendMessage(id, 'more');
    await until(() => genOf(rt, id) === 3 && stateOf(rt, id) === 'waiting');
    expect(asks(rt, id)).toHaveLength(2);
    expect(continuations(rt, id)).toHaveLength(2);
    expect(rt.store.listSessions(id).map((x) => [x.gen, x.reason])).toEqual([
      [1, 'handoff'],
      [2, 'handoff'],
      [3, null],
    ]);
  });

  it('an agent without console tools is asked to reply in text, and its reply becomes the note', async () => {
    const rt = setup({ plainAgents: true });
    const id = rt.manager.createAgent({ name: 'plain', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(id, 'hello');
    await until(() => genOf(rt, id) === 2 && stateOf(rt, id) === 'waiting');
    expect(asks(rt, id)[0]).toContain('Reply with a handoff note as text');
    expect(asks(rt, id)[0]).not.toContain('handoff_note');
    // the fake echoes the ask: that echo is the "note"
    expect(continuations(rt, id)[0]).toContain('Your note:\n\necho: [console] Your context is');
  });

  it('a user message sent during the handoff reaches the new generation, after the note', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(id, 'hello');
    await until(() => asks(rt, id).length === 1);
    expect(rt.manager.sendMessage(id, 'later').queued).toBe(false);
    expect(rt.manager.getAgent(id).status.queued).toBe(1); // held for the new generation
    await until(() => assistantTexts(rt, id).includes('echo: later') && stateOf(rt, id) === 'waiting');
    const texts = userTexts(rt, id);
    const noteAt = texts.findIndex((t) => t.includes('continuing your own work'));
    expect(noteAt).toBeGreaterThan(0);
    expect(texts.indexOf('later')).toBe(noteAt + 1);
    expect(genOf(rt, id)).toBe(2);
    expect(rt.manager.getAgent(id).status.queued).toBe(0);
    // 'later' was answered by the gen 2 process: the status lines put it after the switch
    const kinds = items(rt, id).map((i) => (i.kind === 'status' ? `status:${i.status}` : i.kind === 'user_message' ? `user:${i.text.slice(0, 5)}` : i.kind));
    expect(kinds.indexOf('user:later')).toBeGreaterThan(kinds.lastIndexOf('status:started'));
  });

  it('a worker hands off too, and neither its note nor its reply to the note is reported to the parent', async () => {
    const rt = setup();
    rt.manager.updateSettings({ rosterReminders: false }); // the idle-team nudge would add parent turns to this timing test
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(boss, 'hi');
    await until(() => stateOf(rt, boss) === 'waiting');
    const sub = rt.manager.spawnSubagent(boss, { name: 'adder', task: 'add', model: 'haiku' });
    const w = sub.config.id;
    rt.manager.updateAgent(w, { handoffThreshold: 1000 });
    await until(() => rt.manager.getAgent(w).reports === 1); // the task's result went to the parent
    await until(() => genOf(rt, w) === 2 && stateOf(rt, w) === 'waiting');
    await settle();
    expect(asks(rt, w)[0]).toContain('Reply with a handoff note as text');
    expect(rt.manager.getAgent(w).reports).toBe(1); // the note turn and the continuation turn were not reports
    const bossInbound = userTexts(rt, boss).filter((t) => t.startsWith('[result from adder]'));
    expect(bossInbound).toHaveLength(1);
    // a follow-up from the parent after the handoff is answered as a report again
    expect(rt.console.message(boss, { to: 'adder', text: 'now double it' })).toBe('ok');
    await until(() => rt.manager.getAgent(w).reports === 2);
    await until(() => userTexts(rt, boss).filter((t) => t.startsWith('[result from adder]')).length === 2); // the report count moves before the parent's transcript does
    expect(userTexts(rt, boss).filter((t) => t.startsWith('[result from adder]'))).toHaveLength(2);
  });

  it('never for a paused agent, an agent that is finishing, or an external agent', async () => {
    const rt = setup();
    // paused: the turn finishes, nothing is asked
    const p = rt.manager.createAgent({ name: 'p', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(p, 'slow');
    await until(() => stateOf(rt, p) === 'working');
    rt.manager.pause(p);
    await until(() => stateOf(rt, p) === 'waiting');
    await settle();
    expect(asks(rt, p)).toHaveLength(0);
    expect(genOf(rt, p)).toBe(1);
    // finishing: `finish` was called during the turn, the agent goes to the shelf instead
    const f = rt.manager.createAgent({ name: 'f', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(f, 'slow');
    await until(() => stateOf(rt, f) === 'working');
    rt.manager.requestFinish(f, { outcome: 'done', decisions: [] });
    await until(() => rt.manager.getAgent(f).finished != null);
    await settle();
    expect(asks(rt, f)).toHaveLength(0);
    expect(genOf(rt, f)).toBe(1);
    // external: no process, so no turn boundary ever; its context stays unknown and the chain has nothing to hand off
    const x = rt.manager.createAgent({ name: 'x', external: true, handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(x, 'hello');
    await settle();
    expect(rt.manager.getAgent(x).status.contextTokens).toBe(0);
    expect(asks(rt, x)).toHaveLength(0);
    expect(rt.manager.generations(x)).toEqual([]);
  });

  it('below the threshold nothing happens', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' }).config.id; // default 100k
    rt.manager.sendMessage(id, 'hello');
    await until(() => stateOf(rt, id) === 'waiting');
    await settle();
    expect(asks(rt, id)).toHaveLength(0);
    expect(genOf(rt, id)).toBe(1);
    expect(rt.manager.generations(id)).toHaveLength(1);
  });

  it('a stop during the note turn cancels the handoff; the next turn end asks again', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5', handoffThreshold: 1000 }).config.id;
    rt.manager.sendMessage(id, 'hello');
    await until(() => asks(rt, id).length === 1);
    await rt.manager.stop(id);
    expect(stateOf(rt, id)).toBe('stopped');
    expect(genOf(rt, id)).toBe(1);
    rt.manager.sendMessage(id, 'again');
    await until(() => asks(rt, id).length === 2);
    expect(argOf(rt, id, '--resume')).toBeDefined(); // the same session was resumed first
    await until(() => genOf(rt, id) === 2 && stateOf(rt, id) === 'waiting');
  });
});
