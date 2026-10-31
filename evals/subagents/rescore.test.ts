import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { flipsOf, loadRunData, renderRescoredSummary, rescoreAndWrite, rescoreBatch } from './rescore.js';
import { scenarioById } from './registry.js';
import { scoreRun } from './score.js';
import { agent } from './testkit.js';
import { designRun } from './testkit-interaction.js';
import type { CriterionResult, RunData, RunResult, RunScore } from './types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const writeJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
};

/** A stored run folder for the bakery scenario, written the way run.ts writes it (Windows-style `dir` in results.json included). */
function storedBatch(over: { score?: RunScore; milestoneEvents?: boolean } = {}): { root: string; data: RunData; result: RunResult } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-rescore-'));
  dirs.push(root);
  const base = designRun();
  const orchestrator = { ...agent('o', 'bakery-haiku-1', { model: 'claude-haiku-5-5', tokens: 4000 }) };
  const data: RunData = { ...base, orchestrator, scenario: scenarioById('bakery') as RunData['scenario'] };
  const runDir = path.join(root, 'bakery', 'haiku-1');
  writeJson(path.join(runDir, 'transcripts', 'bakery-haiku-1.json'), { agent: orchestrator, items: data.transcripts.o });
  writeJson(path.join(runDir, 'inbox.json'), data.inbox);
  writeJson(path.join(runDir, 'user-log.json'), data.userLog);
  for (const [name, text] of Object.entries(data.files ?? {})) {
    fs.mkdirSync(path.join(runDir, 'work'), { recursive: true });
    fs.writeFileSync(path.join(runDir, 'work', name), text);
  }
  const stored = over.score ?? scoreRun(data);
  const result: RunResult = {
    scenario: 'bakery',
    group: 'core',
    orchestrator: 'claude-haiku-5-5',
    run: 1,
    dir: 'bakery\\haiku-1',
    startedAt: '2026-10-31T10:00:00Z',
    timedOut: false,
    score: stored,
    outcome: data.outcome,
    finalAnswer: 'done',
    workers: [],
    userLog: data.userLog,
  };
  writeJson(path.join(root, 'results.json'), {
    meta: { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-haiku-5-5'], scenarios: ['bakery'], runsPerCell: 1, fake: false },
    groups: [],
    runs: [result],
  });
  if (over.milestoneEvents) {
    const m = { items: ['a', 'b', 'c'], done: [0], current: 1 };
    fs.writeFileSync(path.join(root, 'ws-events.jsonl'), [{ t: at(2), type: 'agent.updated', agent: { ...orchestrator, status: { ...orchestrator.status, milestones: m } } }, { t: at(3), type: 'hello' }].map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  return { root, data, result };
}
const at = (sec: number): string => new Date(Date.parse('2026-10-31T10:00:00Z') + sec * 1000).toISOString();

describe('--rescore', () => {
  it('parses one or several run folders', () => {
    expect(parseEvalArgs([], {}).rescore).toEqual([]);
    expect(parseEvalArgs(['--rescore', 'evals/.runs/a'], {}).rescore).toEqual(['evals/.runs/a']);
    expect(parseEvalArgs(['--rescore', 'a,b', '--rescore', 'c'], {}).rescore).toEqual(['a', 'b', 'c']);
  });

  it('rebuilds the run from its folder: agents, transcripts, inbox, user log, work files', () => {
    const { root, result, data } = storedBatch();
    const loaded = loadRunData(root, result);
    expect(loaded?.orchestrator.config.name).toBe('bakery-haiku-1');
    expect(loaded?.transcripts.o).toEqual(data.transcripts.o);
    expect(loaded?.inbox).toEqual(data.inbox);
    expect(loaded?.userLog).toEqual(data.userLog);
    expect(Object.keys(loaded?.files ?? {}).sort()).toEqual(['app.js', 'index.html', 'styles.css']);
    expect(loaded?.scenario.id).toBe('bakery');
    // scoring the rebuilt run gives the same verdicts as scoring the live data
    expect(scoreRun(loaded as RunData).criteria).toEqual(scoreRun(data).criteria);
  });

  it('a run without a stored score, or of an unknown scenario, cannot be rebuilt and is kept as it was', () => {
    const { root, result } = storedBatch();
    expect(loadRunData(root, { ...result, error: 'boom', score: null })).toBeNull();
    expect(loadRunData(root, { ...result, scenario: 'gone' })).toBeNull();
  });

  it('applies the CURRENT scoring: a stale stored verdict is replaced and the flip is listed with its reason', () => {
    // stored with the old rules: kept-working failed (harness bug H4); bakery now says "ask first", so it does not apply
    const real = scoreRun({ ...designRun(), scenario: scenarioById('bakery') as RunData['scenario'] });
    const stale: RunScore = {
      ...real,
      pass: false,
      criteria: [...real.criteria.filter((c) => c.id !== 'kept-working'), { id: 'kept-working', ok: false, detail: 'no work for the 9s until the answer' } as CriterionResult].sort((a, b) => a.id.localeCompare(b.id)),
    };
    const { root } = storedBatch({ score: stale });
    const out = rescoreBatch(root);
    const run = out.results[0] as RunResult;
    expect(run.score?.criteria.some((c) => c.id === 'kept-working')).toBe(false);
    expect(run.rescored).toMatchObject({ previousPass: false, flips: [{ criterion: 'kept-working', was: false, now: null }] });
    expect(run.score?.pass).toBe(true);
    const md = renderRescoredSummary(out);
    expect(md).toMatch(/## Verdicts that changed \(1 of 1 runs\)/);
    expect(md).toMatch(/### bakery \/ haiku \/ run 1: FAIL -> pass/);
    expect(md).toMatch(/kept-working: FAIL -> n\/a/);
  });

  it('writes results.rescored.json and summary.rescored.md next to the originals and leaves them untouched', () => {
    const { root } = storedBatch();
    const before = fs.readFileSync(path.join(root, 'results.json'), 'utf8');
    const { resultsFile, summaryFile } = rescoreAndWrite(root);
    expect(path.basename(resultsFile)).toBe('results.rescored.json');
    expect(path.basename(summaryFile)).toBe('summary.rescored.md');
    expect(fs.readFileSync(path.join(root, 'results.json'), 'utf8')).toBe(before);
    const written = JSON.parse(fs.readFileSync(resultsFile, 'utf8')) as { meta: { source: string }; groups: unknown[]; runs: RunResult[] };
    expect(written.runs).toHaveLength(1);
    expect(written.groups).toHaveLength(1);
    expect(written.meta.source).toBe(path.basename(root));
    expect(fs.readFileSync(summaryFile, 'utf8')).toMatch(/Rescored from/);
  });

  it('reads the milestone history from the batch websocket log when the run has no milestones.json', () => {
    const { root, result } = storedBatch({ milestoneEvents: true });
    const events = fs
      .readFileSync(path.join(root, 'ws-events.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    expect(loadRunData(root, result, events)?.milestoneHistory).toEqual([{ at: at(2), items: ['a', 'b', 'c'], done: [0] }]);
    fs.writeFileSync(path.join(root, 'bakery', 'haiku-1', 'milestones.json'), JSON.stringify([{ at: at(9), items: ['x', 'y', 'z'], done: [] }]));
    expect(loadRunData(root, result, events)?.milestoneHistory).toEqual([{ at: at(9), items: ['x', 'y', 'z'], done: [] }]);
  });

  it('flipsOf lists changed, added and dropped criteria only', () => {
    const mk = (...c: [string, boolean][]): RunScore => ({ pass: c.every(([, ok]) => ok), criteria: c.map(([id, ok]) => ({ id, ok, detail: `${id} detail` }) as CriterionResult), metrics: {} as never });
    const flips = flipsOf(mk(['asked', true], ['options', false], ['kept-working', false]), mk(['asked', true], ['options', true], ['finish', false]));
    expect(flips.map((f) => [f.criterion, f.was, f.now])).toEqual([
      ['options', false, true],
      ['kept-working', false, null],
      ['finish', null, false],
    ]);
    expect(flipsOf(null, mk(['asked', true]))).toEqual([{ criterion: 'asked', was: null, now: true, detail: 'asked detail' }]);
  });
});
