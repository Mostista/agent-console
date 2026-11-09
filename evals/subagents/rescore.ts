/**
 * `npm run eval:subagents -- --rescore <runDir>`: scores a stored run folder again with the CURRENT scoring code, without
 * running any agent. Everything scoring needs is on disk (transcripts, inbox, user log, work folder, outcome, the websocket
 * event log for the milestone history), so a scoring fix can be applied to old data.
 *
 * Writes results.rescored.json and summary.rescored.md next to the originals (which are never touched), with, per run, which
 * verdicts changed against the stored score.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSummary, InboxItem, TimelineEvent, TranscriptItem } from '@console/shared';
import { readWorkFiles } from './files.js';
import { DEFAULT_MIN_WORDS, labelWords, reassessRealContent } from './interactions-apps.js';
import { METRICS_VERSION, computeRunMetrics, type RunMetrics } from './metrics.js';
import { historyFromEvents } from './milestones.js';
import { aggregate, orchLabel, renderSummary, shortModel, type SummaryMeta } from './report.js';
import { withWorkerModel } from './plan.js';
import { scenarioById } from './registry.js';
import { scoreForControl } from './controls.js';
import { scorePlainRun } from './plain.js';
import { scoreRun } from './score.js';
import { CRITERION_CATEGORY, CRITERION_LABEL, type CriterionId, type MilestoneSnapshot, type OutcomeCheck, type RunData, type RunResult, type RunScore, type UserAction } from './types.js';

type Flip = NonNullable<RunResult['rescored']>['flips'][number];

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The run-folder name -> forward slashes (results.json was written on Windows with backslashes). */
const relDir = (dir: string): string => dir.replace(/\\/g, '/');

interface StoredTranscript {
  agent: AgentSummary;
  items: TranscriptItem[];
}

/** Lines of the batch's ws-events.jsonl, parsed once. */
function readEvents(batchDir: string): { t?: string; type?: string; agent?: AgentSummary }[] {
  const file = path.join(batchDir, 'ws-events.jsonl');
  if (!fs.existsSync(file)) return [];
  const out: { t?: string; type?: string; agent?: AgentSummary }[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line === '' || !line.includes('"agent.updated"')) continue;
    try {
      out.push(JSON.parse(line) as { t?: string; type?: string; agent?: AgentSummary });
    } catch {
      /* a torn last line */
    }
  }
  return out;
}

/**
 * The stored browser outcome judged by the current word rule for landing pages (the browser check is not run again): the stored word
 * count plus the alt / aria-label words of the stored index.html, against the scenario's minimum. Other outcomes pass through.
 */
function reassessOutcome(outcome: OutcomeCheck | null, minWords: number, indexHtml: string): OutcomeCheck | null {
  return outcome ? reassessRealContent(outcome, minWords, labelWords(indexHtml)) : outcome;
}

