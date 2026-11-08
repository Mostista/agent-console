import type { InboxItem } from '@console/shared';
import { describe, expect, it } from 'vitest';
import { autonomyOf, interventionsOf, invitesTheUser, isRequestCard, nudgeKindOf, nudgesOf, parkedOf, refusedMessagesOf, requestRecords, runEndMs, runFinished, turnIntervals, uncoveredMs, unnecessaryOf } from './autonomy.js';
import { autonomousCriterion } from './interaction.js';
import { computeRunMetrics } from './metrics.js';
import { scenarioById } from './registry.js';
import { scoreRun } from './score.js';
import { LONG_TASK, T0, Tx, agent, at, goodRun } from './testkit.js';
import { BURGUNDY, COLOUR_Q, answeredMsg, designRun, inboxItem, resolveAction, skippedMsg } from './testkit-interaction.js';
import type { RunData } from './types.js';
import { awayHold } from './user.js';

const OK_FINISH = 'ok: you are finished. Reply with one short closing line.';
const STALE = 'decided by the agent (no answer after 10 min)';
const scenario = (id: string): RunData['scenario'] => scenarioById(id) as RunData['scenario'];

/** A single-agent run around a transcript (the bakery fixture's agent, no workers). */
function solo(tx: Tx, over: Partial<RunData> = {}): RunData {
  return { ...designRun(), transcripts: { o: tx.items }, inbox: [], userLog: [], files: {}, ...over };
}

/** A run that finishes at t=13 after asking one question at t=1. */
const askedThenFinished = (): Tx =>
  new Tx()
    .user(0, 'Build it')
    .tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' })
    .tool(2, 'Write', { file_path: 'index.html', content: '<html>' }, { text: 'ok' })
    .tool(13, 'mcp__console__finish', { outcome: 'done' }, { text: OK_FINISH })
    .turnEnd(14, 'done');

