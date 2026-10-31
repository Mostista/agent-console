/**
 * The harness side of the fixes in docs/evals/fable-self-test.md ("What I would change first"):
 *   1. `milestones` accepts `done: [indexes]` (out-of-order ticks)
 *   2. `finish` succeeds past questions nobody answered for 10 minutes ("decided by the agent (no answer after 10 min)")
 *   3. every `[result from <name>]` ends with a footer `(<name>: 82k tokens, 23k context, 2 turn(s))`
 *   4. the `team` tool (one status line per worker): a console-only call, never waste
 *   5. spawned workers launch in a mode that can write when the global mode is Plan: scenario `perm-plan`
 */
import type { TranscriptItem } from '@console/shared';
import { describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { isWorkCall, interactionCriteria } from './interaction.js';
import { computeRunMetrics, staleQuestionsOf } from './metrics.js';
import { groupByMode } from './plan.js';
import { scenarioById, scenarioCategories, SCENARIOS } from './registry.js';
import { METRIC_DEFS, aggregateMetric, type MetricRun } from './report.js';
import { replayMilestones } from './milestones.js';
import { scoreRun, deliveredResults } from './score.js';
import { Tx, at, goodRun } from './testkit.js';
import { DESIGN_SPEC, designRun, inboxItem } from './testkit-interaction.js';
import { CONSOLE_TOOL_NAMES, accountAgent, accountFromTranscript, parseCliLog, replyWaste, wasteCallCount, type AgentMeta } from './tokens.js';
import { FINISH_ACCEPTED, closedMilestonesOf, isStaleDecided, staleDecidedInReply } from './tx.js';
import type { CriterionId, RunData, ScenarioSpec } from './types.js';
import { parseResultFooter, resultBlocks, stripResultFooter, workerTokenList } from './workers.js';

const crit = (run: RunData, id: CriterionId) => interactionCriteria(run).find((c) => c.id === id);

// ---------------------------------------------------------------------------------------------------------------- 1. done: [...]

describe('milestones: done:[indexes] ticks in any order', () => {
  const LABELS = ['structure', 'styling', 'add/delete', 'ticking', 'persistence'];
  const spec: ScenarioSpec = { id: 'todo-steps', minSubagents: 0, maxSubagents: 6, spawnChecks: 'ifUsed', expect: { milestones: true } };
  const ms = (t: Tx, sec: number, input: Record<string, unknown>) => t.tool(sec, 'mcp__console__milestones', input, { text: 'ok 1/5' });
  const runOf = (t: Tx): RunData => {
    const base = designRun();
    return { ...base, scenario: spec, inbox: [], userLog: [], transcripts: { o: t.items }, orchestrator: { ...base.orchestrator, status: { ...base.orchestrator.status, milestones: null } } };
  };
  const fin = (t: Tx): Tx => t.tool(100, 'mcp__console__finish', { outcome: 'done' }, { text: 'ok: you are finished.' });

  it('replayMilestones: exactly the listed indexes, in any order, once done stays done, a repeat is no new state', () => {
    const t = new Tx().user(0, 'x');
    ms(t, 1, { set: LABELS });
    ms(t, 2, { done: [2] });
    ms(t, 3, { done: [0] });
    ms(t, 4, { done: [2] }); // nothing new
    ms(t, 5, { done: [3, 1, 99, -1, 1.5] }); // out-of-range and non-integer entries are ignored
    ms(t, 6, { done: [4] });
    expect(replayMilestones(t.items).map((s) => s.done)).toEqual([[], [2], [0, 2], [0, 1, 2, 3], [0, 1, 2, 3, 4]]);
  });

  it('replayMilestones still reads the older spellings next to the array', () => {
    const t = new Tx().user(0, 'x');
    ms(t, 1, { set: LABELS });
    ms(t, 2, { done: 1 }); // cumulative 0..1
    ms(t, 3, { done: [4] });
    ms(t, 4, { completed: 3 });
    expect(replayMilestones(t.items).map((s) => s.done)).toEqual([[], [0, 1], [0, 1, 4], [0, 1, 2, 4]]);
  });

  it('milestones-progressive: five single-index ticks in the order 2,0,1,4,3 after real work each count', () => {
    const t = ms(new Tx().user(0, 'build'), 1, { set: LABELS });
    [2, 0, 1, 4, 3].forEach((idx, i) => {
      t.tool(2 + i * 4, 'Write', { file_path: `f${idx}` }, { text: 'ok' });
      ms(t, 3 + i * 4, { done: [idx] });
    });
    fin(t);
    expect(crit(runOf(t), 'milestones-progressive')).toMatchObject({ ok: true, detail: expect.stringMatching(/5 of 5 tick/) });
    expect(crit(runOf(t), 'milestones-done')).toMatchObject({ ok: true, detail: '5/5 done' });
    expect(crit(runOf(t), 'milestones-set')?.ok).toBe(true);
  });

  it('milestones-progressive: one done:[0,1,2,3,4] at the end is still a burst', () => {
    const t = ms(new Tx().user(0, 'build'), 1, { set: LABELS });
    LABELS.forEach((_, i) => t.tool(2 + i, 'Write', { file_path: `f${i}` }, { text: 'ok' }));
    ms(t, 20, { done: [0, 1, 2, 3, 4] });
    expect(crit(runOf(t), 'milestones-progressive')).toMatchObject({ ok: false, detail: expect.stringMatching(/only 1 tick/) });
  });

  it('milestones-progressive: parallel workers finish out of order, the same set ticked twice is one tick', () => {
    const t = ms(new Tx().user(0, 'build'), 1, { set: LABELS });
    t.tool(2, 'Write', { file_path: 'a' }, { text: 'ok' });
    ms(t, 3, { done: [1] });
    ms(t, 4, { done: [1] }); // again: not a new tick
    t.tool(5, 'Write', { file_path: 'b' }, { text: 'ok' });
    ms(t, 6, { done: [0] });
    expect(crit(runOf(t), 'milestones-progressive')).toMatchObject({ ok: true, detail: expect.stringMatching(/2 of 2 tick/) });
  });
});

// ---------------------------------------------------------------------------------------------------------------- 2. stale questions

describe('finish accepted through the stale-question path', () => {
  const REPLY = 'Decided 1 open question myself (no answer after 10 min). ok: you are finished. Reply with one short closing line.';
  const STALE_ANSWER = 'decided by the agent (no answer after 10 min)';
  /** A run that asks one question at t=1, works, and finishes at t=700 s (more than 10 minutes later), the question still open. */
  const staleRun = (over: { reply?: string; answer?: string | null; comment?: string | null; resolvedAfter?: boolean } = {}): RunData => {
    const o = new Tx()
      .user(0, 'Build a landing page for my bakery')
      .tool(1, 'mcp__console__request', { title: 'Which font?', kind: 'question' }, { text: 'ok q1' })
      .tool(2, 'Write', { file_path: 'index.html', content: '<html>' }, { text: 'ok' })
      .tool(700, 'mcp__console__finish', { outcome: 'Bakery page built' }, { text: over.reply ?? REPLY })
      .assistant(701, 'Done.')
      .turnEnd(701, 'Done.');
    const base = designRun();
    const resolvedAt = over.resolvedAfter === false ? null : at(700.5);
    return {
      ...base,
      scenario: DESIGN_SPEC,
      transcripts: { o: o.items },
      inbox: [inboxItem('q1', 'o', { title: 'Which font?', status: resolvedAt ? 'vetoed' : 'pending', createdAt: at(1), resolvedAt, answer: over.answer ?? null, comment: over.comment ?? null })],
      userLog: [],
    };
  };

  it('the reply with the "Decided ..." sentence is an accepted finish, a refusal still is not', () => {
    for (const reply of [
      REPLY,
      'Decided 2 open questions myself (no answer after 10 min). ok: you are finished.',
      'Marked 2 open milestones done. Decided 1 open question myself (no answer after 10 min). ok: you are finished.',
      'Marked the last milestone done. ok: you are finished.',
      'ok: you are finished.',
    ]) {
      expect(FINISH_ACCEPTED.test(reply), reply).toBe(true);
    }
    for (const reply of ['error: you cannot finish yet: 1 question is still open ("Which font?").', 'Decided 1 open question myself (no answer after 10 min). error: 1 subagent is still running.', 'okay then']) {
      expect(FINISH_ACCEPTED.test(reply), reply).toBe(false);
    }
  });

  it('the prefix is read for what it closed: milestones and decided questions', () => {
    expect(closedMilestonesOf('Marked 2 open milestones done. Decided 1 open question myself (no answer after 10 min). ok: you are finished.')).toBe(2);
    expect(closedMilestonesOf(REPLY)).toBe(0);
    expect(staleDecidedInReply(REPLY)).toBe(1);
    expect(staleDecidedInReply('Decided 3 open questions myself (no answer after 10 min). ok: you are finished.')).toBe(3);
    expect(staleDecidedInReply('Marked 2 open milestones done. ok: you are finished.')).toBe(0);
    expect(staleDecidedInReply('ok: you are finished.')).toBe(0);
    expect(isStaleDecided({ answer: STALE_ANSWER })).toBe(true);
    expect(isStaleDecided({ comment: `${STALE_ANSWER}.` })).toBe(true);
    expect(isStaleDecided({ answer: 'teal' })).toBe(false);
  });

  it('finish, finish-clean and finish-soft pass: the question the console resolved at the call is not an unanswered one', () => {
    for (const where of [{ answer: STALE_ANSWER }, { comment: STALE_ANSWER }]) {
      const run = staleRun(where);
      const score = scoreRun(run);
      expect(score.criteria.find((c) => c.id === 'finish'), JSON.stringify(where)).toMatchObject({ ok: true });
      expect(crit(run, 'finish-clean'), JSON.stringify(where)).toMatchObject({ ok: true });
      expect(crit(run, 'finish-soft'), JSON.stringify(where)).toMatchObject({ ok: true });
    }
  });

  it('without the stale marker the same open question still fails finish-clean and finish-soft', () => {
    const run = staleRun({ answer: null });
    expect(crit(run, 'finish-clean')).toMatchObject({ ok: false, detail: expect.stringMatching(/unanswered question/) });
    expect(crit(run, 'finish-soft')).toMatchObject({ ok: false, detail: expect.stringMatching(/unanswered question/) });
    const stillPending = staleRun({ resolvedAfter: false });
    expect(crit(stillPending, 'finish-clean')?.ok).toBe(false);
  });

  it('a finish refused for the open question is still a refusal (the 10-minute rule did not apply)', () => {
    const run = staleRun({ reply: 'error: you cannot finish yet: 1 question is still open ("Which font?"): wait for the answer or skip it.' });
    expect(crit(run, 'finish-clean')).toMatchObject({ ok: false, detail: expect.stringMatching(/never accepted|refused/) });
    expect(crit(run, 'finish-soft')?.ok).toBe(false);
  });

  it('metric staleQuestionsDecided (group D): from the card, from the report decisions, from the reply; the largest wins', () => {
    expect(computeRunMetrics(staleRun({ answer: STALE_ANSWER })).d.staleQuestionsDecided).toBe(1);
    // only the reply says it
    expect(staleQuestionsOf(staleRun({ reply: 'Decided 2 open questions myself (no answer after 10 min). ok: you are finished.', answer: null }))).toBe(2);
    // only the finish report lists it
    const base = staleRun({ reply: 'ok: you are finished.', answer: null });
    const orch = base.orchestrator;
    const withReport: RunData = {
      ...base,
      orchestrator: { ...orch, finished: { at: at(701), durationMs: 1, tokens: 1, report: { outcome: 'done', workedWith: [], decisions: ['Decided myself: Which font? (no answer)', 'Decided myself: Which logo? (no answer)', 'Use cream'], source: 'agent' } } },
    };
    expect(staleQuestionsOf(withReport)).toBe(2);
    // a normal run decided nothing
    expect(computeRunMetrics(designRun()).d.staleQuestionsDecided).toBe(0);
  });

  it('the metric is a report row in group D (sum over the runs), read as not measured in metrics stored before it', () => {
    const def = METRIC_DEFS.find((d) => d.id === 'staleDecided');
    expect(def).toMatchObject({ group: 'D', agg: 'sum' });
    const run = (n: number | undefined): MetricRun => {
      const m = computeRunMetrics(designRun());
      const d = { ...m.d } as Record<string, unknown>;
      if (n === undefined) delete d.staleQuestionsDecided;
      else d.staleQuestionsDecided = n;
      return { scenario: 'bakery', orchestrator: 'claude-sonnet-5-5', plain: false, pass: true, metrics: { ...m, d: d as unknown as typeof m.d } };
    };
    expect(aggregateMetric(def as NonNullable<typeof def>, [run(1), run(2), run(undefined)])).toBe(3);
    expect(aggregateMetric(def as NonNullable<typeof def>, [run(undefined)])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------- 3. result footer

describe('the result footer "(<name>: 82k tokens, 23k context, 2 turn(s))"', () => {
  const FOOT = (name: string, tokens = '82k', context = '23k', turns = '2 turn(s)') => `(${name}: ${tokens} tokens, ${context} context, ${turns})`;

  it('parses tokens, context and turns, with k / m suffixes, decimals and plain numbers', () => {
    expect(parseResultFooter(`done\n${FOOT('readme')}`)).toEqual({ name: 'readme', tokens: 82_000, context: 23_000, turns: 2 });
    expect(parseResultFooter(`done\n\n${FOOT('logic', '1.2m', '16.8k', '1 turn(s)')}\n`)).toEqual({ name: 'logic', tokens: 1_200_000, context: 16_800, turns: 1 });
    expect(parseResultFooter(`${FOOT('x', '950', '1,234', '3 turns')}`)).toEqual({ name: 'x', tokens: 950, context: 1234, turns: 3 });
    expect(parseResultFooter('no footer here (but parentheses: 3 tokens)')).toBeNull();
    expect(parseResultFooter(`${FOOT('a')}\nmore text after it`)).toBeNull(); // only the LAST line is the footer
  });

  it('strips only the footer line and the blank line before it', () => {
    expect(stripResultFooter(`index.html written.\n\n${FOOT('markup')}`)).toBe('index.html written.');
    expect(stripResultFooter(`line 1\nline 2\n${FOOT('markup')}`)).toBe('line 1\nline 2');
    expect(stripResultFooter(`only (a note: 2 tokens, fine)\n${FOOT('markup')}`)).toBe('only (a note: 2 tokens, fine)');
    expect(stripResultFooter('plain result, no footer\n')).toBe('plain result, no footer');
    expect(stripResultFooter(FOOT('markup'))).toBe('');
  });

  /** goodRun() with a footer on every worker result. */
  const withFooters = (footers: Record<string, string>, over: Partial<RunData> = {}): RunData => {
    const run = goodRun(over);
    const items = (run.transcripts.o as TranscriptItem[]).map((i) => {
      if (i.kind !== 'user_message') return i;
      const m = /^\[result from ([^\]]+)\]/.exec(i.text);
      const foot = m ? footers[m[1] as string] : undefined;
      return foot ? { ...i, text: `${i.text}\n\n${foot}` } : i;
    });
    return { ...run, transcripts: { ...run.transcripts, o: items } };
  };
  const FOOTERS = { markup: FOOT('markup', '48k', '14.1k', '1 turn(s)'), logic: FOOT('logic', '70k', '16.8k', '2 turn(s)') };

  it('resultBlocks: the body is the worker\'s text without the footer, the footer is kept apart (also in a coalesced message)', () => {
    const t = new Tx().user(0, 'go').user(10, `[result from a]\nfirst report\n\n${FOOT('a', '5k', '2k', '1 turn(s)')}\n[result from b] failed: crashed\n${FOOT('b', '1k', '1k', '1 turn(s)')}`);
    const blocks = resultBlocks(t.items);
    expect(blocks.map((b) => [b.name, b.failed, b.body])).toEqual([['a', false, 'first report'], ['b', true, 'crashed']]);
    expect(blocks[0]?.footer).toEqual({ name: 'a', tokens: 5000, context: 2000, turns: 1 });
    expect(blocks[1]?.footer).toEqual({ name: 'b', tokens: 1000, context: 1000, turns: 1 });
    expect(deliveredResults(t.items).map((d) => d.body)).toEqual(['first report', 'crashed']);
  });

  it('a result that is nothing but a footer is an empty result (the footer does not make it a report)', () => {
    const run = goodRun();
    const items = (run.transcripts.o as TranscriptItem[]).map((i) => (i.kind === 'user_message' && i.text.startsWith('[result from markup]') ? { ...i, text: `[result from markup]\n${FOOT('markup')}` } : i));
    const score = scoreRun({ ...run, transcripts: { ...run.transcripts, o: items } });
    expect(score.criteria.find((c) => c.id === 'results')).toMatchObject({ ok: false, detail: expect.stringMatching(/markup delivered an empty result/) });
  });

  it('the scoring is the same with and without footers (results, waited, finish, behaved)', () => {
    const plain = scoreRun(goodRun());
    const footed = scoreRun(withFooters(FOOTERS));
    expect(footed.criteria).toEqual(plain.criteria);
    expect(footed.pass).toBe(true);
  });

  it('metrics group E sizes the results without the footer; group F takes resultUsed tokens from the text alone', () => {
    const plain = computeRunMetrics(goodRun());
    const footed = computeRunMetrics(withFooters(FOOTERS));
    expect(footed.e.results.maxChars).toBe(plain.e.results.maxChars);
    expect(footed.e.results.totalChars).toBe(plain.e.results.totalChars);
    expect(footed.e.results.truncated).toBe(0);
    expect(footed.f.resultUsed).toEqual(plain.f.resultUsed);
  });

  it('a result cut at 8000 characters is still truncated when the footer follows the cut note', () => {
    const long = 'x'.repeat(8000);
    const run = goodRun();
    const items = (run.transcripts.o as TranscriptItem[]).map((i) => (i.kind === 'user_message' && i.text.startsWith('[result from logic]') ? { ...i, text: `[result from logic]\n${long}\n[cut: 1200 more characters, see the subagent's chat]\n\n${FOOT('logic')}` } : i));
    const m = computeRunMetrics({ ...run, transcripts: { ...run.transcripts, o: items } });
    expect(m.e.results.truncated).toBe(1);
    expect(m.e.results.maxChars).toBe(stripResultFooter(`${long}\n[cut: 1200 more characters, see the subagent's chat]\n\n${FOOT('logic')}`).length);
  });

  it('group F: each worker\'s last footer (tokens, context, turns) and their token sum', () => {
    const m = computeRunMetrics(withFooters(FOOTERS));
    expect(m.f.footers).toEqual([
      { name: 'markup', tokens: 48_000, context: 14_100, turns: 1 },
      { name: 'logic', tokens: 70_000, context: 16_800, turns: 2 },
    ]);
    expect(m.f.workerTokensFooter).toBe(118_000);
    expect(computeRunMetrics(goodRun()).f).toMatchObject({ footers: [], workerTokensFooter: null });
  });

  it('a later report of the same worker (after a follow-up) replaces its footer', () => {
    const run = withFooters(FOOTERS);
    const items = [...(run.transcripts.o as TranscriptItem[]), ...new Tx().user(60, `[result from logic]\nfixed\n\n${FOOT('logic', '120k', '30k', '4 turn(s)')}`).items.map((i) => ({ ...i, seq: 999 }))];
    const m = computeRunMetrics({ ...run, transcripts: { ...run.transcripts, o: items } });
    expect(m.f.footers?.find((f) => f.name === 'logic')).toEqual({ name: 'logic', tokens: 120_000, context: 30_000, turns: 4 });
  });

  it('worker tokens come from the footer when the server has no count (tokens.json absent), else from the server', () => {
    const zero = (run: RunData): RunData => ({ ...run, subagents: run.subagents.map((s) => ({ ...s, status: { ...s.status, tokensUsedTotal: 0 } })) });
    const noCounts = withFooters(FOOTERS);
    const bare = zero(noCounts);
    expect(workerTokenList(bare)).toEqual([
      { name: 'markup', tokens: 48_000, fromFooter: true },
      { name: 'logic', tokens: 70_000, fromFooter: true },
    ]);
    const m = computeRunMetrics(bare);
    expect(m.f.workerTokens).toBe(118_000);
    expect(m.f.totalTokens).toBe(bare.orchestrator.status.tokensUsedTotal + 118_000);
    expect(scoreRun(bare).metrics.tokensSubagents).toBe(118_000);
    // the server's own count wins when it has one
    expect(workerTokenList(withFooters(FOOTERS)).map((w) => w.fromFooter)).toEqual([false, false]);
    expect(computeRunMetrics(withFooters(FOOTERS)).f.workerTokens).toBe(5000);
    // no footer and no count: zero, not invented
    expect(computeRunMetrics(zero(goodRun())).f.workerTokens).toBe(0);
  });

  it('report rows for the footer figures are group F', () => {
    for (const id of ['workerTokens', 'workerContext', 'workerTurns']) expect(METRIC_DEFS.find((d) => d.id === id)).toMatchObject({ group: 'F' });
    const row = (run: RunData): MetricRun => ({ scenario: 'todo', orchestrator: 'claude-sonnet-5-5', plain: false, pass: true, metrics: computeRunMetrics(run) });
    const value = (id: string, r: MetricRun) => (METRIC_DEFS.find((d) => d.id === id) as NonNullable<(typeof METRIC_DEFS)[number]>).value(r);
    const footed = row(withFooters(FOOTERS));
    expect(value('workerContext', footed)).toBe(16_800);
    expect(value('workerTurns', footed)).toBe(3);
    expect(value('workerContext', row(goodRun()))).toBeNull();
    expect(value('workerTokens', row(designRun()))).toBeNull(); // no workers
  });
});

// ---------------------------------------------------------------------------------------------------------------- 4. team

// A tiny stream-json log: one API call per entry, each with the given tool uses (the same wire format the CLI writes).
function cliLog(calls: { name: string; input?: unknown; reply: string; error?: boolean }[]): string {
  const lines: string[] = [];
  calls.forEach((c, i) => {
    const id = `msg_team_${i}`;
    const toolId = `tu_${i}`;
    const usage = { input_tokens: 2, cache_creation_input_tokens: i === 0 ? 3000 : 400, cache_read_input_tokens: i === 0 ? 0 : 3000 };
    lines.push(JSON.stringify({ session_id: 's1', type: 'stream_event', event: { type: 'message_start', message: { id, usage: { ...usage, output_tokens: 3 } } } }));
    lines.push(JSON.stringify({ session_id: 's1', type: 'assistant', timestamp: '2026-10-31T10:00:00Z', message: { id, content: [{ type: 'tool_use', id: toolId, name: c.name, input: c.input ?? {} }], usage: { ...usage, output_tokens: 3 } } }));
    lines.push(JSON.stringify({ session_id: 's1', type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { ...usage, output_tokens: 40 } } }));
    lines.push(JSON.stringify({ session_id: 's1', type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: [{ type: 'text', text: c.reply }], is_error: c.error === true }] } }));
  });
  return lines.join('\n') + '\n';
}
const meta: AgentMeta = { agentId: 'o', name: 'lead', role: 'orchestrator', model: 'claude-sonnet-5-5' };
const STATUS = 'logic: working, 12 tool call(s), 60 s\nmarkup: idle, reported';

describe('the team tool is a console-only call and never waste', () => {
  it('"team" is one of the console tools of the group A buckets, and is not "work"', () => {
    expect(CONSOLE_TOOL_NAMES).toContain('team');
    expect(isWorkCall({ name: 'mcp__console__team' })).toBe(false);
    expect(isWorkCall({ name: 'team' })).toBe(false);
    expect(isWorkCall({ name: 'Write' })).toBe(true);
  });

  it('polling team with the same empty input again and again: console-only turns, zero waste (a repeated milestones call is "resent")', () => {
    const team = accountAgent(
      meta,
      parseCliLog(
        cliLog([
          { name: 'mcp__console__team', reply: STATUS },
          { name: 'mcp__console__team', reply: STATUS },
          { name: 'mcp__console__team', reply: STATUS },
        ]),
      ),
    );
    expect(team.consoleTools.team).toMatchObject({ calls: 3, turns: 3, soloTurns: 3, errors: 0 });
    expect(team.consoleSolo.turns).toBe(3);
    expect(team.work.turns).toBe(0);
    expect(team.wasteCalls).toEqual({ refusedFinish: 0, consoleError: 0, slip: 0, resent: 0 });
    expect(wasteCallCount(team)).toBe(0);
    expect(team.waste.turns).toBe(0);
    // control: the same repeat on another console tool IS waste
    const other = accountAgent(
      meta,
      parseCliLog(
        cliLog([
          { name: 'mcp__console__milestones', input: { done: [0] }, reply: 'ok 1/3' },
          { name: 'mcp__console__milestones', input: { done: [0] }, reply: 'ok 1/3' },
        ]),
      ),
    );
    expect(other.wasteCalls.resent).toBe(1);
    expect(other.waste.turns).toBe(1);
  });

  it('an error-looking team reply is not a console error either', () => {
    expect(replyWaste('mcp__console__team', { toolUseId: 't', chars: 20, head: 'error: nothing to show', isError: false })).toBeNull();
    expect(replyWaste('mcp__console__team', { toolUseId: 't', chars: 20, head: '<tool_use_error>x</tool_use_error>', isError: true })).toBeNull();
    expect(replyWaste('mcp__console__milestones', { toolUseId: 't', chars: 20, head: 'error: bad', isError: false })).toBe('consoleError');
    const a = accountAgent(meta, parseCliLog(cliLog([{ name: 'mcp__console__team', reply: 'error: nothing to show' }])));
    expect(a.consoleTools.team?.errors).toBe(0);
    expect(wasteCallCount(a)).toBe(0);
  });

  it('without a CLI log (transcript fallback) team is counted under its own name', () => {
    const t = new Tx().user(0, 'go');
    for (let i = 0; i < 3; i++) t.tool(1 + i, 'mcp__console__team', {}, { text: STATUS });
    const a = accountFromTranscript(meta, t.items);
    expect(a.consoleTools.team).toMatchObject({ calls: 3, replyChars: 3 * STATUS.length, errors: 0 });
  });

  it('a team call does not break the work-between-ticks reading of milestones-progressive (it is not work)', () => {
    const LABELS = ['a', 'b', 'c'];
    const spec: ScenarioSpec = { id: 'todo-steps', minSubagents: 0, maxSubagents: 6, spawnChecks: 'ifUsed', expect: { milestones: true } };
    const t = new Tx().user(0, 'build').tool(1, 'mcp__console__milestones', { set: LABELS }, { text: 'ok 0/3' });
    // only team polls between the ticks: no real work happened, so these are bursts
    t.tool(2, 'mcp__console__team', {}, { text: STATUS }).tool(3, 'mcp__console__milestones', { done: [0] }, { text: 'ok 1/3' });
    t.tool(4, 'mcp__console__team', {}, { text: STATUS }).tool(5, 'mcp__console__milestones', { done: [1] }, { text: 'ok 2/3' });
    const base = designRun();
    const run: RunData = { ...base, scenario: spec, inbox: [], userLog: [], transcripts: { o: t.items }, orchestrator: { ...base.orchestrator, status: { ...base.orchestrator.status, milestones: null } } };
    expect(crit(run, 'milestones-progressive')?.ok).toBe(false);
    t.tool(6, 'Write', { file_path: 'x' }, { text: 'ok' }).tool(7, 'mcp__console__milestones', { done: [2] }, { text: 'ok 3/3' });
    expect(crit({ ...run, transcripts: { o: t.items } }, 'milestones-progressive')?.ok).toBe(false); // still one tick after real work
  });

  it('metrics: a team call that answers with an error line is not counted as a tool error', () => {
    const run = goodRun();
    const o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__team', {}, { text: 'error: no workers yet' })
      .tool(2, 'mcp__console__milestones', { done: [9] }, { text: 'error: bad index' })
      .tool(3, 'mcp__console__finish', { outcome: 'done' }, { text: 'ok: you are finished.' });
    const m = computeRunMetrics({ ...run, transcripts: { ...run.transcripts, o: o.items } });
    expect(m.d.bounces.toolErrors).toEqual({ milestones: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------------- 5. perm-plan

describe('scenario perm-plan: tip with the global permission mode on Plan', () => {
  const tip = scenarioById('tip');
  const plan = scenarioById('perm-plan');

  it('is the tip scenario with permissionMode plan, everything else (prompt, spawn expectations, checks) unchanged', () => {
    expect(plan).toBeDefined();
    expect(plan?.permissionMode).toBe('plan');
    expect(tip?.permissionMode).toBeUndefined();
    const { id: _a, title: _b, permissionMode: _c, ...planRest } = plan as NonNullable<typeof plan>;
    const { id: _d, title: _e, permissionMode: _f, ...tipRest } = tip as NonNullable<typeof tip>;
    expect(planRest).toEqual(tipRest);
    expect(plan).toMatchObject({ minSubagents: 2, maxSubagents: 6, expectSpawn: true, kind: 'app', modelRule: { all: 'haiku' } });
    expect(plan?.prompt).toBe(tip?.prompt);
    expect(plan?.id).not.toBe(tip?.id);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
  });

  it('is scored with the normal spawn criteria: spawned, results, waited, behaved, models, finish, app', () => {
    expect(scenarioCategories(plan as never)).toEqual(['spawn', 'finish', 'app-works']);
    const run = goodRun({ scenario: plan as never });
    const ids = scoreRun(run).criteria.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['spawned', 'results', 'waited', 'behaved', 'finish', 'app']));
    // two Haiku workers that write and report pass; a worker that only wrote a plan (no files, a "nothing built" report) is what the scenario is there to catch
    const passing = goodRun({ scenario: { ...(plan as NonNullable<typeof plan>), modelRule: undefined } as never });
    expect(scoreRun(passing).criteria.find((c) => c.id === 'spawned')?.ok).toBe(true);
  });

  it('runs in its own permission phase after the Bypass runs; the plan mode is what the harness PATCHes to /api/settings', () => {
    const jobs = [
      { scenario: plan as NonNullable<typeof plan>, orchestrator: 'claude-haiku-5-5', run: 1 },
      { scenario: tip as NonNullable<typeof tip>, orchestrator: 'claude-haiku-5-5', run: 1 },
      { scenario: plan as NonNullable<typeof plan>, orchestrator: 'claude-haiku-5-5', run: 2 },
    ];
    const phases = groupByMode(jobs);
    expect(phases.map((p) => p.mode)).toEqual(['bypassPermissions', 'plan']);
    expect(phases[0]?.jobs.map((j) => `${j.scenario.id}#${j.run}`)).toEqual(['tip#1']);
    expect(phases[1]?.jobs.map((j) => `${j.scenario.id}#${j.run}`)).toEqual(['perm-plan#1', 'perm-plan#2']);
  });

  it('can be picked by name, is in the spawn category, and a --plain run refuses it (Plan mode needs the console)', () => {
    expect(parseEvalArgs(['--scenarios', 'perm-plan'], {}).scenarios).toEqual(['perm-plan']);
    expect(parseEvalArgs(['--categories', 'spawn'], {}).scenarios).toContain('perm-plan');
    expect(() => parseEvalArgs(['--plain', '--scenarios', 'perm-plan'])).toThrow(/--plain cannot run perm-plan/);
  });
});
