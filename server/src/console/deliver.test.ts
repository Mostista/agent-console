import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DeliveryItem, ServerMessage } from '@console/shared';
import { AUTO_ROUNDS_MAX, DEFAULT_AUTO_ROUNDS, MAX_NEXT_STEP_CHARS } from '@console/shared';
import { buildTestApp, fakeCheckPage, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { continueText } from '../agent/manager.js';
import { DELIVER_NUDGE } from './nudges.js';
import { PROTOCOL_NOTE } from './protocol.js';
import { ConsoleService, DECIDED_BY_AGENT_NOTE, STALE_QUESTION_MS, parseNextSteps } from './service.js';

// No agent finishes itself: `deliver` ends a round. The report is stored, the agent stays on the graph with its process alive and
// nothing queued for it dropped; an orchestrator goes on with its first next step by itself, up to Settings.autoRounds rounds in a row.

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(options: { now?: () => number } = {}) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime(options);
  runtimes.push(rt);
  const m = rt.manager;
  const boss = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  // A top-level agent that is not an orchestrator (it reports to nobody): it delivers, but never goes on by itself.
  const w = m.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss, w };
}

const OK = 'ok: delivered. Reply with one short closing line.';
const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const workOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.work;
const finishedOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).finished;
const deliveredOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).delivered ?? null;
const replies = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const deliveries = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.filter((i): i is DeliveryItem => i.kind === 'delivery');
const continueLines = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.startsWith('[console] Delivered:'));
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
/** Not in a turn, nothing unread: `deliver` is not refused for a message waiting. */
const settled = (rt: TestRuntime, id: string) => ['waiting', 'idle'].includes(stateOf(rt, id)) && rt.manager.queuedFor(id) === 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * The round does work: the orchestrator messages someone (a `message_sent` on its timeline since its last report). The short wait puts
 * the event in a later millisecond than a delivery just before it.
 */
async function didWork(svc: ConsoleService, from: string, to = 'writer'): Promise<void> {
  await sleep(5);
  expect(svc.message(from, { to, text: 'start please' })).toMatch(/^ok/);
}

