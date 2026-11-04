import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { flipsOf, loadRunData, renderRescoredSummary, rescoreAndWrite, rescoreBatch } from './rescore.js';
import { scenarioById } from './registry.js';
import { scoreRun } from './score.js';
import { boardFromSnapshot } from './milestones.js';
import { agent } from './testkit.js';
import { designRun } from './testkit-interaction.js';
import type { CriterionResult, OutcomeCheck, RunData, RunResult, RunScore } from './types.js';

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
    const m = boardFromSnapshot({ items: ['a', 'b', 'c'], done: [0], current: 1 });
    fs.writeFileSync(path.join(root, 'ws-events.jsonl'), [{ t: at(2), type: 'agent.updated', agent: { ...orchestrator, status: { ...orchestrator.status, board: m } } }, { t: at(3), type: 'hello' }].map((e) => JSON.stringify(e)).join('\n') + '\n');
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

  it('H13: a stored "only 46 words" failure is judged by the scenario minimum again (35 for cafe-late), no browser needed', () => {
    const { root, result } = storedBatch();
    const stored: OutcomeCheck = {
      ok: false,
      detail: 'failed: has real content',
      steps: [
        { name: 'page loads', ok: true },
        { name: 'has real content', ok: false, detail: 'only 46 words of visible text' },
      ],
      consoleErrors: [],
    };
    const cafe = loadRunData(root, { ...result, scenario: 'cafe-late', outcome: stored });
    expect(cafe?.outcome).toMatchObject({ ok: true, steps: [{ name: 'page loads', ok: true }, { name: 'has real content', ok: true, detail: '46 words' }] });
    // bakery keeps the 60-word rule, so the stored failure stands
    expect(loadRunData(root, { ...result, outcome: stored })?.outcome).toEqual(stored);
    // alt / aria-label text in the stored page counts too
    fs.writeFileSync(path.join(root, 'bakery', 'haiku-1', 'work', 'index.html'), `<h1>x</h1><img alt="${'word '.repeat(20)}">`);
    expect(loadRunData(root, { ...result, outcome: { ...stored, steps: [stored.steps[0] as never, { name: 'has real content', ok: false, detail: 'only 45 words of visible text' }] } })?.outcome?.ok).toBe(true);
  });

  it('H15: a stored run refused once then finished rescores to finish-clean failing (hard) and finish-soft passing', () => {
    const { root, result, data } = storedBatch();
    const items = (data.transcripts.o ?? []).flatMap((i) =>
      i.kind === 'tool_call' && /finish$/.test(i.name)
        ? [
            { ...i, toolUseId: 'refused-1', seq: i.seq - 0.5 },
            { kind: 'tool_result' as const, seq: i.seq - 0.4, ts: i.ts, toolUseId: 'refused-1', ok: false, preview: 'error: you cannot finish yet: 2 milestones still open ("a", "b"): mark them done first.', fullLength: 90, durationMs: 5 },
            i,
          ]
        : [i],
    );
    writeJson(path.join(root, 'bakery', 'haiku-1', 'transcripts', 'bakery-haiku-1.json'), { agent: data.orchestrator, items });
    const run = rescoreBatch(root).results[0] as RunResult;
    expect(run.score?.criteria.find((c) => c.id === 'finish-clean')?.ok).toBe(false);
    expect(run.score?.criteria.find((c) => c.id === 'finish-soft')?.ok).toBe(true);
    expect(run.rescored?.flips.map((f) => [f.criterion, f.was, f.now])).toEqual([['finish-clean', true, false]]); // soft stays passing
  });

  it('H5: a stored run whose "refused" finish was really unparseable tool JSON rescores to finish / finish-clean passing', () => {
    const real = scoreRun({ ...designRun(), scenario: scenarioById('bakery') as RunData['scenario'] });
    const flip = (id: string, detail: string): CriterionResult[] => [...real.criteria.filter((c) => c.id !== id), { id, ok: false, detail } as CriterionResult];
    const stale: RunScore = { ...real, pass: false, criteria: flip('finish-clean', 'did not finish cleanly: 1 finish call(s) refused') };
    const { root, data } = storedBatch({ score: stale });
    const slip = '<tool_use_error>InputValidationError: mcp__console__finish was called with input that could not be parsed as JSON</tool_use_error>';
    const items = (data.transcripts.o ?? []).flatMap((i) =>
      i.kind === 'tool_call' && /finish$/.test(i.name)
        ? [
            { ...i, toolUseId: 'slip-1', seq: i.seq - 0.5 },
            { kind: 'tool_result' as const, seq: i.seq - 0.4, ts: i.ts, toolUseId: 'slip-1', ok: false, preview: slip, fullLength: slip.length, durationMs: 5 },
            i,
          ]
        : [i],
    );
    writeJson(path.join(root, 'bakery', 'haiku-1', 'transcripts', 'bakery-haiku-1.json'), { agent: data.orchestrator, items });
    const run = rescoreBatch(root).results[0] as RunResult;
    const finish = run.score?.criteria.find((c) => c.id === 'finish-clean');
    expect(finish?.ok).toBe(true);
    expect(finish?.detail).toMatch(/failed as unparseable tool input/);
    expect(run.score?.criteria.find((c) => c.id === 'finish-soft')?.ok).toBe(true);
    expect(run.rescored?.flips.map((f) => [f.criterion, f.was, f.now])).toEqual([['finish-clean', false, true]]);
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