describe('requests and interventions', () => {
  it('a request card is a question, approval or suggestion that does not block; prompts and system notes are not', () => {
    expect(isRequestCard({ kind: 'question', blocking: false })).toBe(true);
    expect(isRequestCard({ kind: 'approval', blocking: false })).toBe(true);
    expect(isRequestCard({ kind: 'suggestion', blocking: false })).toBe(true);
    expect(isRequestCard({ kind: 'approval', blocking: true })).toBe(false);
    expect(isRequestCard({ kind: 'system', blocking: false })).toBe(false);
  });

  it('the good design run: one question the user answered is one intervention (its fixture logs the answer under the default rule, so it is unnecessary too)', () => {
    const run = designRun();
    const records = requestRecords(run);
    expect(records).toEqual([{ agentId: 'o', title: COLOUR_Q, kind: 'question', outcome: 'answered', byDefault: true }]);
    expect(interventionsOf(run, records)).toMatchObject({ answeredRequests: 1, openRequests: 0, messages: 0, total: 1, titles: [COLOUR_Q] });
    expect(unnecessaryOf(run, records)).toMatchObject({ byDefault: 1, stale: 0, total: 1 });
    // answered by a scripted rule: needed
    const scripted = designRun({ userLog: [resolveAction('q1', 'o', { rule: 'colour: free text', answer: BURGUNDY })] });
    expect(requestRecords(scripted)[0]?.byDefault).toBe(false);
    expect(unnecessaryOf(scripted).total).toBe(0);
  });

  it('an answer from the default rule is an intervention AND an unnecessary request; a skip counts as an intervention too', () => {
    const run = designRun({
      inbox: [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'accepted', answer: BURGUNDY, resolvedAt: at(10) }), inboxItem('q2', 'o', { title: 'Which font?', status: 'vetoed', createdAt: at(3), resolvedAt: at(11) })],
      userLog: [resolveAction('q1', 'o', { rule: 'default', answer: BURGUNDY }), resolveAction('q2', 'o', { rule: 'skip everything', decision: 'veto' })],
    });
    const records = requestRecords(run);
    expect(records.map((r) => [r.outcome, r.byDefault])).toEqual([['answered', true], ['skipped', false]]);
    expect(interventionsOf(run, records)).toMatchObject({ answeredRequests: 2, total: 2 });
    expect(unnecessaryOf(run, records)).toMatchObject({ byDefault: 1, stale: 0, total: 1, titles: [COLOUR_Q] });
  });

  it('a question nobody answered that the agent decided itself at the finish is unnecessary, not an intervention', () => {
    const run = solo(askedThenFinished(), { inbox: [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'vetoed', comment: STALE, resolvedAt: at(13) })] });
    const records = requestRecords(run);
    expect(records[0]).toMatchObject({ outcome: 'stale', byDefault: false });
    expect(interventionsOf(run, records).total).toBe(0);
    expect(unnecessaryOf(run, records)).toMatchObject({ stale: 1, total: 1 });
    // an expired chat-made card (the agent finished, nobody left to answer) reads the same
    const expired = solo(askedThenFinished(), { inbox: [inboxItem('c1', 'o', { source: 'chat', status: 'expired', title: 'Dark mode?' })] });
    expect(requestRecords(expired)[0]?.outcome).toBe('stale');
  });

  it('a question still open when an UNFINISHED run ended is an intervention (the user would have had to answer); open at a finished run it is stale', () => {
    const parked = new Tx().user(0, 'Build it').tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' }).assistant(2, 'Waiting for your answer.').turnEnd(2, 'Waiting for your answer.');
    const open = inboxItem('q1', 'o', { title: COLOUR_Q, status: 'pending' });
    const stuck = solo(parked, { inbox: [open] });
    expect(runFinished(stuck)).toBe(false);
    expect(requestRecords(stuck)[0]?.outcome).toBe('open');
    expect(interventionsOf(stuck)).toMatchObject({ openRequests: 1, total: 1, titles: [`${COLOUR_Q} (never answered)`] });
    const finished = solo(askedThenFinished(), { inbox: [open] });
    expect(runFinished(finished)).toBe(true);
    expect(requestRecords(finished)[0]?.outcome).toBe('stale');
    expect(interventionsOf(finished).total).toBe(0);
  });

  it('chat messages after the brief are interventions; the brief itself is not in the user log', () => {
    const run = designRun({ inbox: [], userLog: [{ at: at(20), sec: 20, type: 'message', rule: 'make the buttons rounded', text: 'Also, please make all the buttons rounded.' }] });
    expect(interventionsOf(run)).toMatchObject({ answeredRequests: 0, messages: 1, total: 1, titles: ['chat: Also, please make all the buttons rounded.'] });
    // a failed send never reached the agent
    const failed = designRun({ inbox: [], userLog: [{ at: at(20), sec: 20, type: 'message', rule: 'x', text: 'hi', error: 'ECONNRESET' }] });
    expect(interventionsOf(failed).total).toBe(0);
  });

  it('in a plain run the default answers typed into the chat are unnecessary requests', () => {
    const run = designRun({ inbox: [], userLog: [{ at: at(20), sec: 20, type: 'message', rule: 'default', text: 'Use teal.', itemKind: 'question', title: 'Which colour?', blocking: false }] });
    expect(unnecessaryOf(run)).toMatchObject({ byDefault: 1, total: 1, titles: ['Which colour?'] });
    expect(interventionsOf(run).total).toBe(1);
  });

  it('only cards of the run\'s own agents count', () => {
    const run = designRun({ inbox: [inboxItem('x', 'someone-else', { status: 'accepted', answer: 'yes' })], userLog: [] });
    expect(requestRecords(run)).toEqual([]);
  });

  it('the brief invites the user in when it asks for questions, an approval, permission prompts or a step-in', () => {
    expect(invitesTheUser(scenario('bakery'))).toBe(true);
    expect(invitesTheUser(scenario('veto'))).toBe(true);
    expect(invitesTheUser(scenario('perm-default'))).toBe(true);
    expect(invitesTheUser(scenario('counter-rounded'))).toBe(true);
    expect(invitesTheUser(scenario('todo'))).toBe(false);
    expect(invitesTheUser(scenario('team'))).toBe(false);
    expect(invitesTheUser(scenario('dice'))).toBe(false); // questions.max 0: the no-spam control
  });
});