describe('the deliver tool (console service)', () => {
  it('R1: lets the current turn end, then stores the report; the agent stays on with its process alive and rests in `delivered`', async () => {
    const { rt, svc, boss, w } = setup();
    svc.message(boss, { to: 'writer', text: 'start please' }); // boss and writer have talked
    await until(() => stateOf(rt, w) === 'waiting');
    rt.manager.sendMessage(w, 'slow', { origin: 'user' }); // a 400 ms turn
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('slow')); // the turn took the message up
    const pid = rt.manager.inspect(w).pid;

    const reply = await svc.deliver(w, { outcome: 'Wrote the intro and the body.', decisions: ['Kept it short', '  ', 'Used plain words'] });
    expect(reply).toBe(OK);
    // the turn is not cut off: nothing is delivered yet
    expect(deliveredOf(rt, w)).toBeNull();
    expect(stateOf(rt, w)).toBe('working');

    await until(() => deliveredOf(rt, w) !== null && stateOf(rt, w) === 'waiting');
    expect(replies(rt, w)).toContain('echo: slow'); // the turn completed
    const a = rt.manager.getAgent(w);
    expect(a.finished).toBeNull(); // not on the shelf
    expect(a.delivered!.report).toEqual({
      outcome: 'Wrote the intro and the body.',
      decisions: ['Kept it short', 'Used plain words'],
      workedWith: [{ agentId: boss, name: 'boss' }],
      source: 'agent',
    });
    expect(a.delivered!.tokens).toBeGreaterThan(0);
    expect(a.delivered!.durationMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(a.delivered!.at)).not.toBeNaN();
    expect(a.status.state).toBe('waiting');
    expect(a.status.work).toBe('delivered');
    expect(a.selfRound).toBe(0);
    expect(rt.manager.inspect(w).pid).toBe(pid); // the same process, still alive
    expect(rt.store.getAgent(w)!.delivered).toEqual(a.delivered);
    // one delivery item with the report, no status "finished", and the timeline says delivered
    const items = deliveries(rt, w);
    expect(items).toHaveLength(1);
    expect(items[0]!.info).toEqual(a.delivered);
    expect(items[0]).not.toHaveProperty('continues');
    expect(rt.manager.transcript(w, 0, 1000).items.some((i) => i.kind === 'status' && i.status === 'finished')).toBe(false);
    expect(rt.manager.timeline(w, 20).find((e) => e.kind === 'delivered')!.text).toBe('Delivered: Wrote the intro and the body.');
    expect(rt.manager.timeline(w, 20).some((e) => e.kind === 'finished')).toBe(false);

    // the next message takes it out of `delivered`
    rt.manager.sendMessage(w, 'hi', { origin: 'user' });
    await until(() => replies(rt, w).includes('echo: hi') && stateOf(rt, w) === 'waiting');
    expect(workOf(rt, w)).toBe('ready');
  });

  it('R2: a message that arrives between the accepted deliver and the end of that turn is not dropped: it is taken up next', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('slow'));
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(OK);
    rt.manager.sendMessage(w, 'one more thing', { origin: 'user' });
    await until(() => deliveredOf(rt, w) !== null);
    await until(() => replies(rt, w).includes('echo: one more thing') && settled(rt, w));
    expect(finishedOf(rt, w)).toBeNull();
    // the message was taken up after the delivery: it started a new round
    expect(workOf(rt, w)).toBe('ready');
    const kinds = rt.manager.transcript(w, 0, 1000).items.filter((i) => i.kind === 'delivery' || (i.kind === 'user_message' && i.text === 'one more thing')).map((i) => i.kind);
    expect(kinds).toEqual(['delivery', 'user_message']);
  });

  it('workedWith comes from the message log in both directions, without duplicates', async () => {
    const { rt, svc, boss, w } = setup();
    const peer = rt.manager.createAgent({ name: 'editor', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    svc.message(w, { to: 'editor', text: 'check this' });
    svc.message(peer, { to: 'writer', text: 'done' });
    svc.message(w, { to: 'editor', text: 'thanks' });
    svc.message(boss, { to: 'writer', text: 'status?' });
    await until(() => settled(rt, w) && userTexts(rt, w).length === 2);
    expect(await svc.deliver(w, { outcome: 'Done' })).toMatch(/^ok/);
    await until(() => deliveredOf(rt, w) !== null);
    expect(deliveredOf(rt, w)!.report.workedWith).toEqual([
      { agentId: peer, name: 'editor' },
      { agentId: boss, name: 'boss' },
    ]);
  });

  it('an agent that is not in a turn delivers at once, also one that never ran', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'hi', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'waiting');
    const pid = rt.manager.inspect(w).pid;
    expect(await svc.deliver(w, { outcome: 'All done' })).toMatch(/^ok/);
    expect(deliveredOf(rt, w)).not.toBeNull();
    expect(rt.manager.inspect(w).pid).toBe(pid);
    const fresh = rt.manager.createAgent({ name: 'fresh', role: 'worker' }).config.id;
    expect(await svc.deliver(fresh, { outcome: 'Nothing to do' })).toBe(OK);
    expect(deliveredOf(rt, fresh)!.report.outcome).toBe('Nothing to do');
    expect(deliveredOf(rt, fresh)!.durationMs).toBe(0); // no round was ever started
    expect(finishedOf(rt, fresh)).toBeNull();
  });

  it('validates its input with short errors and changes nothing', async () => {
    const { rt, svc, w } = setup();
    expect(await svc.deliver(w, {})).toBe('error: outcome is required');
    expect(await svc.deliver(w, { outcome: '  ' })).toBe('error: outcome is required');
    expect(await svc.deliver(w, { outcome: 'x', decisions: 'one' })).toBe('error: decisions must be a list of strings');
    expect(await svc.deliver(w, { outcome: 'x', decisions: [1] })).toBe('error: decisions must be a list of strings');
    expect(await svc.deliver(w, { outcome: 'x', next: 'one' })).toBe('error: next must be a list of strings');
    expect(deliveredOf(rt, w)).toBeNull();
    await expect(svc.deliver('ghost', { outcome: 'x' })).rejects.toThrow(/not found/);
  });

  it('caps the outcome, the number of decisions and their length; it can deliver again, and not once the user finished it', async () => {
    const { rt, svc, w } = setup();
    await svc.deliver(w, { outcome: 'o'.repeat(5000), decisions: Array.from({ length: 12 }, (_, i) => `d${i}${'x'.repeat(500)}`) });
    const r = deliveredOf(rt, w)!.report;
    expect(r.outcome.length).toBeLessThanOrEqual(1500);
    expect(r.decisions).toHaveLength(8);
    expect(r.decisions.every((d) => d.length <= 300)).toBe(true);
    expect(await svc.deliver(w, { outcome: 'again' })).toBe(OK);
    expect(deliveredOf(rt, w)!.report.outcome).toBe('again');
    await rt.manager.finishByUser(w, true);
    expect(await svc.deliver(w, { outcome: 'more' })).toBe('error: you have already finished');
  });

  it('a delivery accepted before the process is stopped stands, and the next turn does not deliver it again', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'busy', { origin: 'user' }); // a turn that never ends
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('busy'));
    expect(await svc.deliver(w, { outcome: 'x' })).toMatch(/^ok/);
    expect(deliveredOf(rt, w)).toBeNull(); // not yet: the turn is still running
    await rt.manager.stop(w);
    expect(deliveredOf(rt, w)!.report.outcome).toBe('x');
    expect(deliveries(rt, w)).toHaveLength(1);
    expect(stateOf(rt, w)).toBe('stopped');
    // the request was used up: the next turn ending does not deliver it a second time
    rt.manager.sendMessage(w, 'hi again', { origin: 'user' });
    await until(() => replies(rt, w).includes('echo: hi again') && stateOf(rt, w) === 'waiting');
    expect(deliveries(rt, w)).toHaveLength(1);
    expect(rt.manager.timeline(w, 50).filter((e) => e.kind === 'delivered')).toHaveLength(1);
  });

  it('keeps its pending requests and its own pause', async () => {
    const { rt, svc, w } = setup();
    const id = svc.request(w, { title: 'Idea for the user', kind: 'suggestion' }).split(' ')[1]!;
    await rt.manager.pause(w);
    expect(await svc.deliver(w, { outcome: 'Done early' })).toBe(OK);
    expect(deliveredOf(rt, w)).not.toBeNull();
    expect(rt.manager.getAgent(w).status.paused).toBe(true);
    expect(rt.store.getInboxItem(id)!.status).toBe('pending');
  });

  it('is refused while a message waits for the agent; a retired worker drops what was held for it, with a clear status', async () => {
    const { rt, svc, boss, w } = setup();
    await rt.manager.pause(w);
    rt.manager.sendMessage(w, 'held message', { origin: 'console' });
    expect(rt.manager.getAgent(w).status.queued).toBe(1);
    expect(await svc.deliver(w, { outcome: 'Done early' })).toBe('error: you cannot deliver yet: 1 message arrived for you during this turn: end your turn, read them, then deliver.');
    expect(rt.manager.getAgent(w).status.queued).toBe(1);
    // a worker its parent retires while the user's message waits for it (paused)
    svc.spawn(boss, { owns: [], name: 'scout', task: 'hello' });
    const s = byName(rt, 'scout');
    await until(() => rt.manager.getAgent(s).reported === true && stateOf(rt, s) === 'waiting');
    await rt.manager.pause(s);
    rt.manager.sendMessage(s, 'held message', { origin: 'user' });
    await rt.manager.retireWorker(boss, s);
    expect(rt.manager.getAgent(s).status.queued).toBe(0);
    const status = rt.manager.transcript(s, 0, 100).items.find((i) => i.kind === 'status' && i.status === 'finished');
    expect(status).toMatchObject({ detail: 'messages waiting for it were dropped' });
  });

  it('a worker does not deliver', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'scout', task: 'hello' });
    expect(await svc.deliver(byName(rt, 'scout'), { outcome: 'x', next: [] })).toBe('error: workers do not deliver: end your turn with your report');
  });
});

