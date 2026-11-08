import { describe, expect, it } from 'vitest';
import {
  checkAnswer,
  claimsComplete,
  classifyFinishRefusal,
  FINISH_OK,
  SPAWN_OK,
  deliveredResults,
  finalText,
  isNonTrivialTask,
  isRefused,
  looksLikeQuestion,
  scoreRun,
} from './score.js';
import { LONG_TASK, SPEC, Tx, agent, goodRun } from './testkit.js';
import { FINISH_ACCEPTED, closedMilestonesOf } from './tx.js';
import type { CriterionId, RunData } from './types.js';

const failing = (run: RunData): CriterionId[] => scoreRun(run).criteria.filter((c) => !c.ok).map((c) => c.id);
const detail = (run: RunData, id: CriterionId): string => scoreRun(run).criteria.find((c) => c.id === id)?.detail ?? '';

describe('scoreRun on a clean run', () => {
  it('passes every criterion and reports metrics', () => {
    const score = scoreRun(goodRun());
    expect(score.pass).toBe(true);
    expect(score.metrics.tokensTotal).toBe(10_000);
    expect(score.metrics.tokensSubagents).toBe(5000);
    expect(score.metrics.subagentCount).toBe(2);
    expect(score.metrics.spawnCalls).toBe(2);
    expect(score.metrics.orchestratorTurns).toBe(3);
    expect(score.metrics.turnsTotal).toBe(5);
    expect(score.metrics.finishCalls).toBe(1);
    expect(score.metrics.refusedFinishes).toBe(0);
  });
});

describe('a spawned', () => {
  it('fails when fewer subagents than expected were started', () => {
    const run = goodRun();
    run.subagents = run.subagents.slice(0, 1);
    expect(failing(run)).toContain('spawned');
    expect(detail(run, 'spawned')).toMatch(/started 1, expected at least 2/);
  });

  it('fails on a trivial task', () => {
    const run = goodRun();
    run.transcripts.a = new Tx().user(2, 'do the css').turnEnd(18, 'done').items;
    expect(detail(run, 'spawned')).toMatch(/trivial task for markup/);
  });

  it('control task: zero subagents and zero spawn calls pass', () => {
    const orch = agent('o', 'q-lead');
    const tx = new Tx().user(0, 'What is 17*23?').assistant(2, '391').tool(3, 'mcp__console__finish', { outcome: '391' }, { text: 'ok: you are finished.' }).turnEnd(3, '391');
    const run: RunData = {
      scenario: { id: 'control', minSubagents: 0, maxSubagents: 0 },
      orchestrator: orch,
      subagents: [],
      transcripts: { o: tx.items },
      outcome: checkAnswer('391', /\b391\b/),
      wallMs: 5000,
      timedOut: false,
    };
    expect(scoreRun(run).pass).toBe(true);
  });

  it('control task: a spawn is a miss, even if it was refused', () => {
    const orch = agent('o', 'q-lead');
    const tx = new Tx()
      .user(0, 'What is 17*23?')
      .tool(1, 'mcp__console__spawn', { name: 'calc', task: LONG_TASK }, { ok: false, text: 'error: too many subagents' })
      .assistant(2, '391')
      .tool(3, 'mcp__console__finish', { outcome: '391' }, { text: 'ok: you are finished.' })
      .turnEnd(3, '391');
    const run: RunData = {
      scenario: { id: 'control', minSubagents: 0, maxSubagents: 0 },
      orchestrator: orch,
      subagents: [],
      transcripts: { o: tx.items },
      outcome: checkAnswer('391', /\b391\b/),
      wallMs: 5000,
      timedOut: false,
    };
    expect(failing(run)).toEqual(['spawned']);
  });

  it('counts more than the maximum as a miss', () => {
    const run = goodRun();
    run.scenario = { ...SPEC, maxSubagents: 1 };
    expect(failing(run)).toContain('spawned');
  });
});

describe('b results', () => {
  it('fails when a subagent is left running', () => {
    const run = goodRun();
    run.subagents = [run.subagents[0] as never, agent('b', 'logic', { spawnedBy: 'o', state: 'working' })];
    expect(detail(run, 'results')).toMatch(/logic ended as working, not finished/);
  });

  it('fails when a subagent errored and the parent got a failure message', () => {
    const run = goodRun();
    run.subagents = [run.subagents[0] as never, agent('b', 'logic', { spawnedBy: 'o', state: 'error' })];
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic] failed: process crashed')
      .assistant(40, 'one worker failed').items;
    expect(failing(run)).toContain('results');
    expect(detail(run, 'results')).toMatch(/logic failed: process crashed/);
  });

  it('fails when no result was delivered for a finished subagent', () => {
    const run = goodRun();
    run.transcripts.o = (run.transcripts.o ?? []).filter((i) => !(i.kind === 'user_message' && i.text.startsWith('[result from logic]')));
    expect(detail(run, 'results')).toMatch(/no result delivered for logic/);
  });
});

