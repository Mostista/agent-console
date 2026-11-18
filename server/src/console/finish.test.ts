import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ServerMessage } from '@console/shared';
import { buildTestApp, fakeCheckPage, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { PROTOCOL_NOTE } from './protocol.js';
import { ConsoleService, DECIDED_BY_AGENT_NOTE, STALE_QUESTION_MS } from './service.js';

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
  // A top-level agent (it reports to nobody): an agent the user made under an orchestrator is that orchestrator's worker, and workers do not finish.
  const w = m.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss, w };
}

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const finishedOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).finished;
const replies = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
/** Not in a turn, nothing unread: `finish` is not refused for a message waiting. */
const settled = (rt: TestRuntime, id: string) => ['waiting', 'idle'].includes(stateOf(rt, id)) && rt.manager.queuedFor(id) === 0;

describe('the finish tool (console service)', () => {
  it('lets the current turn end normally, then stops the process and fills in the report', async () => {
    const { rt, svc, boss, w } = setup();
    svc.message(boss, { to: 'writer', text: 'start please' }); // boss and writer have talked
    await until(() => stateOf(rt, w) === 'waiting');
    rt.manager.sendMessage(w, 'slow', { origin: 'user' }); // a 400 ms turn
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('slow')); // the turn took the message up
    const pid = rt.manager.inspect(w).pid;

    const reply = await svc.finish(w, { outcome: 'Wrote the intro and the body.', decisions: ['Kept it short', '  ', 'Used plain words'] });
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
    const peer = rt.manager.createAgent({ name: 'editor', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    svc.message(w, { to: 'editor', text: 'check this' });
    svc.message(peer, { to: 'writer', text: 'done' });
    svc.message(w, { to: 'editor', text: 'thanks' });
    svc.message(boss, { to: 'writer', text: 'status?' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^ok/);
    await until(() => finishedOf(rt, w) !== null);
    expect(finishedOf(rt, w)!.report.workedWith).toEqual([
      { agentId: peer, name: 'editor' },
      { agentId: boss, name: 'boss' },
    ]);
  });

  it('an agent that is not in a turn finishes at once', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'hi', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(await svc.finish(w, { outcome: 'All done' })).toMatch(/^ok/);
    await until(() => finishedOf(rt, w) !== null);
    expect(rt.manager.inspect(w).pid).toBeUndefined();
    // and one that never ran at all
    const fresh = rt.manager.createAgent({ name: 'fresh', role: 'worker' }).config.id;
    await svc.finish(fresh, { outcome: 'Nothing to do' });
    await until(() => finishedOf(rt, fresh) !== null);
    expect(finishedOf(rt, fresh)!.report.outcome).toBe('Nothing to do');
  });

  it('validates its input with short errors and changes nothing', async () => {
    const { rt, svc, w } = setup();
    expect(await svc.finish(w, {})).toBe('error: outcome is required');
    expect(await svc.finish(w, { outcome: '  ' })).toBe('error: outcome is required');
    expect(await svc.finish(w, { outcome: 'x', decisions: 'one' })).toBe('error: decisions must be a list of strings');
    expect(await svc.finish(w, { outcome: 'x', decisions: [1] })).toBe('error: decisions must be a list of strings');
    expect(finishedOf(rt, w)).toBeNull();
    await expect(svc.finish('ghost', { outcome: 'x' })).rejects.toThrow(/not found/);
  });

  it('caps the outcome, the number of decisions and their length; a second call says it already finished', async () => {
    const { rt, svc, w } = setup();
    await svc.finish(w, { outcome: 'o'.repeat(5000), decisions: Array.from({ length: 12 }, (_, i) => `d${i}${'x'.repeat(500)}`) });
    await until(() => finishedOf(rt, w) !== null);
    const r = finishedOf(rt, w)!.report;
    expect(r.outcome.length).toBeLessThanOrEqual(1500);
    expect(r.decisions).toHaveLength(8);
    expect(r.decisions.every((d) => d.length <= 300)).toBe(true);
    expect(await svc.finish(w, { outcome: 'again' })).toBe('error: you have already finished');
  });

  it('does nothing when the process is stopped before the turn ends (a crash or stop never finishes an agent)', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'busy', { origin: 'user' }); // a turn that never ends
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('busy'));
    expect(await svc.finish(w, { outcome: 'x' })).toMatch(/^ok/);
    await rt.manager.stop(w);
    expect(finishedOf(rt, w)).toBeNull();
    expect(stateOf(rt, w)).toBe('stopped');
    // the stale request did not survive: the next turn ending does not finish it
    rt.manager.sendMessage(w, 'hi again', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(finishedOf(rt, w)).toBeNull();
  });

  it('expires its pending requests and ends its own pause', async () => {
    const { rt, svc, w } = setup();
    // (a suggestion does not hold up `finish`; an unanswered question or approval does, see the guard test below)
    const id = svc.request(w, { title: 'Idea for the user', kind: 'suggestion' }).split(' ')[1]!;
    await rt.manager.pause(w);
    expect(await svc.finish(w, { outcome: 'Done early' })).toMatch(/^ok: you are finished/);
    await until(() => finishedOf(rt, w) !== null);
    expect(rt.manager.getAgent(w).status.paused).toBe(false);
    expect(rt.store.getInboxItem(id)!.status).toBe('expired');
  });

  it('is refused while a message waits for the agent; a retired worker drops what was held for it, with a clear status', async () => {
    const { rt, svc, boss, w } = setup();
    await rt.manager.pause(w);
    rt.manager.sendMessage(w, 'held message', { origin: 'console' });
    expect(rt.manager.getAgent(w).status.queued).toBe(1);
    expect(await svc.finish(w, { outcome: 'Done early' })).toBe('error: you cannot finish yet: 1 message arrived for you during this turn: end your turn, read them, then finish.');
    expect(rt.manager.getAgent(w).status.queued).toBe(1);
    // a worker its parent retires while the user's message waits for it (paused)
    svc.spawn(boss, { owns: [], name: 'scout', task: 'hello' });
    const s = rt.manager.listAgents().find((a) => a.config.name === 'scout')!.config.id;
    await until(() => rt.manager.getAgent(s).reported === true && stateOf(rt, s) === 'waiting');
    await rt.manager.pause(s);
    rt.manager.sendMessage(s, 'held message', { origin: 'user' });
    await rt.manager.retireWorker(boss, s);
    expect(rt.manager.getAgent(s).status.queued).toBe(0);
    const status = rt.manager.transcript(s, 0, 100).items.find((i) => i.kind === 'status' && i.status === 'finished');
    expect(status).toMatchObject({ detail: 'messages waiting for it were dropped' });
  });
});

