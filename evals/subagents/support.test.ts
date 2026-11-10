import { describe, expect, it } from 'vitest';
import { parseEvalArgs, resolveOrchestrator } from './args.js';
import { amountRegex, classifyFields, clockSeconds, hexCodes } from './dom.js';
import { PhaseTimer, runPhase } from './follow.js';
import { planJobs } from './plan.js';
import { aggregate, fmtDuration, fmtTokens, renderSummary, renderTable, shortModel, totalsByOrchestrator } from './report.js';
import { SCENARIOS } from './registry.js';
import { assertIsolated } from './server.js';
import { goodRun, agent } from './testkit.js';
import { scoreRun } from './score.js';
import type { RunResult } from './types.js';

describe('runPhase', () => {
  const orch = (state: 'working' | 'waiting' | 'stopped' | 'idle', tokens = 500, queued = 0) => agent('o', 'lead', { state, tokens, queued });
  const sub = (state: 'working' | 'waiting' | 'stopped' | 'error', finished = false) => agent('s', 'w', { state, spawnedBy: 'o', finished });

  it('is busy while the orchestrator works or has not run yet', () => {
    expect(runPhase(orch('working'), [])).toBe('busy');
    expect(runPhase(orch('idle', 0), [])).toBe('busy');
    expect(runPhase(orch('waiting', 500, 1), [])).toBe('busy');
  });
  it('is busy while a subagent works, even if the orchestrator is idle', () => {
    expect(runPhase(orch('waiting'), [sub('working')])).toBe('busy');
  });
  it('is done when idle and every subagent finished or errored', () => {
    expect(runPhase(orch('waiting'), [sub('stopped', true), sub('error')])).toBe('done');
    expect(runPhase(orch('waiting'), [])).toBe('done');
  });
  it('is stuck when a subagent is neither finished nor working', () => {
    expect(runPhase(orch('waiting'), [sub('waiting')])).toBe('stuck');
  });
  it('a dead orchestrator ends the run', () => {
    expect(runPhase(orch('stopped', 0), [])).toBe('done');
  });
  it('PhaseTimer needs the phase to hold', () => {
    const t = new PhaseTimer(5000, 60000);
    expect(t.update('done', 0)).toBe('busy');
    expect(t.update('done', 4000)).toBe('busy');
    expect(t.update('busy', 4500)).toBe('busy'); // interrupted: the clock restarts
    expect(t.update('done', 5000)).toBe('busy');
    expect(t.update('done', 10000)).toBe('done');
    expect(t.update('stuck', 11000)).toBe('busy');
    expect(t.update('stuck', 71000)).toBe('stuck');
  });
});

describe('dom helpers', () => {
  it('amountRegex matches money as apps print it', () => {
    const r = amountRegex(57.5);
    expect(r.test('Per person: $57.50')).toBe(true);
    expect(r.test('57.5')).toBe(true);
    expect(r.test('Total 157.50')).toBe(false);
    expect(r.test('57.55')).toBe(false);
    const w = amountRegex(22);
    expect(w.test('Each pays $22.00')).toBe(true);
    expect(w.test('22')).toBe(true);
    expect(w.test('22.50')).toBe(false);
    expect(w.test('122.00')).toBe(false);
  });
  it('clockSeconds and hexCodes', () => {
    expect(clockSeconds('Time left 24:59')).toBe(1499);
    expect(clockSeconds('nothing')).toBeNull();
    expect(hexCodes('#AABBCC copy #aabbcc and #123456 #12345')).toEqual(['#aabbcc', '#123456']);
  });
  it('classifyFields by label, with order as the fallback', () => {
    const f = classifyFields([
      { index: 0, tag: 'input', type: 'number', desc: 'bill amount' },
      { index: 1, tag: 'input', type: 'number', desc: 'tip %' },
      { index: 2, tag: 'input', type: 'number', desc: 'number of people' },
    ]);
    expect(f.map((x) => [x.kind, x.index])).toEqual([['bill', 0], ['tip', 1], ['people', 2]]);
    const g = classifyFields([
      { index: 0, tag: 'input', type: 'number', desc: 'a' },
      { index: 1, tag: 'input', type: 'number', desc: 'b' },
      { index: 2, tag: 'input', type: 'number', desc: 'c' },
    ]);
    expect(g.map((x) => x.kind)).toEqual(['bill', 'tip', 'people']);
  });
});