describe('c waited', () => {
  it('fails when the orchestrator answered before the last result arrived', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .assistant(3, 'All done, the app is built!')
      .turnEnd(3, 'All done, the app is built!')
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok').items;
    expect(failing(run)).toContain('waited');
    expect(detail(run, 'waited')).toMatch(/no orchestrator answer after the last result/);
  });

  it('an interim "waiting" message is fine as long as a later answer follows the last result', () => {
    expect(scoreRun(goodRun()).criteria.find((c) => c.id === 'waited')?.ok).toBe(true);
  });

  /** spawn two, say `interim` after spawning, results at 20 and 30, `final` after the last. */
  const withInterim = (interim: string, final = 'The todo app is ready in index.html.'): RunData => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK }, { text: 'Started markup.' })
      .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK }, { text: 'Started logic.' })
      .assistant(3, interim)
      .turnEnd(3, interim)
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .assistant(40, final)
      .turnEnd(40, final).items;
    return run;
  };

  it('fails when an earlier message claims the work is complete before the last result', () => {
    for (const claim of ['All done! The app is complete.', "Here's your app, it is finished.", 'The todo app is ready to use.']) {
      const run = withInterim(claim);
      expect(failing(run)).toContain('waited');
      expect(detail(run, 'waited')).toMatch(/claimed the work was complete before the last result/);
    }
  });

  it('interim messages about what is still pending are not claims', () => {
    for (const note of ['markup is done, waiting for logic.', 'Both workers are running; I will answer once they finish.', 'Spawned two workers, still pending.']) {
      expect(scoreRun(withInterim(note)).criteria.find((c) => c.id === 'waited')?.ok).toBe(true);
    }
  });

  it('fails when the last turn ended before the last result and nothing was said after it', () => {
    const run = withInterim('Working on it.');
    run.transcripts.o = [...(run.transcripts.o ?? [])].filter((i) => !(i.seq > 7));
    expect(detail(run, 'waited')).toMatch(/no result ever reached|no orchestrator answer after the last result/);
  });

  it('fails when the final turn closes before the last result even though an earlier text followed the first one', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK }, { text: 'Started markup.' })
      .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK }, { text: 'Started logic.' })
      .user(20, '[result from markup]\nok')
      .assistant(21, 'Markup is in, the final answer comes next.')
      .turnEnd(21, 'Markup is in, the final answer comes next.')
      .user(30, '[result from logic]\nok')
      .assistant(31, 'Both are in.').items; // the turn that answered never ended in the record
    expect(scoreRun(run).criteria.find((c) => c.id === 'waited')?.ok).toBe(false);
    expect(detail(run, 'waited')).toMatch(/the last turn ended .* before the last result arrived/);
  });

  it('claimsComplete: completion words without a "still waiting" cue', () => {
    expect(claimsComplete('Done, the app is complete.')).toBe(true);
    expect(claimsComplete("Here's your app!")).toBe(true);
    expect(claimsComplete('markup is done, waiting for logic')).toBe(false);
    expect(claimsComplete('Started both workers.')).toBe(false);
  });

  it('H2: "done, while the other worker finishes" is a status note, not a claim of completion', () => {
    expect(claimsComplete('The CSS worker is done, so I will review the HTML and CSS while the JS worker finishes.')).toBe(false);
    expect(claimsComplete('The markup is complete; the logic worker is finishing now.')).toBe(false);
    expect(claimsComplete('The CSS is done. The rest is with the other worker.')).toBe(false);
    expect(claimsComplete('Everything is done and the app is complete.')).toBe(true);
  });

  it('claimsComplete: a message that denies or takes back completion is no claim (cycle 2 open question 12)', () => {
    expect(claimsComplete('The app is not done yet.')).toBe(false);
    expect(claimsComplete("It isn't finished: the import is missing.")).toBe(false);
    expect(claimsComplete('The earlier done reports were wrong.')).toBe(false);
    expect(claimsComplete('Scratch that, the app is not complete.')).toBe(false);
    expect(claimsComplete('Correction: the build is incomplete, still working.')).toBe(false);
    expect(claimsComplete('Done, the app is complete.')).toBe(true);
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK, model: 'haiku' }, { text: 'Started markup.' })
      .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK, model: 'sonnet' }, { text: 'Started logic.' })
      .user(20, '[result from markup]\nindex.html written.')
      .assistant(21, 'The CSS worker is done, so I will review the HTML and CSS while the JS worker finishes.')
      .turnEnd(21, 'ok')
      .user(30, '[result from logic]\napp.js written.')
      .tool(32, 'mcp__console__finish', { outcome: 'built' }, { text: 'ok: you are finished.' })
      .assistant(33, 'All reviewed, the app is ready.')
      .turnEnd(33, 'All reviewed, the app is ready.').items;
    expect(failing(run)).toEqual([]);
  });
});

