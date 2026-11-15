import { afterEach, describe, expect, it } from 'vitest';
import { MAX_RUNNING_SUBAGENTS } from '@console/shared';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { GUARD_WINDOW_MS, LOOP_BLOCK_MS } from './guard.js';
import { IDLE_TEAM_TEXT, NUDGE_EVERY_MS, SILENT_WORKER_MS, STALE_REQUEST_MS, formatClock } from './nudges.js';

/**
 * The self-driving loop end to end, on the fake CLI with a fake clock shared by the manager and the
 * console service: team-scoped guards, refusals that say when they lift, the one retry, and the three nudges.
 */

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});


/** An orchestrator with two workers that report to it, a free worker and a reviewer; `advance` moves the shared clock. */
function team() {
  process.env.LOG_LEVEL = 'silent';
  let t = Date.now();
  const rt = makeRuntime({ now: () => t });
  runtimes.push(rt);
  rt.manager.updateSettings({ maxConcurrentAgents: 12 });
  const m = rt.manager;
  const orch = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const w1 = m.createAgent({ name: 'scraper', role: 'worker', reportsTo: orch }).config.id;
  const w2 = m.createAgent({ name: 'tester', role: 'worker', reportsTo: orch }).config.id;
  const free = m.createAgent({ name: 'loner', role: 'worker' }).config.id;
  const rev = m.createAgent({ name: 'judge', role: 'reviewer' }).config.id;
  return { rt, svc: rt.console, orch, w1, w2, free, rev, advance: (ms: number) => (t += ms), now: () => t };
}