describe('args and plan', () => {
  it('defaults', () => {
    const a = parseEvalArgs([], {});
    expect(a.orchestrators).toEqual(['claude-haiku-5-5']);
    expect(a.scenarios).toEqual(SCENARIOS.map((s) => s.id));
    expect(a.runs).toBe(1);
    expect(a.serverPort).toBe(4950);
    expect(a.fake).toBe(false);
  });
  it('parses the documented command line', () => {
    const a = parseEvalArgs(['--orchestrator', 'haiku,sonnet', '--scenarios', 'todo,tip', '--runs', '3', '--variant', 'p.txt', '--concurrency', '2'], { EVAL_SERVER_PORT: '4960' });
    expect(a.orchestrators).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(a.scenarios).toEqual(['todo', 'tip']);
    expect(a.variant).toBe('p.txt');
    expect(a.serverPort).toBe(4960);
    expect(planJobs(a)).toHaveLength(2 * 2 * 3);
    expect(planJobs(a).slice(0, 4).map((j) => j.run)).toEqual([1, 1, 1, 1]);
  });
  it('rejects bad input', () => {
    expect(() => parseEvalArgs(['--scenarios', 'nope'], {})).toThrow(/unknown scenario/);
    expect(() => parseEvalArgs(['--runs', '0'], {})).toThrow(/--runs/);
    expect(() => resolveOrchestrator('gpt')).toThrow(/unknown orchestrator/);
    expect(resolveOrchestrator('claude-opus-5-5')).toBe('claude-opus-5-5');
  });
  it('never runs on the dev ports or in the repo data folder', () => {
    expect(() => assertIsolated({ dataDir: 'x', port: 4318, webPort: 4951 })).toThrow(/dev port/);
    expect(() => assertIsolated({ dataDir: 'x', port: 4950, webPort: 5173 })).toThrow(/dev port/);
    expect(() => assertIsolated({ dataDir: 'x', port: 4950, webPort: 4950 })).toThrow(/differ/);
    // 5061 is on fetch()'s bad-port list: the health probe would time out after 60 s with nothing in the server log
    expect(() => assertIsolated({ dataDir: 'x', port: 5061, webPort: 5062 })).toThrow(/fetch\(\) refuses/);
    expect(() => assertIsolated({ dataDir: 'x', port: 5071, webPort: 5060 })).toThrow(/fetch\(\) refuses/);
    expect(() => assertIsolated({ dataDir: new URL('../../data', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), port: 4950, webPort: 4951 })).toThrow(/data\//);
    expect(() => assertIsolated({ dataDir: 'evals/.runs/x/data', port: 4950, webPort: 4951 })).not.toThrow();
  });
});

describe('scenarios', () => {
  it('every scenario has a prompt and a check', () => {
    for (const s of SCENARIOS) {
      expect(s.prompt.length).toBeGreaterThan(5);
      expect(s.kind === 'app' ? typeof s.interact : s.kind === 'answer' ? s.answer instanceof RegExp : s.workCheck !== undefined || s.outcomeCheck === false).toBeTruthy();
      expect(s.minSubagents).toBeLessThanOrEqual(s.maxSubagents);
    }
    expect(SCENARIOS.filter((s) => s.maxSubagents === 0).map((s) => s.id)).toEqual(['control', 'msg-peer']);
  });
  it('prompts that ask for models carry matching rules', () => {
    const tip = SCENARIOS.find((s) => s.id === 'tip');
    const pom = SCENARIOS.find((s) => s.id === 'pomodoro');
    expect(tip?.prompt).toMatch(/Haiku/);
    expect(tip?.modelRule).toEqual({ all: 'haiku' });
    expect(pom?.prompt).toMatch(/Sonnet/);
    expect(pom?.modelRule).toEqual({ atLeastOne: 'sonnet' });
  });
});

describe('report', () => {
  const result = (scenario: string, orchestrator: string, run: number, pass: boolean): RunResult => {
    const data = goodRun();
    if (!pass) data.outcome = { ok: false, detail: 'failed: add two todos', steps: [{ name: 'add two todos', ok: false, detail: 'not listed' }], consoleErrors: ['pageerror: x is not defined'] };
    return {
      scenario,
      orchestrator,
      run,
      dir: `${scenario}/x-${run}`,
      startedAt: '2026-10-31T10:00:00Z',
      timedOut: false,
      score: scoreRun(data),
      outcome: data.outcome,
      finalAnswer: 'done',
      workers: [{ name: 'markup', model: 'claude-haiku-5-5', state: 'stopped', finished: true }],
    };
  };
  const results = [
    result('todo', 'claude-haiku-5-5', 1, true),
    result('todo', 'claude-haiku-5-5', 2, false),
    result('tip', 'claude-sonnet-5-5', 1, true),
    { ...result('tip', 'claude-sonnet-5-5', 2, true), score: null, outcome: null, error: 'server died' } as RunResult,
  ];

  it('aggregates per scenario x orchestrator', () => {
    const rows = aggregate(results);
    const todo = rows.find((r) => r.scenario === 'todo');
    expect(todo).toMatchObject({ runs: 2, scored: 2, allPass: 1 });
    expect(todo?.passes.app).toBe(1);
    expect(todo?.passes.spawned).toBe(2);
    expect(todo?.avgTokens).toBe(10_000);
    const tip = rows.find((r) => r.scenario === 'tip');
    expect(tip).toMatchObject({ runs: 2, errored: 1, scored: 1 });
    expect(totalsByOrchestrator(rows).map((r) => [shortModel(r.orchestrator), r.allPass, r.scored])).toEqual([['haiku', 1, 2], ['sonnet', 1, 1]]);
  });

  it('renders the table and the summary', () => {
    const table = renderTable(aggregate(results));
    expect(table).toMatch(/scenario\s+orch\s+runs/);
    expect(table).toMatch(/todo\s+haiku\s+2\s+2\/2/);
    expect(table).toMatch(/ALL\s+haiku/);
    const md = renderSummary(results, { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-haiku-5-5'], scenarios: ['todo'], runsPerCell: 2, fake: false });
    expect(md).toMatch(/## Failures \(2 of 4 runs\)/);
    expect(md).toMatch(/g app: failed: add two todos/);
    expect(md).toMatch(/run error: server died/);
    expect(md).toMatch(/console errors: pageerror/);
  });

  it('formats', () => {
    expect(fmtDuration(95_000)).toBe('1m35s');
    expect(fmtDuration(9_000)).toBe('9s');
    expect(fmtTokens(12_345)).toBe('12.3k');
    expect(fmtTokens(2_500_000)).toBe('2.50M');
  });
});