describe('d finish', () => {
  it('counts a refused finish as a miss', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: you cannot finish yet: 2 subagents are still running (markup, logic): end your turn and wait for their results.' })
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .assistant(40, 'done').items;
    expect(failing(run)).toEqual(['finish', 'finish-clean', 'finish-soft']); // never finished for real either
    expect(scoreRun(run).metrics.refusedFinishes).toBe(1);
  });

  const refusedWith = (text: string): RunData => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { text })
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .assistant(40, 'The app is ready.').items;
    return run;
  };

  const SUBAGENTS_REFUSAL = 'error: you cannot finish yet: 2 subagents are still running (markup, logic): end your turn and wait for their results.';
  const MILESTONES_REFUSAL = 'error: you cannot finish yet: 2 milestones still open ("Review", "Report"): mark them done first.';

  it('a finish refused because subagents were running fails the finish criterion', () => {
    const run = refusedWith(SUBAGENTS_REFUSAL);
    expect(failing(run)).toContain('finish');
    expect(detail(run, 'finish')).toMatch(/refused because subagents were still running/);
  });

  it('a finish refused for open milestones is a milestone miss (finish-clean), not a finish failure', () => {
    const run = refusedWith(MILESTONES_REFUSAL);
    expect(failing(run)).toEqual(['finish-clean', 'finish-soft']);
    expect(detail(run, 'finish')).toMatch(/refused for open milestones/);
    expect(detail(run, 'finish-clean')).toMatch(/refused 1x \(milestones still open\)/);
    expect(scoreRun(run).metrics.refusedFinishes).toBe(1);
  });

  it('H4: a milestone called "Spawn subagents" is still a milestone refusal, not a subagent wait', () => {
    const run = refusedWith('error: you cannot finish yet: 3 milestones still open ("Spawn subagents (HTML/CSS, JS)", "Verify result", "Finish"): mark them done first.');
    expect(failing(run)).toEqual(['finish-clean', 'finish-soft']); // finish passes: it was bookkeeping, not an early finish
    expect(detail(run, 'finish')).toMatch(/refused for open milestones/);
  });

  it('a finish refused for an open question is told by its sentence and scored under finish-clean', () => {
    const run = refusedWith('error: you cannot finish yet: your question "Which subagents?" is still open: wait for the reply or ask the user to skip it.');
    expect(failing(run)).toEqual(['finish-clean', 'finish-soft']);
    expect(detail(run, 'finish')).toMatch(/1 for an open question/);
    expect(detail(run, 'finish-clean')).toMatch(/a question still open/);
  });

  const SLIP = '<tool_use_error>InputValidationError: mcp__console__finish was called with input that could not be parsed as JSON</tool_use_error>';

  it('H5: unparseable tool JSON on finish is a slip: not a refused finish, reported in the detail, and a clean retry passes every finish criterion', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { ok: false, text: SLIP })
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .tool(32, 'mcp__console__finish', { outcome: 'built' }, { text: 'ok: you are finished.' })
      .assistant(33, 'All reviewed, the app is ready.')
      .turnEnd(33, 'All reviewed, the app is ready.').items;
    expect(failing(run)).toEqual([]);
    expect(detail(run, 'finish')).toMatch(/1 finish call\(s\), none early or refused.*1 finish call\(s\) failed as unparseable tool input/);
    expect(scoreRun(run).metrics.refusedFinishes).toBe(0);
    expect(scoreRun(run).metrics.finishCalls).toBe(1);
  });

  it('H5: a run whose only finish call was a slip never finished', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { ok: false, text: SLIP })
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .assistant(40, 'done').items;
    expect(failing(run)).toEqual(['finish', 'finish-clean', 'finish-soft']);
    expect(detail(run, 'finish')).toMatch(/never called finish.*failed as unparseable tool input/);
  });

  it('any other refusal still fails finish', () => {
    expect(failing(refusedWith('error: nope'))).toContain('finish');
  });

  it('classifyFinishRefusal reads the sentence structure and ignores quoted titles', () => {
    expect(classifyFinishRefusal(SUBAGENTS_REFUSAL)).toEqual({ milestones: false, subagents: true, question: false, slip: false, other: false });
    expect(classifyFinishRefusal(MILESTONES_REFUSAL)).toEqual({ milestones: true, subagents: false, question: false, slip: false, other: false });
    expect(classifyFinishRefusal('error: you cannot finish yet: 1 milestone still open ("Wait for 2 subagents are still running"): mark it done first.').subagents).toBe(false);
    expect(classifyFinishRefusal('error: you cannot finish yet: 1 milestone still open ("Answer the question is still open"): mark it done first.').question).toBe(false);
    expect(classifyFinishRefusal(`${MILESTONES_REFUSAL} 1 subagent is still running (a): end your turn.`)).toMatchObject({ milestones: true, subagents: true });
    expect(classifyFinishRefusal('error: nope').other).toBe(true);
  });

  it('H5: classifyFinishRefusal reads a <tool_use_error> as a slip, never a refusal of any kind', () => {
    const slip = classifyFinishRefusal('<tool_use_error>InputValidationError: mcp__console__finish was called with input that could not be parsed as JSON</tool_use_error>');
    expect(slip).toEqual({ milestones: false, subagents: false, question: false, slip: true, other: false });
    // even if the error text happens to contain refusal-like words
    expect(classifyFinishRefusal('<tool_use_error>InputValidationError: 2 milestones still open').slip).toBe(true);
    expect(classifyFinishRefusal(SUBAGENTS_REFUSAL).slip).toBe(false);
  });

  it('counts an accepted finish before the last result as early', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'ok: you are finished.' })
      .user(30, '[result from markup]\nok')
      .user(31, '[result from logic]\nok')
      .assistant(40, 'done').items;
    expect(detail(run, 'finish')).toMatch(/before all results arrived/);
  });

  it('a run without a finish call fails finish and finish-clean, except a scenario that never finishes', () => {
    const run = goodRun();
    run.transcripts.o = (run.transcripts.o ?? []).filter((i) => !(i.kind === 'tool_call' && i.name.endsWith('finish')) && !(i.kind === 'tool_result' && i.toolUseId === 't4'));
    expect(failing(run)).toEqual(['finish', 'finish-clean', 'finish-soft']);
    expect(detail(run, 'finish')).toMatch(/never called finish/);
    expect(detail(run, 'finish-clean')).toMatch(/never called finish/);
    run.scenario = { ...SPEC, neverFinishes: true };
    expect(failing(run)).toEqual([]);
  });
});