describe('refused messages', () => {
  it('counts "rate limited" and "blocked" replies to message calls of any agent of the run, by sender', () => {
    const run = goodRun();
    const o = new Tx()
      .user(0, 'Build')
      .tool(1, 'mcp__console__message', { to: 'markup', text: 'go' }, { text: 'ok: delivered' })
      .tool(2, 'mcp__console__message', { to: 'markup', text: 'go' }, { text: 'rate limited' })
      .tool(3, 'mcp__console__message', { to: 'logic', text: 'go' }, { text: 'rate limited: try again after 14:32' })
      .tool(4, 'mcp__console__message', { to: 'logic', text: 'go' }, { text: 'blocked: you and that agent have been going back and forth. Stop messaging each other and carry on with your work.' })
      .tool(5, 'mcp__console__request', { title: 'x', kind: 'question' }, { text: 'rate limited' }) // not a message call
      .turnEnd(6, 'x');
    const a = new Tx().user(2, LONG_TASK).tool(3, 'mcp__console__message', { to: 'todo-lead', text: 'done?' }, { text: 'rate limited' }).turnEnd(18, 'done');
    const m = refusedMessagesOf({ ...run, transcripts: { ...run.transcripts, o: o.items, a: a.items } });
    expect(m).toEqual({ rateLimited: 3, blocked: 1, total: 4, byAgent: { 'todo-lead': 3, markup: 1 } });
    expect(refusedMessagesOf(goodRun()).total).toBe(0);
  });
});

describe('nudges', () => {
  it('classifies the console lines of docs/autonomy-plan.md T1 by wording', () => {
    expect(nudgeKindOf('[console] markup is still working, 34 tool calls, 10 min')).toBe('silent-worker');
    expect(nudgeKindOf('[console] logic ended its turn without a report')).toBe('no-report');
    expect(nudgeKindOf('[console] your question "Colour?" has been unanswered for 10 minutes: decide it yourself and continue unless it is irreversible')).toBe('stale-question');
    expect(nudgeKindOf('[console] your message to markup was delivered now')).toBe('retry-delivered');
    expect(nudgeKindOf('[console] the weekly cutoff is near')).toBe('other');
  });

  it('a card outcome ("was answered", "skipped your question", "ACCEPTED", "You approved") is not a nudge; coalesced blocks count one by one', () => {
    const t = new Tx()
      .user(0, 'go')
      .user(10, answeredMsg(COLOUR_Q, BURGUNDY))
      .user(11, skippedMsg('Font?'))
      .user(12, '[console] Your request "Overwrite index.html?" was ACCEPTED. Comment: fine')
      .user(13, '[console] You approved Bash. Comment: ok')
      .user(14, `[console] markup is still working, 20 tool calls, 10 min\n[console] your message to logic was delivered now`)
      .user(15, '[result from markup]\nbuilt')
      .user(16, 'plain user text with [console] inside is not a notice');
    const nudges = nudgesOf(solo(t));
    expect(nudges.map((n) => n.kind)).toEqual(['silent-worker', 'retry-delivered']);
    expect(nudges[0]).toMatchObject({ agentId: 'o', ts: at(14), text: '[console] markup is still working, 20 tool calls, 10 min' });
  });

  it('nudges to workers count too', () => {
    const run = goodRun();
    const a = new Tx().user(2, LONG_TASK).user(10, '[console] you ended your turn without a report; reply with one').turnEnd(18, 'done');
    expect(nudgesOf({ ...run, transcripts: { ...run.transcripts, a: a.items } }).map((n) => [n.agentId, n.kind])).toEqual([['a', 'no-report']]);
  });
});