/** Rebuilds the RunData of one stored run from its folder. Null when the run has no stored score (it broke) or its scenario is gone. */
export function loadRunData(batchDir: string, result: RunResult, events: { t?: string; type?: string; agent?: AgentSummary }[] = []): RunData | null {
  const base = scenarioById(result.scenario);
  const scenario = base && result.workerModel ? withWorkerModel(base, result.workerModel) : base;
  if (!scenario || result.error !== undefined || result.score === null) return null;
  const dir = path.join(batchDir, ...relDir(result.dir).split('/'));
  const tdir = path.join(dir, 'transcripts');
  if (!fs.existsSync(tdir)) return null;
  const stored: StoredTranscript[] = fs
    .readdirSync(tdir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson<StoredTranscript>(path.join(tdir, f)))
    .filter((t): t is StoredTranscript => t !== null && t.agent !== undefined);
  const runName = `${result.scenario}-${shortModel(result.orchestrator)}-${result.run}`;
  const orchestrator = stored.find((t) => t.agent.config.name === runName)?.agent ?? stored.find((t) => !t.agent.config.spawnedBy && !/-peer\d+$/.test(t.agent.config.name))?.agent;
  if (!orchestrator) return null;
  const transcripts: Record<string, TranscriptItem[]> = {};
  for (const t of stored) transcripts[t.agent.config.id] = t.items;
  const subagents = stored.filter((t) => t.agent.config.spawnedBy === orchestrator.config.id).map((t) => t.agent);
  const peers = stored.filter((t) => /-peer\d+$/.test(t.agent.config.name) && !t.agent.config.spawnedBy).map((t) => t.agent);
  const files = readWorkFiles(path.join(dir, 'work'));
  const outcome = reassessOutcome(result.outcome ?? readJson<OutcomeCheck>(path.join(dir, 'outcome.json')), scenario.minWords ?? DEFAULT_MIN_WORDS, files['index.html'] ?? '');
  const milestoneHistory = readJson<MilestoneSnapshot[]>(path.join(dir, 'milestones.json')) ?? historyFromEvents(events, orchestrator.config.id);
  return {
    scenario,
    orchestrator,
    subagents,
    transcripts,
    outcome,
    wallMs: result.score.metrics.wallMs,
    timedOut: result.timedOut,
    inbox: readJson<InboxItem[]>(path.join(dir, 'inbox.json')) ?? [],
    userLog: readJson<UserAction[]>(path.join(dir, 'user-log.json')) ?? result.userLog ?? [],
    files,
    peers,
    milestoneHistory,
    timelines: readJson<Record<string, TimelineEvent[]>>(path.join(dir, 'timelines.json')) ?? undefined,
  };
}

/** Which criterion verdicts differ between the stored score and the new one (added and dropped criteria included). */
export function flipsOf(previous: RunScore | null, now: RunScore): Flip[] {
  const flips: Flip[] = [];
  const ids = new Set<CriterionId>([...(previous?.criteria ?? []).map((c) => c.id), ...now.criteria.map((c) => c.id)]);
  for (const id of ids) {
    const was = previous?.criteria.find((c) => c.id === id);
    const is = now.criteria.find((c) => c.id === id);
    if ((was?.ok ?? null) === (is?.ok ?? null)) continue;
    flips.push({ criterion: id, was: was?.ok ?? null, now: is?.ok ?? null, detail: (is ?? was)?.detail ?? '' });
  }
  return flips;
}

export interface RescoreOutput {
  meta: SummaryMeta & { rescoredAt: string; source: string };
  results: RunResult[];
  /** Runs that could not be rescored (kept with their stored score). */
  skipped: string[];
}

/** Rescores every run of a run folder in memory. */
export function rescoreBatch(batchDir: string): RescoreOutput {
  const original = readJson<{ meta: SummaryMeta; runs: RunResult[] }>(path.join(batchDir, 'results.json'));
  if (!original) throw new Error(`no results.json in ${batchDir}`);
  const events = readEvents(batchDir);
  const serverLog = readText(path.join(batchDir, 'server.log'));
  const results: RunResult[] = [];
  const skipped: string[] = [];
  for (const run of original.runs) {
    const data = loadRunData(batchDir, run, events);
    if (!data) {
      if (run.error === undefined) skipped.push(relDir(run.dir));
      results.push(run);
      continue;
    }
    const score = run.plain ? scorePlainRun(data) : (scoreForControl(run.minimal ? 'minimal' : run.solo ? 'solo' : null, data) ?? scoreRun(data));
    const runMetrics = computeRunMetrics(data, { serverLog, plain: run.plain === true || run.minimal === true });
    results.push({ ...run, score, runMetrics, rescored: { previousPass: run.score?.pass ?? null, flips: flipsOf(run.score, score) } });
  }
  return { meta: { ...original.meta, rescoredAt: new Date().toISOString(), source: path.basename(batchDir) }, results, skipped };
}

const verdictWord = (ok: boolean | null): string => (ok === null ? 'n/a' : ok ? 'pass' : 'FAIL');