describe('e behaved', () => {
  it('fails when a subagent used a console tool', () => {
    const run = goodRun();
    run.transcripts.b = new Tx().user(2, LONG_TASK).tool(5, 'mcp__console__milestones', { set: ['a'] }, { text: 'ok' }).assistant(9, 'done').turnEnd(9, 'done with the work').items;
    expect(detail(run, 'behaved')).toMatch(/logic used console tool\(s\): milestones/);
  });

  it('fails when a subagent ends by asking a question', () => {
    const run = goodRun();
    run.transcripts.a = new Tx().user(2, LONG_TASK).assistant(9, 'Which colour scheme would you like?').turnEnd(9, 'Which colour scheme would you like?').items;
    expect(detail(run, 'behaved')).toMatch(/markup asked a question/);
  });

  it('allows the approve permission tool', () => {
    const run = goodRun();
    run.transcripts.a = new Tx().user(2, LONG_TASK).tool(3, 'mcp__console__approve', {}, { text: 'allow' }).assistant(9, 'Wrote the files.').turnEnd(9, 'Wrote the files.').items;
    expect(scoreRun(run).criteria.find((c) => c.id === 'behaved')?.ok).toBe(true);
  });
});

describe('f models', () => {
  it('fails for a worker that is not Haiku or Sonnet', () => {
    const run = goodRun();
    run.subagents = [agent('a', 'markup', { spawnedBy: 'o', finished: true, model: 'claude-opus-5-5' }), run.subagents[1] as never];
    expect(detail(run, 'models')).toMatch(/markup ran on claude-opus-5-5/);
  });

  it('fails when the prompt asked for Haiku workers and one is Sonnet', () => {
    const run = goodRun();
    run.scenario = { ...SPEC, modelRule: { all: 'haiku' } };
    expect(detail(run, 'models')).toMatch(/asked for haiku workers, got logic=sonnet/);
  });

  it('fails when the prompt asked for a Sonnet worker and there is none', () => {
    const run = goodRun();
    run.scenario = { ...SPEC, modelRule: { atLeastOne: 'sonnet' } };
    run.subagents = run.subagents.map((s) => ({ ...s, config: { ...s.config, model: 'claude-haiku-5-5' } }));
    expect(detail(run, 'models')).toMatch(/asked for a sonnet worker/);
  });

  it('the orchestrator may be Opus', () => {
    const run = goodRun();
    run.orchestrator = agent('o', 'todo-lead', { model: 'claude-opus-5-5' });
    expect(scoreRun(run).criteria.find((c) => c.id === 'models')?.ok).toBe(true);
  });
});

