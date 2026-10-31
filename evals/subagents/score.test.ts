import { describe, expect, it } from 'vitest';
import {
  checkAnswer,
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
    const tx = new Tx().user(0, 'What is 17*23?').assistant(2, '391').turnEnd(2, '391');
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
      .turnEnd(2, '391');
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
});

describe('d finish', () => {
  it('counts a refused finish as a miss', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: 2 subagents are still running (markup, logic)' })
      .user(20, '[result from markup]\nok')
      .user(30, '[result from logic]\nok')
      .assistant(40, 'done').items;
    expect(failing(run)).toEqual(['finish']);
    expect(scoreRun(run).metrics.refusedFinishes).toBe(1);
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

  it('a run without finish calls passes', () => {
    const run = goodRun();
    run.transcripts.o = (run.transcripts.o ?? []).filter((i) => !(i.kind === 'tool_call' && i.name.endsWith('finish')) && !(i.kind === 'tool_result' && i.toolUseId === 't4'));
    expect(scoreRun(run).criteria.find((c) => c.id === 'finish')?.ok).toBe(true);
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