describe('an orchestrator goes on by itself', () => {
  it('R3: with next and autoRounds 2: round 1 of 2, then round 2 of 2, then it rests', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 2 });
    // the round does work (it writes a file), so its delivery may start a chain
    rt.manager.sendMessage(boss, 'write r3.html', { origin: 'user' });
    await until(() => replies(rt, boss).includes('echo: write r3.html') && settled(rt, boss));
    rt.manager.sendMessage(boss, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, boss) === 'working' && userTexts(rt, boss).includes('slow'));
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it', 'Polish the header'] })).toBe(OK);

    const line1 = continueText(1, 2, 'Review it');
    expect(line1).toBe('[console] Delivered: the user has your report. Go on by yourself, round 1 of 2: Review it. Deliver again when it is done and checked.');
    await until(() => replies(rt, boss).includes(`echo: ${line1}`) && settled(rt, boss));
    expect(continueLines(rt, boss)).toEqual([line1]);
    expect(deliveries(rt, boss)).toHaveLength(1);
    expect(deliveries(rt, boss)[0]!.continues).toEqual({ round: 1, of: 2, step: 'Review it' });
    expect(deliveries(rt, boss)[0]!.info.report.next).toEqual(['Review it', 'Polish the header']);
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);
    expect(workOf(rt, boss)).toBe('ready'); // it took the continue line up: a new round

    // its own next round ends: the second delivery continues with round 2
    expect(await svc.deliver(boss, { outcome: 'Reviewed it', next: ['Fix what the review found!'] })).toBe(OK);
    const line2 = continueText(2, 2, 'Fix what the review found!');
    expect(line2).toContain('round 2 of 2: Fix what the review found! Deliver again');
    await until(() => replies(rt, boss).includes(`echo: ${line2}`) && settled(rt, boss));
    expect(deliveries(rt, boss)[1]!.continues).toEqual({ round: 2, of: 2, step: 'Fix what the review found!' });
    expect(rt.manager.getAgent(boss).selfRound).toBe(2);

    // the third rests: no continue line, no `continues`
    expect(await svc.deliver(boss, { outcome: 'Fixed it', next: ['Add dark mode'] })).toBe(OK);
    await new Promise((r) => setTimeout(r, 200));
    expect(continueLines(rt, boss)).toEqual([line1, line2]);
    expect(deliveries(rt, boss)).toHaveLength(3);
    expect(deliveries(rt, boss)[2]).not.toHaveProperty('continues');
    expect(deliveries(rt, boss)[2]!.info.report.next).toEqual(['Add dark mode']);
    expect(workOf(rt, boss)).toBe('delivered');
    expect(rt.manager.getAgent(boss).selfRound).toBe(2);
    expect(rt.manager.queuedFor(boss)).toBe(0);
  });

  it('R4: a message from the user sets selfRound back to 0, and the next delivery continues again with round 1', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 1 });
    await didWork(svc, boss);
    expect(await svc.deliver(boss, { outcome: 'First', next: ['Review it'] })).toBe(OK); // not in a turn: at once
    await until(() => continueLines(rt, boss).length === 1 && settled(rt, boss));
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);
    expect(await svc.deliver(boss, { outcome: 'Second', next: ['More'] })).toBe(OK);
    expect(workOf(rt, boss)).toBe('delivered'); // the one round is used up
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);

    rt.manager.sendMessage(boss, 'please add a footer', { origin: 'user' });
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(rt.store.getAgent(boss)!.selfRounds).toBe(0);
    await until(() => replies(rt, boss).includes('echo: please add a footer') && settled(rt, boss));
    await didWork(svc, boss); // a fresh chain starts only from a round that did work
    expect(await svc.deliver(boss, { outcome: 'Footer added', next: ['Check it on a phone'] })).toBe(OK);
    await until(() => continueLines(rt, boss).length === 2);
    expect(deliveries(rt, boss).at(-1)!.continues).toEqual({ round: 1, of: 1, step: 'Check it on a phone' });
  });

  it('R5: next [] rests at once; autoRounds 0 always rests; a top-level agent that is not an orchestrator never continues', async () => {
    const { rt, svc, boss, w } = setup();
    expect(rt.manager.getSettings().autoRounds).toBe(DEFAULT_AUTO_ROUNDS);
    rt.manager.sendMessage(boss, 'hi', { origin: 'user' }); // it has talked: between turns it is ready, after a delivery delivered
    await until(() => replies(rt, boss).includes('echo: hi') && settled(rt, boss));
    expect(await svc.deliver(boss, { outcome: 'Done', next: [] })).toBe(OK);
    expect(workOf(rt, boss)).toBe('delivered');
    expect(deliveries(rt, boss)[0]).not.toHaveProperty('continues');
    expect(deliveries(rt, boss)[0]!.info.report).not.toHaveProperty('next');

    rt.manager.updateSettings({ autoRounds: 0 });
    expect(await svc.deliver(boss, { outcome: 'Done', next: ['Review it'] })).toBe(OK);
    expect(workOf(rt, boss)).toBe('delivered');

    rt.manager.updateSettings({ autoRounds: AUTO_ROUNDS_MAX });
    expect(await svc.deliver(w, { outcome: 'Done', next: ['Review it'] })).toBe(OK);
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(OK); // `next` is optional for it
    await new Promise((r) => setTimeout(r, 150));
    for (const id of [boss, w]) {
      expect(continueLines(rt, id)).toEqual([]);
      expect(deliveries(rt, id).every((d) => d.continues === undefined)).toBe(true);
      expect(rt.manager.getAgent(id).selfRound).toBe(0);
    }
    expect(deliveries(rt, w)[0]!.info.report.next).toEqual(['Review it']);
  });

  it('R6: next is validated: required for an orchestrator, a list of strings, at most three, each one line and cut', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 0 });
    expect(await svc.deliver(boss, { outcome: 'Done' })).toBe('error: next is required: what you would do next, or [] when nothing is worth doing');
    expect(await svc.deliver(boss, { outcome: 'Done', next: 'Review it' })).toBe('error: next must be a list of strings');
    expect(await svc.deliver(boss, { outcome: 'Done', next: ['ok', 3] })).toBe('error: next must be a list of strings');
    expect(deliveredOf(rt, boss)).toBeNull();
    const long = 'x'.repeat(MAX_NEXT_STEP_CHARS + 50);
    expect(await svc.deliver(boss, { outcome: 'Done', next: ['  ', ' Review\n it  \n\n carefully ', long, 'third', 'fourth'] })).toBe(OK);
    const next = deliveredOf(rt, boss)!.report.next!;
    expect(next).toHaveLength(3);
    expect(next[0]).toBe('Review it carefully');
    expect(next[1]!.length).toBe(MAX_NEXT_STEP_CHARS);
    expect(next[1]!.endsWith('…')).toBe(true);
    expect(next[2]).toBe('third');
  });

  it('R7: the continue line survives a pause: it is stored while paused and taken up on resume', async () => {
    const { rt, svc, boss } = setup();
    await didWork(svc, boss);
    await rt.manager.pause(boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.manager.queuedFor(boss)).toBe(1);
    expect(userTexts(rt, boss)).toEqual([]);
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);
    rt.manager.resume(boss);
    const line = continueText(1, DEFAULT_AUTO_ROUNDS, 'Review it');
    await until(() => replies(rt, boss).includes(`echo: ${line}`) && settled(rt, boss));
    expect(continueLines(rt, boss)).toEqual([line]);
  });

  it('R9: the report figures are the round: its duration on the clock, and the tokens of the agent and its worker since it began', async () => {
    let t = Date.parse('2026-11-18T10:00:00.000Z');
    const { rt, svc, boss } = setup({ now: () => t });
    rt.manager.updateSettings({ autoRounds: 0 });
    // round 1: the user's request, a worker, its report
    rt.manager.sendMessage(boss, 'build it', { origin: 'user' });
    await until(() => replies(rt, boss).includes('echo: build it') && settled(rt, boss));
    svc.spawn(boss, { owns: [], name: 'scout', task: 'hello' });
    const scout = byName(rt, 'scout');
    await until(() => rt.manager.getAgent(scout).reported === true && userTexts(rt, boss).some((x) => x.startsWith('[result from scout]')) && settled(rt, boss));
    t += 2000;
    expect(await svc.deliver(boss, { outcome: 'First', next: [] })).toBe(OK);
    const first = deliveredOf(rt, boss)!;
    expect(first.durationMs).toBe(2000);
    const all1 = rt.store.tokensOfSince([boss, scout], null);
    expect(first.tokens).toBe(all1);
    expect(rt.store.tokensOfSince([scout], null)).toBeGreaterThan(0);
    // R11: the delivery retired the idle worker
    await until(() => finishedOf(rt, scout) !== null);

    // round 2, a minute later: the user writes, the boss messages its retired worker (which revives it), the worker reports again
    t += 60_000;
    const roundStart = t;
    rt.manager.sendMessage(boss, 'again', { origin: 'user' });
    await until(() => replies(rt, boss).includes('echo: again') && settled(rt, boss));
    expect(rt.store.getAgent(boss)!.roundStartedAt).toBe(roundStart);
    expect(svc.message(boss, { to: 'scout', text: 'one more' })).toBe('ok (revived scout)');
    expect(finishedOf(rt, scout)).toBeNull(); // revived
    await until(() => userTexts(rt, boss).filter((x) => x.startsWith('[result from scout]')).length === 2 && settled(rt, boss));
    t += 5000;
    expect(await svc.deliver(boss, { outcome: 'Second', next: [] })).toBe(OK);
    const second = deliveredOf(rt, boss)!;
    expect(second.durationMs).toBe(5000);
    const round2 = rt.store.tokensOfSince([boss, scout], null) - all1;
    expect(round2).toBeGreaterThan(0);
    expect(second.tokens).toBe(round2); // the round's, not the round before's
    expect(rt.store.tokensOfSince([scout], roundStart)).toBeGreaterThan(0); // the worker's tokens of the round count
    expect(second.tokens).toBeGreaterThan(rt.store.tokensOfSince([boss], roundStart));
    expect(rt.store.getAgent(boss)!.roundStartedAt).toBeNull();
  });

  it('R12: the user finishing an agent that delivered still shelves it, and revive brings it back with selfRound 0', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 1 });
    await didWork(svc, boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    await until(() => continueLines(rt, boss).length === 1 && settled(rt, boss));
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);
    await rt.manager.finishByUser(boss, true);
    expect(finishedOf(rt, boss)).not.toBeNull();
    expect(rt.manager.inspect(boss).pid).toBeUndefined();
    rt.manager.revive(boss);
    expect(finishedOf(rt, boss)).toBeNull();
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(rt.store.getAgent(boss)!.selfRounds).toBe(0);
  });

  it('a worker summary carries neither delivered nor selfRound', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'scout', task: 'hello' });
    const s = rt.manager.getAgent(byName(rt, 'scout'));
    expect(s).not.toHaveProperty('delivered');
    expect(s).not.toHaveProperty('selfRound');
  });
});

