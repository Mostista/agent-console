import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { PROTOCOL_NOTE } from './protocol.js';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const m = rt.manager;
  const boss = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const w = m.createAgent({ name: 'writer', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss, w };
}

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const finishedOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).finished;
const replies = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));

describe('the finish tool (console service)', () => {
  it('lets the current turn end normally, then stops the process and fills in the report', async () => {
    const { rt, svc, boss, w } = setup();
    svc.message(boss, { to: 'writer', text: 'start please' }); // boss and writer have talked
    await until(() => stateOf(rt, w) === 'waiting');
    rt.manager.sendMessage(w, 'slow'); // a 400 ms turn
    await until(() => stateOf(rt, w) === 'working');
    const pid = rt.manager.inspect(w).pid;

    const reply = svc.finish(w, { outcome: 'Wrote the intro and the body.', decisions: ['Kept it short', '  ', 'Used plain words'] });
    expect(reply).toBe('ok: you are finished. Reply with one short closing line.');
    // the turn is not cut off: nothing is finished yet
    expect(finishedOf(rt, w)).toBeNull();
    expect(stateOf(rt, w)).toBe('working');
    expect(rt.manager.inspect(w).pid).toBe(pid);

    await until(() => finishedOf(rt, w) !== null);
    expect(replies(rt, w)).toContain('echo: slow'); // the turn completed
    const a = rt.manager.getAgent(w);
    expect(a.finished!.report).toEqual({
      outcome: 'Wrote the intro and the body.',
      decisions: ['Kept it short', 'Used plain words'],
      workedWith: [{ agentId: boss, name: 'boss' }],
      source: 'agent',
    });
    expect(a.finished!.tokens).toBe(a.status.tokensUsedTotal);
    expect(a.finished!.tokens).toBeGreaterThan(0);
    expect(a.finished!.durationMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(a.finished!.at)).not.toBeNaN();
    expect(a.status.state).toBe('stopped');
    expect(rt.manager.inspect(w).pid).toBeUndefined(); // process stopped: no tokens, memory freed
    expect(rt.store.getAgent(w)!.finished).toEqual(a.finished);
    expect(rt.manager.timeline(w, 20).find((e) => e.kind === 'finished')!.text).toBe('Finished: Wrote the intro and the body.');
  });

  it('workedWith comes from the message log in both directions, without duplicates', async () => {
    const { rt, svc, boss, w } = setup();
    const peer = rt.manager.createAgent({ name: 'editor', role: 'worker', reportsTo: boss, model: 'claude-haiku-5-5' }).config.id;
    svc.message(w, { to: 'editor', text: 'check this' });
    svc.message(peer, { to: 'writer', text: 'done' });
    svc.message(w, { to: 'editor', text: 'thanks' });
    svc.message(boss, { to: 'writer', text: 'status?' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/^ok/);
    await until(() => finishedOf(rt, w) !== null);
    expect(finishedOf(rt, w)!.report.workedWith).toEqual([
      { agentId: peer, name: 'editor' },
      { agentId: boss, name: 'boss' },
    ]);
  });

  it('an agent that is not in a turn finishes at once', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'hi');
    await until(() => stateOf(rt, w) === 'waiting');
    expect(svc.finish(w, { outcome: 'All done' })).toMatch(/^ok/);
    await until(() => finishedOf(rt, w) !== null);
    expect(rt.manager.inspect(w).pid).toBeUndefined();
    // and one that never ran at all
    const fresh = rt.manager.createAgent({ name: 'fresh', role: 'worker' }).config.id;
    svc.finish(fresh, { outcome: 'Nothing to do' });
    await until(() => finishedOf(rt, fresh) !== null);
    expect(finishedOf(rt, fresh)!.report.outcome).toBe('Nothing to do');
  });

  it('validates its input with short errors and changes nothing', () => {
    const { rt, svc, w } = setup();
    expect(svc.finish(w, {})).toBe('error: outcome is required');
    expect(svc.finish(w, { outcome: '  ' })).toBe('error: outcome is required');
    expect(svc.finish(w, { outcome: 'x', decisions: 'one' })).toBe('error: decisions must be a list of strings');
    expect(svc.finish(w, { outcome: 'x', decisions: [1] })).toBe('error: decisions must be a list of strings');
    expect(finishedOf(rt, w)).toBeNull();
    expect(() => svc.finish('ghost', { outcome: 'x' })).toThrow(/not found/);
  });

  it('caps the outcome, the number of decisions and their length; a second call says it already finished', async () => {
    const { rt, svc, w } = setup();
    svc.finish(w, { outcome: 'o'.repeat(5000), decisions: Array.from({ length: 12 }, (_, i) => `d${i}${'x'.repeat(500)}`) });
    await until(() => finishedOf(rt, w) !== null);
    const r = finishedOf(rt, w)!.report;
    expect(r.outcome.length).toBeLessThanOrEqual(1500);
    expect(r.decisions).toHaveLength(8);
    expect(r.decisions.every((d) => d.length <= 300)).toBe(true);
    expect(svc.finish(w, { outcome: 'again' })).toBe('error: you have already finished');
  });

  it('does nothing when the process is stopped before the turn ends (a crash or stop never finishes an agent)', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'hang');
    await until(() => stateOf(rt, w) === 'working');
    expect(svc.finish(w, { outcome: 'x' })).toMatch(/^ok/);
    await rt.manager.stop(w);
    expect(finishedOf(rt, w)).toBeNull();
    expect(stateOf(rt, w)).toBe('stopped');
    // the stale request did not survive: the next turn ending does not finish it
    rt.manager.sendMessage(w, 'hi again');
    await until(() => stateOf(rt, w) === 'waiting');
    expect(finishedOf(rt, w)).toBeNull();
  });

  it('drops held messages with a clear status and expires its pending requests', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    // (a suggestion does not hold up `finish`; an unanswered question or approval does, see the guard test below)
    const id = svc.request(w, { title: 'Idea for the user', kind: 'suggestion' }).split(' ')[1]!;
    rt.manager.pause(w);
    rt.manager.sendMessage(w, 'held message', { automated: true });
    expect(rt.manager.getAgent(w).status.queued).toBe(1);
    svc.finish(w, { outcome: 'Done early' });
    await until(() => finishedOf(rt, w) !== null);
    expect(rt.manager.getAgent(w).status.queued).toBe(0);
    expect(rt.manager.getAgent(w).status.paused).toBe(false);
    expect(rt.store.getInboxItem(id)!.status).toBe('expired');
    const status = rt.manager.transcript(w, 0, 100).items.find((i) => i.kind === 'status' && i.status === 'finished');
    expect(status).toMatchObject({ detail: 'messages waiting for it were dropped' });
  });
});