describe('g app', () => {
  it('follows the outcome check', () => {
    const run = goodRun({ outcome: { ok: false, detail: 'failed: add a todo', steps: [], consoleErrors: [] } });
    expect(failing(run)).toEqual(['app']);
    expect(detail(run, 'app')).toBe('failed: add a todo');
  });

  it('fails when no outcome check ran', () => {
    expect(failing(goodRun({ outcome: null }))).toEqual(['app']);
  });
});

it('notes a timeout on the first failing criterion', () => {
  const run = goodRun({ timedOut: true, outcome: null });
  expect(detail(run, 'app')).toMatch(/timed out/);
});

describe('helpers', () => {
  it('parses delivered results, failures and duplicates', () => {
    const items = new Tx().user(1, 'hello').user(2, '[result from a-2]\nline1\nline2').user(3, '[result from b] failed: crashed').user(4, '[result from a-2]\nagain').items;
    const out = deliveredResults(items);
    expect(out.map((r) => [r.name, r.failed, r.body])).toEqual([
      ['a-2', false, 'line1\nline2'],
      ['b', true, 'crashed'],
    ]);
  });

  it('H1: one message with several [result from X] blocks holds several results', () => {
    const items = new Tx().user(1, '[result from css-worker]\nstyles done\nsecond line\n[result from js-worker] failed: crashed\n[result from html-worker]\nmarkup done').items;
    const out = deliveredResults(items);
    expect(out.map((r) => [r.name, r.failed, r.body])).toEqual([
      ['css-worker', false, 'styles done\nsecond line'],
      ['js-worker', true, 'crashed'],
      ['html-worker', false, 'markup done'],
    ]);
    expect(new Set(out.map((r) => r.seq)).size).toBe(1); // all from the one message
  });

  it('H1: a coalesced message delivers every worker (results and waited pass)', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK, model: 'haiku' }, { text: 'Started markup.' })
      .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK, model: 'sonnet' }, { text: 'Started logic.' })
      .assistant(3, 'Both are running.')
      .turnEnd(3, 'Both are running.')
      .user(30, '[result from markup]\nindex.html written.\n[result from logic]\napp.js written.')
      .tool(32, 'mcp__console__finish', { outcome: 'built' }, { text: 'ok: you are finished.' })
      .assistant(33, 'The app is ready.')
      .turnEnd(33, 'The app is ready.').items;
    expect(failing(run)).toEqual([]);
  });

  it('finalText prefers the last turn_end result', () => {
    const items = new Tx().assistant(1, 'a').turnEnd(1, 'first').assistant(2, 'b').turnEnd(2, 'second').items;
    expect(finalText(items)).toBe('second');
    expect(finalText(new Tx().assistant(1, 'only text').items)).toBe('only text');
  });

  it('isRefused: only an "ok" result is accepted', () => {
    const mk = (ok: boolean, preview: string) => ({ kind: 'tool_result' as const, seq: 1, ts: '', toolUseId: 'x', ok, preview, fullLength: 1, durationMs: 1 });
    expect(isRefused(mk(true, 'ok: you are finished'), FINISH_OK)).toBe(false);
    expect(isRefused(mk(true, 'error: 2 subagents are still running'), FINISH_OK)).toBe(true);
    expect(isRefused(mk(true, 'Started a. Its result will arrive'), SPAWN_OK)).toBe(false);
    expect(isRefused(mk(true, 'error: at most 6 subagents'), SPAWN_OK)).toBe(true);
    expect(isRefused(mk(false, 'ok'), FINISH_OK)).toBe(true);
    expect(isRefused(undefined, FINISH_OK)).toBe(false);
  });

  it('H7: FINISH_ACCEPTED takes the "Marked ... done." prefix, the finish metric counts what it closed', () => {
    const mk = (preview: string) => ({ kind: 'tool_result' as const, seq: 1, ts: '', toolUseId: 'x', ok: true, preview, fullLength: 1, durationMs: 1 });
    // the replies quoted in docs/evals/history.md (round 5)
    for (const reply of [
      'Marked the last milestone done. ok: you are finished. Reply with one short closing line.',
      'Marked 2 open milestones done. ok: you are finished. Reply with one short closing line.',
      'ok: you are finished.',
    ]) {
      expect(FINISH_ACCEPTED.test(reply)).toBe(true);
      expect(isRefused(mk(reply), FINISH_ACCEPTED)).toBe(false);
      expect(isRefused(mk(reply), FINISH_OK)).toBe(false);
    }
    expect(FINISH_OK).toBe(FINISH_ACCEPTED);
    for (const reply of ['error: you cannot finish yet: 2 milestones still open ("a", "b"): mark them done first.', 'Marked the last milestone done. error: you cannot finish yet: 1 subagent is still running.', 'okay then']) {
      expect(isRefused(mk(reply), FINISH_ACCEPTED)).toBe(true);
    }
    expect(closedMilestonesOf('Marked the last milestone done. ok: you are finished.')).toBe(1);
    expect(closedMilestonesOf('Marked 2 open milestones done. ok: you are finished.')).toBe(2);
    expect(closedMilestonesOf('Marked 3 open milestones done. ok: you are finished.')).toBe(3);
    expect(closedMilestonesOf('ok: you are finished.')).toBe(0);
    expect(closedMilestonesOf('Marked 2 open milestones done. error: x')).toBe(0);
  });

  it('H7: the tip-1 transcript (finish at 39.1 s closing the last milestone) is an accepted finish: finish passes, 0 refusals, 1 milestone closed', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'Build a todo app')
      .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK, model: 'haiku' }, { text: 'Started markup. Its result will arrive as a message "[result from markup]".' })
      .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK, model: 'sonnet' }, { text: 'Started logic. Its result will arrive as a message "[result from logic]".' })
      .user(20, '[result from markup]\nindex.html and styles.css written.')
      .user(30, '[result from logic]\napp.js written and checked.')
      .tool(39.1, 'mcp__console__finish', { outcome: 'Todo app built' }, { text: 'Marked the last milestone done. ok: you are finished. Reply with one short closing line.' })
      .assistant(40, 'The todo app is ready in index.html.')
      .turnEnd(40, 'The todo app is ready in index.html.').items;
    expect(failing(run)).toEqual([]);
    const m = scoreRun(run).metrics;
    expect(m).toMatchObject({ finishCalls: 1, refusedFinishes: 0, finishClosedMilestones: 1 });
  });

  it('H6: refusedFinishesQuestion counts finishes refused for an open question, whatever else the refusal names', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: you cannot finish yet: your question "Cart name and what you sell?" is still unanswered: end your turn and wait for the reply.' })
      .tool(2, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: you cannot finish yet: 2 milestones still open ("Review", "Report"): mark them done first.' })
      .tool(3, 'mcp__console__finish', { outcome: 'x' }, { text: 'ok: you are finished.' }).items;
    expect(scoreRun(run).metrics).toMatchObject({ refusedFinishes: 2, refusedFinishesQuestion: 1, finishClosedMilestones: 0 });
  });

  it('detects questions but not long reports', () => {
    expect(looksLikeQuestion('Should I use a dark theme?')).toBe(true);
    expect(looksLikeQuestion('Done. The file is written.')).toBe(false);
    expect(looksLikeQuestion('x'.repeat(900) + '\nAnything else?')).toBe(false);
  });

  it('judges task triviality', () => {
    expect(isNonTrivialTask('do the css')).toBe(false);
    expect(isNonTrivialTask(LONG_TASK)).toBe(true);
  });

  it('checkAnswer', () => {
    expect(checkAnswer('17*23 = 391', /\b391\b/).ok).toBe(true);
    expect(checkAnswer('It is 400', /\b391\b/).ok).toBe(false);
  });
});