describe('the rules for going on by itself', () => {
  const userItems = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.filter((i) => i.kind === 'user_message' && !i.parentToolUseId);
  const deliveredEvents = (rt: TestRuntime, id: string) => rt.manager.timeline(id, 100).filter((e) => e.kind === 'delivered');

  it('S1: a round that changed nothing and used nobody starts no chain; inside a chain a round that did nothing still goes on', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 3 });
    rt.manager.sendMessage(boss, 'what is in this folder?', { origin: 'user' }); // a mere answer
    await until(() => replies(rt, boss).includes('echo: what is in this folder?') && settled(rt, boss));
    expect(await svc.deliver(boss, { outcome: 'Answered', next: ['Build the page'] })).toBe(OK);
    await sleep(150);
    expect(continueLines(rt, boss)).toEqual([]);
    expect(deliveries(rt, boss)[0]).not.toHaveProperty('continues');
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(workOf(rt, boss)).toBe('delivered');

    // the next round writes a file: its delivery starts the chain
    rt.manager.sendMessage(boss, 'write s1.html', { origin: 'user' });
    await until(() => replies(rt, boss).includes('echo: write s1.html') && settled(rt, boss));
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    const line1 = continueText(1, 3, 'Review it');
    await until(() => replies(rt, boss).includes(`echo: ${line1}`) && settled(rt, boss));
    // round 1 only read the continue line (no file, nobody messaged or spawned) and still goes on
    expect(await svc.deliver(boss, { outcome: 'Reviewed it', next: ['Polish it'] })).toBe(OK);
    const line2 = continueText(2, 3, 'Polish it');
    await until(() => replies(rt, boss).includes(`echo: ${line2}`) && settled(rt, boss));
    expect(continueLines(rt, boss)).toEqual([line1, line2]);
    expect(deliveries(rt, boss).map((d) => d.continues?.round ?? null)).toEqual([null, 1, 2]);
    expect(rt.manager.getAgent(boss).selfRound).toBe(2);
  });

  it("S2: the user writes between the accepted deliver and the end of its turn: the delivery completes, no continue line, the user's message is next, selfRound 0", async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 2 });
    await didWork(svc, boss);
    rt.manager.sendMessage(boss, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, boss) === 'working' && userTexts(rt, boss).includes('slow'));
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    rt.manager.sendMessage(boss, 'make it blue', { origin: 'user' });
    await until(() => deliveredOf(rt, boss) !== null);
    await until(() => replies(rt, boss).includes('echo: make it blue') && settled(rt, boss));
    await sleep(100);
    expect(continueLines(rt, boss)).toEqual([]);
    expect(deliveries(rt, boss)).toHaveLength(1);
    expect(deliveries(rt, boss)[0]).not.toHaveProperty('continues');
    expect(deliveredOf(rt, boss)).not.toHaveProperty('continued');
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(rt.store.getAgent(boss)!.selfRounds).toBe(0);
    const order = rt.manager.transcript(boss, 0, 1000).items.filter((i) => i.kind === 'delivery' || (i.kind === 'user_message' && i.text === 'make it blue')).map((i) => i.kind);
    expect(order).toEqual(['delivery', 'user_message']);
  });

  it('S3: a continue line that still waits is withdrawn when the user writes: after Resume only their message is taken up, and the row is gone from the store', async () => {
    const { rt, svc, boss } = setup();
    await didWork(svc, boss);
    await rt.manager.pause(boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    const line = continueText(1, DEFAULT_AUTO_ROUNDS, 'Review it');
    expect(rt.store.listQueue(boss).map((r) => r.text)).toEqual([line]); // stored while paused
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);

    rt.manager.sendMessage(boss, 'stop there, make it blue', { origin: 'user' });
    expect(rt.store.listQueue(boss).map((r) => r.text)).toEqual(['stop there, make it blue']);
    expect(rt.manager.queuedFor(boss)).toBe(1);
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);

    rt.manager.resume(boss);
    await until(() => replies(rt, boss).includes('echo: stop there, make it blue') && settled(rt, boss));
    await sleep(100);
    expect(userTexts(rt, boss)).toEqual(['stop there, make it blue']);
    expect(continueLines(rt, boss)).toEqual([]);
    expect(rt.store.listQueue(boss)).toEqual([]);
  });

  it('S4: `continued` is true on a delivery the agent went on from (item and summary) and absent when it rested', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 1 });
    await didWork(svc, boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK); // not in a turn: at once
    expect(deliveredOf(rt, boss)!.continued).toBe(true);
    expect(deliveries(rt, boss)[0]!.info.continued).toBe(true);
    expect(rt.store.getAgent(boss)!.delivered!.continued).toBe(true);
    await until(() => continueLines(rt, boss).length === 1 && settled(rt, boss));

    expect(await svc.deliver(boss, { outcome: 'Reviewed it', next: ['More'] })).toBe(OK); // the one round is used up: it rests
    expect(deliveries(rt, boss)).toHaveLength(2);
    expect(deliveries(rt, boss)[1]!.info).not.toHaveProperty('continued');
    expect(deliveredOf(rt, boss)).not.toHaveProperty('continued');
    expect(rt.store.getAgent(boss)!.delivered).not.toHaveProperty('continued');
  });

  it('S5: a delivery accepted before a Stop or a pause cut its turn short stands, and the agent does not go on from it', async () => {
    const { rt, svc, boss } = setup();
    const lead = rt.manager.createAgent({ name: 'lead', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.updateSettings({ autoRounds: 2 });
    for (const id of [boss, lead]) {
      await didWork(svc, id);
      rt.manager.sendMessage(id, 'busy', { origin: 'user' }); // a turn that never ends
      await until(() => stateOf(rt, id) === 'working' && userTexts(rt, id).includes('busy'));
      expect(await svc.deliver(id, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
      expect(deliveredOf(rt, id)).toBeNull(); // accepted, waiting for the turn to end
    }
    await rt.manager.stop(boss); // the user's Stop
    await rt.manager.pause(lead); // a pause interrupts the turn
    await until(() => stateOf(rt, lead) === 'stopped');
    for (const id of [boss, lead]) {
      const d = deliveredOf(rt, id)!;
      expect(d.report.outcome).toBe('Built it');
      expect(d.report.next).toEqual(['Review it']);
      expect(d).not.toHaveProperty('continued');
      expect(rt.store.getAgent(id)!.delivered).toEqual(d);
      expect(deliveries(rt, id)).toHaveLength(1);
      expect(deliveries(rt, id)[0]).not.toHaveProperty('continues');
      expect(deliveredEvents(rt, id)).toHaveLength(1);
      expect(rt.manager.queuedFor(id)).toBe(0); // no continue line stored either
      expect(rt.manager.getAgent(id).selfRound).toBe(0);
    }
    // the paused one picks its interrupted turn up on Resume, and still does not go on from the delivery
    rt.manager.resume(lead);
    await until(() => userItems(rt, lead).length === 2 && settled(rt, lead));
    await sleep(100);
    expect(continueLines(rt, lead)).toEqual([]);
    expect(deliveries(rt, lead)).toHaveLength(1);
  });

  it('S6: a round the console sent it on owes a delivery whatever it did: a turn in it that ends without deliver gets the nudge', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ autoRounds: 2 });
    await didWork(svc, boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    await until(() => replies(rt, boss).includes(`echo: ${continueText(1, 2, 'Review it')}`) && settled(rt, boss));
    // since the report it changed no file and used nobody: only the self-run round makes it owed
    expect(rt.manager.deliveryOwed(boss)).toBe(true);
    rt.manager.sendMessage(boss, 'bash', { origin: 'console' }); // a turn with a tool call in the same round, no deliver
    await until(() => userTexts(rt, boss).includes(DELIVER_NUDGE));
    await until(() => settled(rt, boss));
    // the user's message ends the chain: a plain turn after it owes nothing
    expect(await svc.deliver(boss, { outcome: 'Reviewed it', next: [] })).toBe(OK);
    rt.manager.sendMessage(boss, 'hi', { origin: 'user' });
    await until(() => replies(rt, boss).includes('echo: hi') && settled(rt, boss));
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(rt.manager.deliveryOwed(boss)).toBe(false);
  });

  it("S7: the status request is a user message that keeps selfRound and is not one of the user's requests", async () => {
    const { rt, svc, boss } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    rt.manager.updateSettings({ autoRounds: 2 });
    await didWork(svc, boss);
    expect(await svc.deliver(boss, { outcome: 'Built it', next: ['Review it'] })).toBe(OK);
    await until(() => replies(rt, boss).includes(`echo: ${continueText(1, 2, 'Review it')}`) && settled(rt, boss));
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);

    const res = await app.inject({ method: 'POST', url: `/api/agents/${boss}/status-request` });
    expect(res.statusCode).toBe(200);
    const asked = userItems(rt, boss).at(-1)!;
    expect(res.json().text).toBe(`echo: ${asked.kind === 'user_message' ? asked.text : ''}`);
    expect(asked).toMatchObject({ from: { origin: 'user' } }); // it is the user's message
    expect(rt.manager.getAgent(boss).selfRound).toBe(1);
    expect(rt.store.getAgent(boss)!.selfRounds).toBe(1);
    expect(rt.store.getAgent(boss)!.userRequests).toEqual([]);

    // a plain message from the user does both
    rt.manager.sendMessage(boss, 'add a footer', { origin: 'user' });
    expect(rt.manager.getAgent(boss).selfRound).toBe(0);
    expect(rt.store.getAgent(boss)!.userRequests).toEqual(['add a footer']);
  });

  it("S8: an echo whose row was dropped before it arrived has no `from`; an echo with no row at all is the console's", async () => {
    const { rt, w } = setup();
    rt.manager.sendMessage(w, 'short', { origin: 'user' }); // a 150 ms turn
    rt.manager.sendMessage(w, 'second', { origin: 'user' }); // written to the process too, taken up after it
    await until(() => userTexts(rt, w).includes('short'));
    expect(userTexts(rt, w)).not.toContain('second');
    await rt.manager.stop(w); // drops the stored row; the CLI still takes the line up before it exits (graceful stop)
    const second = userItems(rt, w).find((i) => i.kind === 'user_message' && i.text === 'second');
    expect(second).toBeDefined();
    expect(second).not.toHaveProperty('from');
    expect(userItems(rt, w).find((i) => i.kind === 'user_message' && i.text === 'short')).toMatchObject({ from: { origin: 'user' } });

    // a line the console writes straight to the process (the interrupted turn's continuation) has no row: the console's
    rt.manager.sendMessage(w, 'busy', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'working' && userTexts(rt, w).includes('busy'));
    const before = userItems(rt, w).length;
    await rt.manager.pause(w);
    rt.manager.resume(w);
    await until(() => userItems(rt, w).length === before + 1);
    expect(userItems(rt, w).at(-1)).toMatchObject({ from: { origin: 'console' } });
  });
});