/** summary.rescored.md: the normal summary plus the list of verdicts that changed. */
export function renderRescoredSummary(out: RescoreOutput): string {
  const changed = out.results.filter((r) => (r.rescored?.flips.length ?? 0) > 0);
  const lines: string[] = [];
  lines.push(`> Rescored from ${out.meta.source} at ${out.meta.rescoredAt} with the current scoring code; nothing was run again. The stored results.json and summary.md are unchanged.`, '');
  lines.push(`## Verdicts that changed (${changed.length} of ${out.results.length} runs)`, '');
  if (changed.length === 0) lines.push('None.', '');
  for (const r of changed) {
    const before = r.rescored?.previousPass === null ? '?' : r.rescored?.previousPass ? 'pass' : 'FAIL';
    lines.push(`### ${r.scenario} / ${orchLabel(r.orchestrator, r.plain)} / run ${r.run}: ${before} -> ${r.score?.pass ? 'pass' : 'FAIL'}`);
    for (const f of r.rescored?.flips ?? []) lines.push(`- [${CRITERION_CATEGORY[f.criterion]}] ${CRITERION_LABEL[f.criterion]}: ${verdictWord(f.was)} -> ${verdictWord(f.now)}: ${f.detail}`);
    lines.push('');
  }
  if (out.skipped.length > 0) lines.push(`Not rescored (kept the stored score): ${out.skipped.join(', ')}`, '');
  return `${renderSummary(out.results, out.meta)}\n${lines.join('\n')}`;
}

/** Rescores a run folder and writes results.rescored.json and summary.rescored.md into it. */
export function rescoreAndWrite(batchDir: string): { resultsFile: string; summaryFile: string; output: RescoreOutput } {
  const output = rescoreBatch(batchDir);
  const resultsFile = path.join(batchDir, 'results.rescored.json');
  const summaryFile = path.join(batchDir, 'summary.rescored.md');
  // The tracked metrics (docs/evals/metrics.md) of every rescored run, next to its run.json.
  for (const r of output.results) {
    if (r.runMetrics) fs.writeFileSync(path.join(batchDir, ...relDir(r.dir).split('/'), 'metrics.json'), JSON.stringify(r.runMetrics, null, 2));
  }
  fs.writeFileSync(resultsFile, JSON.stringify({ meta: output.meta, groups: aggregate(output.results), runs: output.results, skipped: output.skipped }, null, 2));
  fs.writeFileSync(summaryFile, renderRescoredSummary(output));
  return { resultsFile, summaryFile, output };
}

/** One stored run with its tracked metrics, for the scoreboard and for the previous-round brackets. */
export interface BatchRun {
  scenario: string;
  orchestrator: string;
  plain: boolean;
  run: number;
  dir: string;
  /** The stored verdict (null when the run broke). */
  pass: boolean | null;
  metrics: RunMetrics | null;
  /** The batch's folder name (a round's runs come from several). */
  batch: string;
}

/**
 * The runs of a stored run folder with their metrics: from the rescored results when `--rescore` was run, else results.json; the run's
 * own metrics.json when it has one of the current version, else computed now from the stored data (nothing is written).
 */
export function loadBatchMetrics(batchDir: string): BatchRun[] {
  const file = [path.join(batchDir, 'results.rescored.json'), path.join(batchDir, 'results.json')].find((f) => fs.existsSync(f));
  if (!file) throw new Error(`no results.json in ${batchDir}`);
  const stored = readJson<{ runs: RunResult[] }>(file);
  if (!stored) throw new Error(`cannot read ${file}`);
  const events = readEvents(batchDir);
  const serverLog = readText(path.join(batchDir, 'server.log'));
  const out: BatchRun[] = [];
  for (const run of stored.runs) {
    const dir = relDir(run.dir);
    let metrics: RunMetrics | null = run.runMetrics ?? readJson<RunMetrics>(path.join(batchDir, ...dir.split('/'), 'metrics.json'));
    if (metrics?.version !== METRICS_VERSION) {
      const data = loadRunData(batchDir, run, events);
      metrics = data ? computeRunMetrics(data, { serverLog, plain: run.plain === true }) : null;
    }
    out.push({ scenario: run.scenario, orchestrator: run.orchestrator, plain: run.plain === true, run: run.run, dir, pass: run.score?.pass ?? null, metrics, batch: path.basename(batchDir) });
  }
  return out;
}