describe('the finish guard for unanswered requests', () => {
  it('refuses while the agent has its own question or approval open, then allows once it is answered', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Which colour scheme?', kind: 'question', options: ['warm', 'cool'] }).split(' ')[1]!;
    expect(svc.finish(w, { outcome: 'Done' })).toBe('error: you cannot finish yet: your question "Which colour scheme?" is still unanswered: end your turn and wait for the reply.');
    expect(finishedOf(rt, w)).toBeNull();
    const a = svc.request(w, { title: 'Delete the old files?', kind: 'approval' }).split(' ')[1]!;
    expect(svc.finish(w, { outcome: 'Done' })).toBe('error: you cannot finish yet: 2 of your questions are still unanswered: end your turn and wait for the reply.');
    svc.resolve(q, 'accept', null, 'warm');
    svc.resolve(a, 'veto', null);
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/^ok: you are finished/);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('a skipped question no longer holds it up, and neither does a suggestion', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Name for the page?', kind: 'question' }).split(' ')[1]!;
    svc.request(w, { title: 'Maybe add a footer', kind: 'suggestion' });
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: your question/);
    svc.resolve(q, 'veto', null);
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/^ok: you are finished/);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('marks the last milestone done and finishes when it is the only one open', async () => {
    const { rt, svc, w } = setup();
    svc.milestones(w, { set: ['Plan', 'Write', 'Verify and finish'] });
    svc.milestones(w, { completed: 2 });
    const reply = svc.finish(w, { outcome: 'Done' });
    expect(reply).toBe('Marked the last milestone done. ok: you are finished. Reply with one short closing line.');
    const ms = rt.manager.getAgent(w).status.milestones!;
    expect(ms.done).toEqual([0, 1, 2]);
    expect(ms.current).toBeNull();
    expect(rt.manager.timeline(w, 20).some((e) => e.text === 'Milestone 3 of 3 closed at finish: Verify and finish')).toBe(true);
    expect(ms.closedAtFinish).toEqual([2]); // only the one finish closed, not the two the agent ticked
    expect(rt.manager.timeline(w, 20).filter((e) => e.text.startsWith('Reached milestone')).length).toBe(2);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('leaves the milestones alone when finish is refused for another reason', () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    svc.milestones(w, { set: ['a', 'b', 'c'] });
    svc.milestones(w, { completed: 2 });
    svc.request(w, { title: 'Which one?', kind: 'question' });
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: 1 milestone still open .* your question "Which one\?" is still unanswered/);
    expect(rt.manager.getAgent(w).status.milestones!.done).toEqual([0, 1]);
    expect(rt.manager.getAgent(w).status.milestones!.closedAtFinish).toBeUndefined(); // a refusal closes nothing
  });

  it('marks all open milestones done and finishes, however many are open', async () => {
    const { rt, svc, w } = setup();
    svc.milestones(w, { set: ['a', 'b', 'c'] });
    svc.milestones(w, { completed: 1 });
    expect(svc.finish(w, { outcome: 'Done' })).toBe('Marked 2 open milestones done. ok: you are finished. Reply with one short closing line.');
    const ms = rt.manager.getAgent(w).status.milestones!;
    expect(ms.done).toEqual([0, 1, 2]);
    expect(ms.current).toBeNull();
    expect(ms.closedAtFinish).toEqual([1, 2]);
    const lines = rt.manager.timeline(w, 20).map((e) => e.text);
    expect(lines).toContain('Milestone 2 of 3 closed at finish: b');
    expect(lines).toContain('Milestone 3 of 3 closed at finish: c');
    expect(lines).toContain('Reached milestone 1 of 3: a');
    await until(() => finishedOf(rt, w) !== null);
  });

  it('closes every milestone for an agent that never ticked any', async () => {
    const { rt, svc, w } = setup();
    svc.milestones(w, { set: ['a', 'b', 'c'] });
    expect(svc.finish(w, { outcome: 'Done' })).toBe('Marked 3 open milestones done. ok: you are finished. Reply with one short closing line.');
    expect(rt.manager.getAgent(w).status.milestones!.done).toEqual([0, 1, 2]);
    expect(rt.manager.getAgent(w).status.milestones!.closedAtFinish).toEqual([0, 1, 2]);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('says nothing about milestones when none are open', async () => {
    const { rt, svc, w } = setup();
    svc.milestones(w, { set: ['a', 'b', 'c'] });
    svc.milestones(w, { completed: 3 });
    expect(svc.finish(w, { outcome: 'Done' })).toBe('ok: you are finished. Reply with one short closing line.');
    expect(rt.manager.getAgent(w).status.milestones!.closedAtFinish).toBeUndefined();
    await until(() => finishedOf(rt, w) !== null);
  });

  it('is combined with the milestone guard in one line', () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    svc.milestones(w, { set: ['a', 'b', 'c'] });
    svc.request(w, { title: 'Which one?', kind: 'question' });
    expect(svc.finish(w, { outcome: 'Done' })).toMatch(/3 milestones still open .* your question "Which one\?" is still unanswered/);
  });
});

describe('/api/console/finish and the protocol', () => {
  it('is an agent route: the agent token works, a missing or wrong one is refused', async () => {
    const { rt, w } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/console/finish',
      headers: { 'x-agent-id': w, 'x-agent-token': rt.console.tokenFor(w) },
      payload: { outcome: 'Done via http' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ text: 'ok: you are finished. Reply with one short closing line.' });
    await until(() => finishedOf(rt, w) !== null);
    expect(finishedOf(rt, w)!.report.outcome).toBe('Done via http');

    const bad = await app.inject({ method: 'POST', url: '/api/console/finish', headers: { 'x-agent-id': w, 'x-agent-token': 'nope' }, payload: { outcome: 'x' } });
    expect(bad.statusCode).toBe(401);
  });

  it('the protocol note mentions finish: when fully done, never with a question open', () => {
    expect(PROTOCOL_NOTE).toContain('`finish`');
    expect(PROTOCOL_NOTE).toMatch(/Call `finish` when fully done, never with a question open\.$/);
  });
});