describe('continueText and parseNextSteps', () => {
  it('continueText: the round, the limit and the step, with a final full stop when it has no end punctuation', () => {
    expect(continueText(1, 3, 'Review it')).toBe('[console] Delivered: the user has your report. Go on by yourself, round 1 of 3: Review it. Deliver again when it is done and checked.');
    expect(continueText(2, 3, 'Is it fast?')).toBe('[console] Delivered: the user has your report. Go on by yourself, round 2 of 3: Is it fast? Deliver again when it is done and checked.');
    expect(continueText(3, 3, 'Ship it! ')).toContain('round 3 of 3: Ship it! Deliver again');
    expect(continueText(1, 1, 'Fix the menu.')).toContain('round 1 of 1: Fix the menu. Deliver again');
  });

  it('parseNextSteps: missing is required only of an orchestrator; anything but strings is refused', () => {
    expect(parseNextSteps(undefined, true)).toBe('error: next is required: what you would do next, or [] when nothing is worth doing');
    expect(parseNextSteps(undefined, false)).toEqual([]);
    expect(parseNextSteps([], true)).toEqual([]);
    expect(parseNextSteps({ a: 1 }, false)).toBe('error: next must be a list of strings');
    expect(parseNextSteps(['a', 'b', 'c', 'd'], true)).toEqual(['a', 'b', 'c']);
    expect(parseNextSteps(['\n a\tb \n'], true)).toEqual(['a b']);
  });
});