describe('the finish guard for unanswered requests', () => {
  it('refuses while the agent has its own question or approval open, then allows once it is answered', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Which colour scheme?', kind: 'question', options: ['warm', 'cool'] }).split(' ')[1]!;
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('error: you cannot finish yet: your question "Which colour scheme?" is still unanswered: end your turn and wait for the reply (after 10 min you may finish).');
    expect(finishedOf(rt, w)).toBeNull();
    const a = svc.request(w, { title: 'Delete the old files?', kind: 'approval' }).split(' ')[1]!;
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('error: you cannot finish yet: 2 of your questions are still unanswered: end your turn and wait for the reply (after 10 min you may finish).');
    svc.resolve(q, 'accept', null, 'warm');
    svc.resolve(a, 'veto', null);
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: 2 messages arrived for you during this turn/); // the answers, unread
    await until(() => userTexts(rt, w).length === 2 && settled(rt, w));
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^ok: you are finished/);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('a skipped question no longer holds it up, and neither does a suggestion', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Name for the page?', kind: 'question' }).split(' ')[1]!;
    svc.request(w, { title: 'Maybe add a footer', kind: 'suggestion' });
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: your question/);
    svc.resolve(q, 'veto', null);
    await until(() => userTexts(rt, w).length === 1 && settled(rt, w)); // the skip, read
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^ok: you are finished/);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('a question nobody answered for 10 minutes no longer blocks finish: it is skipped and listed as a decision (fake clock)', async () => {
    const { rt, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    let t = Date.now();
    const sent: ServerMessage[] = [];
    const svc = new ConsoleService({ store: rt.store, agents: rt.manager, broadcast: (m) => sent.push(m), now: () => t, checkPage: fakeCheckPage });
    expect(STALE_QUESTION_MS).toBe(10 * 60_000);
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }, { id: 'b3', status: 'done' }] });
    const q1 = svc.request(w, { title: 'Which look?', kind: 'question', options: ['warm', 'cool'] }).split(' ')[1]!;
    t += 60_000;
    const q2 = svc.request(w, { title: 'Ratings?\nstars or hearts', kind: 'question' }).split(' ')[1]!;
    // a minute after the second question: both are young
    t += 5 * 60_000;
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('error: you cannot finish yet: 2 of your questions are still unanswered: end your turn and wait for the reply (after 10 min you may finish).');
    // the first is 10 min old, the second only 9: one fresh question keeps both
    t += 4 * 60_000;
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: 2 of your questions/);
    expect(rt.store.getInboxItem(q1)!.status).toBe('pending');
    // both are now 10+ min old
    t += 60_000;
    expect(await svc.finish(w, { outcome: 'Built it with defaults', decisions: ['Kept it plain'] })).toBe('ok: you are finished. Reply with one short closing line.');
    await until(() => finishedOf(rt, w) !== null);
    for (const id of [q1, q2]) {
      expect(rt.store.getInboxItem(id)).toMatchObject({ status: 'vetoed', comment: DECIDED_BY_AGENT_NOTE });
      expect(rt.store.getInboxItem(id)!.resolvedAt).not.toBeNull();
    }
    expect(DECIDED_BY_AGENT_NOTE).toBe('decided by the agent (no answer after 10 min)');
    expect(rt.manager.getAgent(w).finished!.report.decisions).toEqual(['Kept it plain', 'Decided myself: Which look? (no answer)', 'Decided myself: Ratings? stars or hearts (no answer)']);
    // the card moved to history and the UI was told; the finishing agent heard nothing about it
    expect(sent.some((m) => m.type === 'inbox.updated' && m.item.id === q1 && m.item.status === 'vetoed')).toBe(true);
    const heard = rt.manager.transcript(w, 0, 100).items.filter((i) => i.kind === 'user_message');
    expect(heard).toHaveLength(0);
  });

  it('stale questions do not help when a worker is still mid-turn, and an old approval counts like a question', async () => {
    const { rt } = setup();
    const w = rt.manager.createAgent({ name: 'lead', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    let t = Date.now();
    const svc = new ConsoleService({ store: rt.store, agents: rt.manager, broadcast: () => undefined, now: () => t, checkPage: fakeCheckPage });
    const a = svc.request(w, { title: 'Delete the old files?', kind: 'approval' }).split(' ')[1]!;
    t += STALE_QUESTION_MS;
    const spawned = svc.spawn(w, { owns: [], name: 'scout', task: 'hang' });
    expect(spawned).toMatch(/^Started scout/);
    const blocked = await svc.finish(w, { outcome: 'Done' });
    // the stale approval no longer holds the finish up, so only the running worker does: a wait
    expect(blocked).toBe('waiting: 1 worker still running (scout). End your turn now: the result arrives as a message, then call finish.\nteam: scout working <1m');
    expect(blocked).not.toContain('unanswered');
    expect(rt.store.getInboxItem(a)!.status).toBe('pending'); // a refusal changes nothing
  });

  it('marks the last milestone done and finishes when it is the only one open', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['Plan', 'Write', 'Verify and finish'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }] });
    const reply = await svc.finish(w, { outcome: 'Done' });
    expect(reply).toBe('Marked 1 open board item done. ok: you are finished. Reply with one short closing line.');
    const items = rt.manager.getAgent(w).status.board!.items;
    expect(items.map((i) => i.status)).toEqual(['done', 'done', 'done']);
    expect(rt.manager.timeline(w, 20).some((e) => e.text === 'Closed at finish, 3 of 3: Verify and finish')).toBe(true);
    expect(items.map((i) => i.closedAtFinish ?? false)).toEqual([false, false, true]); // only the one finish closed, not the two the agent ticked
    expect(rt.manager.timeline(w, 20).filter((e) => e.text.startsWith('Done ')).length).toBe(2);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('leaves the milestones alone when finish is refused for another reason', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }] });
    svc.request(w, { title: 'Which one?', kind: 'question' });
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/^error: you cannot finish yet: 1 board item still open .* your question "Which one\?" is still unanswered/);
    expect(rt.manager.getAgent(w).status.board!.items.map((i) => i.status)).toEqual(['done', 'done', 'todo']);
    expect(rt.manager.getAgent(w).status.board!.items.some((i) => i.closedAtFinish)).toBe(false); // a refusal closes nothing
  });

  it('marks all open milestones done and finishes, however many are open', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }] });
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('Marked 2 open board items done. ok: you are finished. Reply with one short closing line.');
    const items = rt.manager.getAgent(w).status.board!.items;
    expect(items.map((i) => i.status)).toEqual(['done', 'done', 'done']);
    expect(items.map((i) => i.closedAtFinish ?? false)).toEqual([false, true, true]);
    const lines = rt.manager.timeline(w, 20).map((e) => e.text);
    expect(lines).toContain('Closed at finish, 2 of 3: b');
    expect(lines).toContain('Closed at finish, 3 of 3: c');
    expect(lines).toContain('Done 1 of 3: a');
    await until(() => finishedOf(rt, w) !== null);
  });

  it('closes every milestone for an agent that never ticked any', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['a', 'b', 'c'] });
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('Marked 3 open board items done. ok: you are finished. Reply with one short closing line.');
    expect(rt.manager.getAgent(w).status.board!.items.map((i) => i.status)).toEqual(['done', 'done', 'done']);
    expect(rt.manager.getAgent(w).status.board!.items.every((i) => i.closedAtFinish)).toBe(true);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('says nothing about milestones when none are open', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }, { id: 'b3', status: 'done' }] });
    expect(await svc.finish(w, { outcome: 'Done' })).toBe('ok: you are finished. Reply with one short closing line.');
    expect(rt.manager.getAgent(w).status.board!.items.some((i) => i.closedAtFinish)).toBe(false);
    await until(() => finishedOf(rt, w) !== null);
  });

  it('is combined with the milestone guard in one line', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.request(w, { title: 'Which one?', kind: 'question' });
    expect(await svc.finish(w, { outcome: 'Done' })).toMatch(/3 board items still open .* your question "Which one\?" is still unanswered/);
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

  it('the protocol note mentions finish: when fully done, every worker has reported, and no question is open', () => {
    expect(PROTOCOL_NOTE).toContain('`finish`');
    expect(PROTOCOL_NOTE).toMatch(/Call `finish` when the request is fully done, every worker has reported, and no question is open\.$/);
  });
});