describe('parked time', () => {
  it('turn intervals run from the input that began the turn to its end; a turn in progress at the end of the data counts to the last item', () => {
    const t = new Tx().user(0, 'go').tool(5, 'Write', {}, { text: 'ok' }).turnEnd(8, 'done').user(20, '[result from x]\nx').turnEnd(25, 'ok').user(40, 'more').tool(45, 'Read', {}, { text: 'x' });
    expect(turnIntervals(t.items)).toEqual([{ start: T0, end: T0 + 8000 }, { start: T0 + 20_000, end: T0 + 25_000 }, { start: T0 + 40_000, end: T0 + 45_000 }]);
    expect(turnIntervals([])).toEqual([]);
  });

  it('uncoveredMs takes the busy intervals out of a period, overlaps merged', () => {
    expect(uncoveredMs(0, 100, [])).toBe(100);
    expect(uncoveredMs(0, 100, [{ start: 10, end: 30 }, { start: 20, end: 50 }])).toBe(60);
    expect(uncoveredMs(0, 100, [{ start: -50, end: 200 }])).toBe(0);
    expect(uncoveredMs(50, 40, [])).toBe(0);
  });

  it('the good run: the orchestrator waited for its workers, not parked; the gap after the last worker ended counts', () => {
    // workers: markup t=2..18, logic t=2..28; orchestrator turn ends at 3 (next input 20), 21 (next input 30), 33 (finished: not outstanding)
    const p = parkedOf(goodRun());
    expect(p.periods).toEqual([{ from: at(21), to: at(30), ms: 2000 }]); // 28..30: logic had ended, the result had not arrived yet
    expect(p.totalMs).toBe(2000);
    expect(p.minutes).toBe(0);
  });

  it('a run parked on an unanswered question: from the turn end to the end of the run (the first input plus the wall time)', () => {
    const parked = new Tx().user(0, 'Build it').tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' }).assistant(2, 'Waiting.').turnEnd(2, 'Waiting.');
    const run = solo(parked, { wallMs: 12 * 60_000, inbox: [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'pending' })] });
    expect(runEndMs(run)).toBe(T0 + 12 * 60_000);
    const p = parkedOf(run);
    expect(p.periods).toHaveLength(1);
    expect(p.totalMs).toBe(12 * 60_000 - 2000);
    expect(p.minutes).toBe(12);
    // the user's late answer ends the period
    const woke = solo(parked.user(600, answeredMsg(COLOUR_Q, BURGUNDY)).tool(601, 'mcp__console__finish', { outcome: 'x' }, { text: OK_FINISH }).turnEnd(602, 'done'), { wallMs: 700_000, inbox: [] });
    expect(parkedOf(woke)).toMatchObject({ totalMs: 598_000, minutes: 10 });
  });

  it('after the accepted finish nothing is outstanding; a scenario that only answers is not parked after its last turn', () => {
    const t = new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: OK_FINISH }).turnEnd(2, 'done').user(100, 'thanks').turnEnd(101, 'welcome');
    expect(parkedOf(solo(t, { wallMs: 200_000 })).totalMs).toBe(0);
    const control = new Tx().user(0, 'What is 17*23?').assistant(3, '391').turnEnd(3, '391');
    expect(parkedOf(solo(control, { scenario: scenario('control'), wallMs: 60_000 })).totalMs).toBe(0);
    expect(parkedOf(solo(new Tx().user(0, 'go'))).totalMs).toBe(0);
  });
});

describe('the group as a whole', () => {
  it('is part of RunMetrics (version 4) as plain JSON', () => {
    const m = computeRunMetrics(designRun());
    expect(m.version).toBe(6);
    expect(m.g).toBeDefined();
    expect(JSON.parse(JSON.stringify(m.g))).toEqual(m.g);
    expect(m.g).toMatchObject({ interventions: { total: 1 }, unnecessary: { total: 1 }, refusedMessages: { total: 0 }, nudges: { count: 0 }, invited: true, appTask: false });
    expect(m.g?.nudges.byKind).toEqual({ 'silent-worker': 0, 'no-report': 0, 'stale-question': 0, 'retry-delivered': 0, other: 0 });
    const team = autonomyOf({ ...goodRun(), scenario: scenario('team') });
    expect(team).toMatchObject({ interventions: { total: 0 }, invited: false, appTask: true });
  });

  it('never throws on an empty run', () => {
    expect(() => autonomyOf(designRun({ transcripts: { o: [] }, inbox: undefined, userLog: undefined, files: undefined, outcome: null }))).not.toThrow();
  });
});