describe('the deliver guard for unanswered requests', () => {
  it('refuses while the agent has its own question or approval open, then allows once it is answered', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Which colour scheme?', kind: 'question', options: ['warm', 'cool'] }).split(' ')[1]!;
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe('error: you cannot deliver yet: your question "Which colour scheme?" is still unanswered: end your turn and wait for the reply (after 10 min you may deliver).');
    expect(deliveredOf(rt, w)).toBeNull();
    const a = svc.request(w, { title: 'Delete the old files?', kind: 'approval' }).split(' ')[1]!;
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe('error: you cannot deliver yet: 2 of your questions are still unanswered: end your turn and wait for the reply (after 10 min you may deliver).');
    svc.resolve(q, 'accept', null, 'warm');
    svc.resolve(a, 'veto', null);
    expect(await svc.deliver(w, { outcome: 'Done' })).toMatch(/^error: you cannot deliver yet: 2 messages arrived for you during this turn/); // the answers, unread
    await until(() => userTexts(rt, w).length === 2 && settled(rt, w));
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(OK);
    expect(deliveredOf(rt, w)).not.toBeNull();
  });

  it('a skipped question no longer holds it up, and neither does a suggestion', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    const q = svc.request(w, { title: 'Name for the page?', kind: 'question' }).split(' ')[1]!;
    svc.request(w, { title: 'Maybe add a footer', kind: 'suggestion' });
    expect(await svc.deliver(w, { outcome: 'Done' })).toMatch(/^error: you cannot deliver yet: your question/);
    svc.resolve(q, 'veto', null);
    await until(() => userTexts(rt, w).length === 1 && settled(rt, w)); // the skip, read
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(OK);
  });

  it('a question nobody answered for 10 minutes no longer blocks deliver: it is skipped and listed as a decision (fake clock)', async () => {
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
    t += 5 * 60_000;
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe('error: you cannot deliver yet: 2 of your questions are still unanswered: end your turn and wait for the reply (after 10 min you may deliver).');
    t += 4 * 60_000;
    expect(await svc.deliver(w, { outcome: 'Done' })).toMatch(/^error: you cannot deliver yet: 2 of your questions/);
    expect(rt.store.getInboxItem(q1)!.status).toBe('pending');
    t += 60_000;
    expect(await svc.deliver(w, { outcome: 'Built it with defaults', decisions: ['Kept it plain'] })).toBe(OK);
    for (const id of [q1, q2]) {
      expect(rt.store.getInboxItem(id)).toMatchObject({ status: 'vetoed', comment: DECIDED_BY_AGENT_NOTE });
      expect(rt.store.getInboxItem(id)!.resolvedAt).not.toBeNull();
    }
    expect(DECIDED_BY_AGENT_NOTE).toBe('decided by the agent (no answer after 10 min)');
    expect(deliveredOf(rt, w)!.report.decisions).toEqual(['Kept it plain', 'Decided myself: Which look? (no answer)', 'Decided myself: Ratings? stars or hearts (no answer)']);
    expect(sent.some((m) => m.type === 'inbox.updated' && m.item.id === q1 && m.item.status === 'vetoed')).toBe(true);
    expect(rt.manager.transcript(w, 0, 100).items.filter((i) => i.kind === 'user_message')).toHaveLength(0);
  });

  it('stale questions do not help when a worker is still mid-turn, and an old approval counts like a question', async () => {
    const { rt } = setup();
    const w = rt.manager.createAgent({ name: 'lead', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    let t = Date.now();
    const svc = new ConsoleService({ store: rt.store, agents: rt.manager, broadcast: () => undefined, now: () => t, checkPage: fakeCheckPage });
    const a = svc.request(w, { title: 'Delete the old files?', kind: 'approval' }).split(' ')[1]!;
    t += STALE_QUESTION_MS;
    expect(svc.spawn(w, { owns: [], name: 'scout', task: 'hang' })).toMatch(/^Started scout/);
    const blocked = await svc.deliver(w, { outcome: 'Done', next: [] });
    expect(blocked).toBe('waiting: 1 worker still running (scout). End your turn now: the result arrives as a message, then call deliver.\nteam: scout working <1m');
    expect(blocked).not.toContain('unanswered');
    expect(rt.store.getInboxItem(a)!.status).toBe('pending');
  });

  it('marks the last board item done when it is the only one open', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['Plan', 'Write', 'Verify and deliver'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }] });
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(`Marked 1 open board item done. ${OK}`);
    const items = rt.manager.getAgent(w).status.board!.items;
    expect(items.map((i) => i.status)).toEqual(['done', 'done', 'done']);
    expect(rt.manager.timeline(w, 20).some((e) => e.text === 'Closed at delivery, 3 of 3: Verify and deliver')).toBe(true);
    expect(items.map((i) => i.closedAtFinish ?? false)).toEqual([false, false, true]);
    expect(rt.manager.timeline(w, 20).filter((e) => e.text.startsWith('Done ')).length).toBe(2);
  });

  it('leaves the board alone when the delivery is refused for another reason', async () => {
    const { rt, svc, w } = setup();
    rt.manager.updateAgent(w, { reportsTo: null });
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }] });
    svc.request(w, { title: 'Which one?', kind: 'question' });
    expect(await svc.deliver(w, { outcome: 'Done' })).toMatch(/^error: you cannot deliver yet: 1 board item still open .* your question "Which one\?" is still unanswered/);
    expect(rt.manager.getAgent(w).status.board!.items.map((i) => i.status)).toEqual(['done', 'done', 'todo']);
    expect(rt.manager.getAgent(w).status.board!.items.some((i) => i.closedAtFinish)).toBe(false);
  });

  it('marks all open board items done, however many are open; none open: nothing said', async () => {
    const { rt, svc, w } = setup();
    svc.board(w, { add: ['a', 'b', 'c'] });
    svc.board(w, { update: [{ id: 'b1', status: 'done' }] });
    expect(await svc.deliver(w, { outcome: 'Done' })).toBe(`Marked 2 open board items done. ${OK}`);
    const items = rt.manager.getAgent(w).status.board!.items;
    expect(items.map((i) => i.closedAtFinish ?? false)).toEqual([false, true, true]);
    const lines = rt.manager.timeline(w, 20).map((e) => e.text);
    expect(lines).toContain('Closed at delivery, 2 of 3: b');
    expect(lines).toContain('Closed at delivery, 3 of 3: c');
    expect(await svc.deliver(w, { outcome: 'Again' })).toBe(OK);
  });
});