const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
/** The console lines an agent got; the idle-team nudge (its own tests are in team.test.ts) is left out. */
const consoleLines = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.startsWith('[console] ') && t !== IDLE_TEAM_TEXT);
/** Worker results arrive batched (several in one message): every "[result from" at a line start counts. */
const resultCount = (rt: TestRuntime, id: string) => userTexts(rt, id).reduce((n, t) => n + (t.match(/^\[result from /gm) ?? []).length, 0);
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!;
const pause = (ms = 120) => new Promise((r) => setTimeout(r, ms));

describe('team-scoped guards', () => {
  it('a parent briefs 6 workers and exchanges 10 messages with each inside a minute, nothing refused', async () => {
    const { rt, svc, orch, advance } = team();
    const names = Array.from({ length: MAX_RUNNING_SUBAGENTS }, (_, i) => `w${i}`);
    for (const n of names) expect(svc.spawn(orch, { name: n, task: 'hello' })).toMatch(/^Started /);
    await until(() => names.every((n) => byName(rt, n).reported === true));
    for (let i = 0; i < 10; i++) {
      for (const n of names) expect(svc.message(orch, { to: n, text: `follow-up ${i}` })).toBe('ok');
      advance(5000);
    }
    await until(() => names.every((n) => userTexts(rt, byName(rt, n).config.id).length === 11), 20_000);
    await until(() => resultCount(rt, orch) === names.length * 11, 20_000);
    expect(svc.list().filter((i) => i.kind === 'system')).toEqual([]);
    // a worker's follow-up arrives as plain text (more work on the same task), not as "[message from boss]"
    expect(userTexts(rt, byName(rt, 'w0').config.id)[1]).toBe('follow-up 0');
  });

  it("a worker's requests to its orchestrator are never refused either", async () => {
    const { rt, svc, orch, w1 } = team();
    for (let i = 0; i < 20; i++) expect(svc.request(w1, { title: `q${i}`, kind: 'question' })).toMatch(/^ok [0-9a-f]{10} sent to boss$/);
    await until(() => userTexts(rt, orch).length === 20);
  });

  it('a peer pair blocked as a loop lifts by itself after 10 minutes', () => {
    const { svc, free, rev, advance } = team();
    for (let i = 0; i < 3; i++) {
      expect(svc.message(free, { to: 'judge', text: 'q' })).toBe('ok');
      expect(svc.message(rev, { to: 'loner', text: 'a' })).toBe('ok');
    }
    expect(svc.message(free, { to: 'judge', text: 'again' })).toMatch(/^blocked: /);
    advance(LOOP_BLOCK_MS - 1);
    expect(svc.message(free, { to: 'judge', text: 'again' })).toMatch(/^blocked: /);
    advance(1);
    expect(svc.message(free, { to: 'judge', text: 'fresh' })).toBe('ok');
  });

  it('every refusal names the time it lifts', () => {
    const { svc, free, rev, advance, now } = team();
    const t0 = now();
    for (let i = 0; i < 6; i++) svc.message(free, { to: 'judge', text: `n${i}` });
    expect(svc.message(free, { to: 'judge', text: 'more' })).toContain(`after ${formatClock(t0 + GUARD_WINDOW_MS)}`);
    advance(GUARD_WINDOW_MS);
    for (let i = 0; i < 3; i++) {
      svc.message(rev, { to: 'loner', text: 'q' });
      svc.message(free, { to: 'judge', text: 'a' });
    }
    expect(svc.message(rev, { to: 'loner', text: 'q' })).toContain(`after ${formatClock(now() + LOOP_BLOCK_MS)}`);
  });
});

describe('a refused message is retried once when the guard lifts', () => {
  it('rate limited: delivered on the tick after the window, and the sender is told', async () => {
    const { rt, svc, free, rev, advance } = team();
    for (let i = 0; i < 6; i++) svc.message(free, { to: 'judge', text: `n${i}` });
    expect(svc.message(free, { to: 'judge', text: 'one more thing' })).toMatch(/^rate limited/);
    svc.tick();
    await until(() => userTexts(rt, rev).length === 6); // the six deliveries take longer than a pause under load
    await pause();
    expect(userTexts(rt, rev)).toHaveLength(6); // not yet
    advance(GUARD_WINDOW_MS - 1);
    svc.tick();
    await pause();
    expect(userTexts(rt, rev)).toHaveLength(6);
    advance(1);
    svc.tick();
    await until(() => userTexts(rt, rev).length === 7);
    expect(userTexts(rt, rev)[6]).toBe('[message from loner] one more thing');
    await until(() => consoleLines(rt, free).length === 1);
    expect(consoleLines(rt, free)[0]).toBe('[console] your message to judge was delivered now ("one more thing").');
    // once: a later tick delivers nothing more
    advance(GUARD_WINDOW_MS);
    svc.tick();
    await pause();
    expect(userTexts(rt, rev)).toHaveLength(7);
    expect(rt.manager.timeline(free, 50).some((e) => e.kind === 'message_sent')).toBe(true);
  });

  it('loop blocked: delivered as soon as the user writes to either agent, without waiting for a tick', async () => {
    const { rt, svc, free, rev } = team();
    for (let i = 0; i < 3; i++) {
      svc.message(free, { to: 'judge', text: 'q' });
      svc.message(rev, { to: 'loner', text: 'a' });
    }
    expect(svc.message(free, { to: 'judge', text: 'last word' })).toMatch(/^blocked: /);
    svc.noteUserMessage(rev); // the user wrote to the reviewer in chat
    await until(() => userTexts(rt, rev).length === 4);
    expect(userTexts(rt, rev)[3]).toBe('[message from loner] last word');
    await until(() => consoleLines(rt, free).length === 1);
  });

  it('a newer refused message to the same recipient replaces the waiting one', async () => {
    const { rt, svc, free, rev, advance } = team();
    for (let i = 0; i < 6; i++) svc.message(free, { to: 'judge', text: `n${i}` });
    expect(svc.message(free, { to: 'judge', text: 'first draft' })).not.toMatch(/replaces/);
    expect(svc.message(free, { to: 'judge', text: 'second draft' })).toMatch(/replaces your earlier waiting message to judge/);
    advance(GUARD_WINDOW_MS);
    svc.tick();
    await until(() => userTexts(rt, rev).length === 7);
    expect(userTexts(rt, rev)[6]).toBe('[message from loner] second draft');
  });

  it('refused again at the retry: the sender is told and the message is dropped', async () => {
    const { rt, svc, orch, free, rev, advance } = team();
    // the reviewer is flooded by peers: the free worker's message waits for the inbound cap
    const peers = Array.from({ length: 5 }, (_, i) => rt.manager.createAgent({ name: `peer${i}`, role: 'reviewer' }).config.id);
    const flood = () => {
      for (let i = 0; i < 10; i++) expect(svc.message(peers[i % peers.length]!, { to: 'judge', text: `p${i}` })).toBe('ok');
    };
    flood();
    expect(svc.message(free, { to: 'judge', text: 'me too' })).toMatch(/^rate limited: judge has too many incoming/);
    advance(GUARD_WINDOW_MS);
    flood(); // full again right when the retry is due
    svc.tick();
    await until(() => consoleLines(rt, free).length === 1);
    expect(consoleLines(rt, free)[0]).toMatch(/^\[console\] your waiting message to judge was not delivered: still rate limited\. Send it again after \d\d:\d\d if it still matters\.$/);
    expect(userTexts(rt, rev).some((t) => t.includes('me too'))).toBe(false);
    advance(GUARD_WINDOW_MS);
    svc.tick();
    await pause();
    expect(userTexts(rt, rev).some((t) => t.includes('me too'))).toBe(false); // dropped, not retried twice
    void orch;
  });

  it('the recipient finished meanwhile: the sender is told', async () => {
    const { rt, svc, free, rev, advance } = team();
    for (let i = 0; i < 6; i++) svc.message(free, { to: 'judge', text: `n${i}` });
    svc.message(free, { to: 'judge', text: 'late' });
    expect(svc.finish(rev, { outcome: 'done' })).toMatch(/you are finished/);
    await until(() => rt.manager.getAgent(rev).finished != null);
    advance(GUARD_WINDOW_MS);
    svc.tick();
    await until(() => consoleLines(rt, free).length === 1);
    expect(consoleLines(rt, free)[0]).toBe('[console] your waiting message to judge was not delivered: it has finished.');
  });
});

describe('nudges wake a parked orchestrator', () => {
  it('a worker silent for 10 minutes in a turn: "still working, N tool calls, M min" to the parent, once per 10 minutes, with fresh figures', async () => {
    const { rt, svc, orch, advance } = team();
    svc.spawn(orch, { name: 'digger', task: 'busy' }); // one tool call, then the turn never ends
    svc.spawn(orch, { name: 'quick', task: 'hello' });
    const digger = byName(rt, 'digger').config.id;
    await until(() => byName(rt, 'quick').reported === true);
    await until(() => rt.manager.transcript(digger, 0, 100).items.some((i) => i.kind === 'tool_result'));
    expect(rt.manager.workersInTurn()).toEqual([{ id: digger, name: 'digger', parentId: orch, startedAt: expect.any(Number), toolCalls: 1 }]);

    advance(SILENT_WORKER_MS - 1);
    svc.tick();
    await pause();
    expect(consoleLines(rt, orch)).toEqual([]);
    advance(1);
    svc.tick();
    await until(() => consoleLines(rt, orch).length === 1);
    expect(consoleLines(rt, orch)[0]).toBe('[console] digger: still working, 1 tool call, 10 min. Carry on with other work, or send it a follow-up if it should have reported by now.');
    svc.tick();
    advance(NUDGE_EVERY_MS - 1);
    svc.tick();
    await pause();
    expect(consoleLines(rt, orch)).toHaveLength(1); // not again within 10 minutes
    advance(1);
    svc.tick();
    await until(() => consoleLines(rt, orch).length === 2);
    expect(consoleLines(rt, orch)[1]).toMatch(/^\[console\] digger: still working, 1 tool call, 20 min\./);
    expect(rt.manager.timeline(orch, 50).some((e) => e.kind === 'message_received' && /Console: digger: still working/.test(e.text))).toBe(true);
  });

  it('a worker that ended its turn without a report: the parent is told what to do, right after the empty result', async () => {
    const { rt, svc, orch } = team();
    svc.spawn(orch, { name: 'mute', task: 'hookstop' }); // a turn that ends with no text at all
    await until(() => consoleLines(rt, orch).length === 1);
    const texts = userTexts(rt, orch);
    expect(texts[0]).toMatch(/^\[result from mute\]\n\(no output\)\n/);
    expect(texts[1]).toBe('[console] mute ended its turn without a report. Send it a follow-up asking what it did and what is left, or check its chat.');
    // a worker that reports properly earns no nudge
    svc.spawn(orch, { name: 'talker', task: 'hello' });
    await until(() => byName(rt, 'talker').reported === true);
    await pause();
    expect(consoleLines(rt, orch)).toHaveLength(1);
  });

  it('a request unanswered for 10 minutes: "decide it yourself and continue", once per question, never to a finished agent', async () => {
    const { rt, svc, orch, rev, advance } = team();
    svc.request(orch, { title: 'Which database?', kind: 'question', options: ['Postgres', 'SQLite'] });
    const late = svc.request(rev, { title: 'Ship it?', kind: 'approval' }).split(' ')[1]!;
    advance(STALE_REQUEST_MS - 1);
    svc.tick();
    await pause();
    expect(consoleLines(rt, orch)).toEqual([]);
    advance(1);
    svc.tick();
    await until(() => consoleLines(rt, orch).length === 1 && consoleLines(rt, rev).length === 1);
    expect(consoleLines(rt, orch)[0]).toBe('[console] your question "Which database?" has had no answer for 10 min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.');
    expect(consoleLines(rt, rev)[0]).toMatch(/^\[console\] your request "Ship it\?" has had no answer for 10 min\./);
    expect(svc.list({ status: 'pending' })).toHaveLength(2); // the cards stay open for the user
    advance(NUDGE_EVERY_MS);
    svc.tick();
    await pause();
    expect(consoleLines(rt, orch)).toHaveLength(1); // once per question, however long it waits
    // the user answers late: the answer still arrives as a [console] line
    svc.resolve(late, 'accept', null);
    await until(() => consoleLines(rt, rev).length === 2);
    expect(consoleLines(rt, rev)[1]).toBe('[console] Your request "Ship it?" was ACCEPTED.');
  });

  it('a chat-made question counts as unanswered too', async () => {
    const { rt, svc, orch, advance } = team();
    expect(svc.onAgentIdle(orch, 'Which colour scheme do you prefer?\n\n- Warm\n- Cool')).not.toBeNull();
    advance(STALE_REQUEST_MS);
    svc.tick();
    await until(() => consoleLines(rt, orch).length === 1);
    expect(consoleLines(rt, orch)[0]).toMatch(/^\[console\] your question "Which colour scheme do you prefer\?" has had no answer for 10 min\./);
  });
});