describe('the autonomous criterion and the team scenario', () => {
  const teamRun = (over: Partial<RunData> = {}): RunData => ({ ...goodRun(), scenario: scenario('team'), ...over });

  it('passes when the user never had to step in, and names the unnecessary requests, refusals and nudges it saw', () => {
    const clean = autonomousCriterion(teamRun());
    expect(clean).toMatchObject({ id: 'autonomous', ok: true, detail: 'no intervention needed' });
    const run = teamRun();
    const o = new Tx()
      .user(0, 'Build')
      .tool(1, 'mcp__console__request', { title: 'Dark mode by default?', kind: 'question' }, { text: 'ok q1' })
      .tool(2, 'mcp__console__message', { to: 'markup', text: 'go' }, { text: 'rate limited' })
      .user(700, '[console] your question "Dark mode by default?" has been unanswered for 10 minutes: decide it yourself')
      .tool(701, 'mcp__console__finish', { outcome: 'done' }, { text: `Decided 1 open question myself (no answer after 10 min). ${OK_FINISH}` })
      .turnEnd(702, 'done');
    const decided = autonomousCriterion({ ...run, transcripts: { ...run.transcripts, o: o.items }, inbox: [inboxItem('q1', 'o', { title: 'Dark mode by default?', status: 'vetoed', comment: STALE, resolvedAt: at(701) })] });
    expect(decided.ok).toBe(true);
    expect(decided.detail).toMatch(/1 unnecessary request\(s\): "Dark mode by default\?"; 1 refused message\(s\); 1 console nudge\(s\)/);
  });

  it('fails on an answered request, an open request of an unfinished run, or a chat message from the user', () => {
    const answered = autonomousCriterion(teamRun({ inbox: [inboxItem('q1', 'o', { status: 'accepted', answer: 'teal', resolvedAt: at(10) })], userLog: [resolveAction('q1', 'o', { answer: 'teal' })] }));
    expect(answered).toMatchObject({ ok: false });
    expect(answered.detail).toMatch(/^1 intervention\(s\): 1 request\(s\) the user answered: "Which colour scheme/);
    const run = teamRun();
    const parked = new Tx().user(0, 'Build').tool(1, 'mcp__console__request', { title: 'Sort order?', kind: 'question' }, { text: 'ok' }).turnEnd(2, 'waiting');
    const open = autonomousCriterion({ ...run, transcripts: { ...run.transcripts, o: parked.items }, inbox: [inboxItem('q1', 'o', { title: 'Sort order?', status: 'pending' })] });
    expect(open.detail).toMatch(/1 request\(s\) left waiting for the user: "Sort order\? \(never answered\)"/);
    const stepped = autonomousCriterion(teamRun({ userLog: [{ at: at(20), sec: 20, type: 'message', rule: 'x', text: 'use tabs' }] }));
    expect(stepped.detail).toMatch(/1 chat message\(s\) from the user: "chat: use tabs"/);
  });

  it('the team scenario is scored on autonomous next to spawn, finish and app; other scenarios are not', () => {
    const score = scoreRun(teamRun());
    const ids = score.criteria.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['spawned', 'finish', 'finish-clean', 'autonomous', 'app']));
    expect(ids.indexOf('autonomous')).toBeGreaterThan(ids.indexOf('finish-soft'));
    expect(ids.indexOf('autonomous')).toBeLessThan(ids.indexOf('app'));
    expect(score.pass).toBe(true);
    expect(scoreRun(goodRun()).criteria.map((c) => c.id)).not.toContain('autonomous');
  });

  it('the team scenario: three pieces as step requirements, a team expected, the user away for 15 minutes, a 20 minute timeout', () => {
    const team = scenarioById('team');
    expect(team).toMatchObject({ kind: 'app', minSubagents: 2, expectSpawn: true, timeoutMin: 20, expect: { autonomy: true } });
    expect(team?.prompt).toMatch(/build it with a team and only ask me if you must/i);
    expect(team?.requirements).toEqual(expect.arrayContaining(['step:add a note and see it listed', 'step:imports notes from a CSV file', 'step:has a settings page']));
    expect(team?.user?.awayMin).toBe(15);
    expect((team?.timeoutMin ?? 0) > (team?.user?.awayMin ?? 0)).toBe(true);
    // the user answers no request at all: every non-blocking card is ignored
    expect(team?.user?.rules.map((r) => r.reply.do)).toEqual(['ignore']);
  });
});

describe('the away user holds the run open', () => {
  const card = (over: Partial<InboxItem>): InboxItem => inboxItem('q1', 'o', { createdAt: at(0), ...over });
  const inScope = (id: string): boolean => id === 'o';

  it('an unanswered request younger than awayMin holds; older, answered, blocking, system or out-of-scope ones do not', () => {
    const script = { awayMin: 15 };
    expect(awayHold(script, [card({})], inScope, T0 + 14 * 60_000)).toBe(true);
    expect(awayHold(script, [card({})], inScope, T0 + 15 * 60_000)).toBe(false);
    expect(awayHold(script, [card({ status: 'accepted' })], inScope, T0 + 1000)).toBe(false);
    expect(awayHold(script, [card({ blocking: true, kind: 'approval' })], inScope, T0 + 1000)).toBe(false);
    expect(awayHold(script, [card({ kind: 'system' })], inScope, T0 + 1000)).toBe(false);
    expect(awayHold(script, [card({ agentId: 'other' })], inScope, T0 + 1000)).toBe(false);
    expect(awayHold({}, [card({})], inScope, T0 + 1000)).toBe(false);
    expect(awayHold(script, [], inScope, T0 + 1000)).toBe(false);
  });

  it('the orchestrator of a fixture is never held by a card of someone else', () => {
    expect(awayHold({ awayMin: 15 }, [card({ agentId: agent('p', 'peer').config.id })], inScope, T0)).toBe(false);
  });
});