describe('/api/console/deliver and the protocol', () => {
  it('is an agent route: the agent token works, a missing or wrong one is refused', async () => {
    const { rt, w } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/console/deliver',
      headers: { 'x-agent-id': w, 'x-agent-token': rt.console.tokenFor(w) },
      payload: { outcome: 'Done via http', next: [] },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ text: OK });
    expect(deliveredOf(rt, w)!.report.outcome).toBe('Done via http');

    const bad = await app.inject({ method: 'POST', url: '/api/console/deliver', headers: { 'x-agent-id': w, 'x-agent-token': 'nope' }, payload: { outcome: 'x' } });
    expect(bad.statusCode).toBe(401);
    const gone = await app.inject({ method: 'POST', url: '/api/console/finish', headers: { 'x-agent-id': w, 'x-agent-token': rt.console.tokenFor(w) }, payload: { outcome: 'x' } });
    expect(gone.statusCode).toBe(404);
  });

  it('autoRounds is a setting: default, PATCH within the range, refused outside it', async () => {
    const { rt } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json().autoRounds).toBe(DEFAULT_AUTO_ROUNDS);
    const set = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { autoRounds: 5 } });
    expect(set.statusCode).toBe(200);
    expect(set.json().autoRounds).toBe(5);
    expect(rt.manager.getSettings().autoRounds).toBe(5);
    expect((await app.inject({ method: 'PATCH', url: '/api/settings', payload: { autoRounds: AUTO_ROUNDS_MAX + 1 } })).statusCode).toBe(400);
  });

  it('the protocol note mentions deliver: when done, every worker has reported, no question is open, and it stays on', () => {
    expect(PROTOCOL_NOTE).toMatch(/Call `deliver` when what was asked is done, every worker has reported, and no question is open; you stay on after it\.$/);
    expect(PROTOCOL_NOTE).not.toContain('`finish`');
  });
});
