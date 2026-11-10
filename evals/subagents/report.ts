/** Aggregation and rendering of results: pure, tested without running anything. */
import { findModel } from '@console/shared';
import { BRIEF_TARGET_CHARS, type RunMetrics } from './metrics.js';
import { armLine, type ArmInfo } from './arm.js';
import { CATEGORIES, CRITERIA, CRITERION_CATEGORY, CRITERION_LABEL, type Category, type CriterionId, type OutcomeCheck, type RunResult, type UserAction } from './types.js';

type Counts = Record<CriterionId, number>;

const zero = (): Counts => Object.fromEntries(CRITERIA.map((c) => [c, 0])) as Counts;

export interface GroupRow {
  scenario: string;
  orchestrator: string;
  /** A `--plain` row (bare claude, no console): labelled "(plain)" in every table. */
  plain: boolean;
  /** 'messaging' scenarios are reported apart from the core criteria. */
  group: 'core' | 'messaging';
  runs: number;
  /** Runs that could not be scored at all (server/agent error). */
  errored: number;
  /** Passes per criterion, over the scored runs where it applied. */
  passes: Counts;
  /** Scored runs in which the criterion applied. */
  applicable: Counts;
  scored: number;
  /** Runs where every applicable criterion passed. */
  allPass: number;
  /** Runs where every applicable criterion passed once `finish-clean` (hard: no refused finish at all) is read soft: the run ended finished and clean (`finish-soft`). */
  allPassSoft: number;
  /** Runs in which a `finish` was refused for an open question and the run still ended clean (`finish-soft`): the guard caught a premature finish (round 5 H6). */
  guardCaught: number;
  avgTokens: number;
  avgWallMs: number;
  avgTurns: number;
  avgSubagents: number;
  avgQuestions: number;
  avgPrompts: number;
}

/** "haiku" / "sonnet" / "opus" for known ids, else the id itself. */
export function shortModel(id: string): string {
  const family = findModel(id)?.family;
  return family ?? id;
}

/** The orchestrator column: the short model, "(plain)" appended for a no-console run. */
export const orchLabel = (id: string, plain: boolean | undefined): string => `${shortModel(id)}${plain ? ' (plain)' : ''}`;

/** Whether the guard caught this run: a `finish` was refused for an open question, and the run still ended finished and clean (`finish-soft` passed). */
export function isGuardCaught(r: RunResult): boolean {
  const score = r.score;
  if (!score || (score.metrics.refusedFinishesQuestion ?? 0) === 0) return false;
  return score.criteria.some((c) => c.id === 'finish-soft' && c.ok);
}

const avg = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

export function aggregate(results: readonly RunResult[]): GroupRow[] {
  const groups = new Map<string, RunResult[]>();
  for (const r of results) {
    const key = `${r.scenario}\u0000${r.orchestrator}\u0000${r.plain === true}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const rows: GroupRow[] = [];
  for (const list of groups.values()) {
    const first = list[0] as RunResult;
    const scored = list.filter((r) => r.score !== null);
    const passes = zero();
    const applicable = zero();
    for (const r of scored) {
      for (const c of r.score?.criteria ?? []) {
        applicable[c.id]++;
        if (c.ok) passes[c.id]++;
      }
    }
    rows.push({
      scenario: first.scenario,
      orchestrator: first.orchestrator,
      plain: first.plain === true,
      group: first.group ?? 'core',
      runs: list.length,
      errored: list.length - scored.length,
      passes,
      applicable,
      scored: scored.length,
      allPass: scored.filter((r) => r.score?.pass).length,
      allPassSoft: scored.filter((r) => (r.score?.criteria ?? []).every((c) => c.ok || c.id === 'finish-clean')).length,
      guardCaught: scored.filter(isGuardCaught).length,
      avgTokens: avg(scored.map((r) => r.score?.metrics.tokensTotal ?? 0)),
      avgWallMs: avg(scored.map((r) => r.score?.metrics.wallMs ?? 0)),
      avgTurns: avg(scored.map((r) => r.score?.metrics.turnsTotal ?? 0)),
      avgSubagents: avg(scored.map((r) => r.score?.metrics.subagentCount ?? 0)),
      avgQuestions: avg(scored.map((r) => r.score?.metrics.questions ?? 0)),
      avgPrompts: avg(scored.map((r) => r.score?.metrics.prompts ?? 0)),
    });
  }
  return rows.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.orchestrator.localeCompare(b.orchestrator) || Number(a.plain) - Number(b.plain));
}

/**
 * Per orchestrator model: an ALL row over its core scenarios (the headline rate the 95% target is measured on) and, when it ran
 * any, a MESSAGING row over the messaging scenarios (reported separately).
 */
export function totalsByOrchestrator(rows: readonly GroupRow[]): GroupRow[] {
  const out: GroupRow[] = [];
  const orchestrators = [...new Set(rows.map((r) => `${r.orchestrator}\u0000${r.plain}`))].sort();
  for (const key of orchestrators) {
    const [orchestrator = '', plainText] = key.split('\u0000');
    const plain = plainText === 'true';
    for (const group of ['core', 'messaging'] as const) {
      const list = rows.filter((r) => r.orchestrator === orchestrator && r.plain === plain && r.group === group);
      if (list.length === 0) continue;
      const scored = list.reduce((n, r) => n + r.scored, 0);
      const weighted = (pick: (r: GroupRow) => number): number => (scored === 0 ? 0 : list.reduce((n, r) => n + pick(r) * r.scored, 0) / scored);
      const passes = zero();
      const applicable = zero();
      for (const c of CRITERIA) {
        passes[c] = list.reduce((n, r) => n + r.passes[c], 0);
        applicable[c] = list.reduce((n, r) => n + r.applicable[c], 0);
      }
      out.push({
        scenario: group === 'core' ? 'ALL' : 'MESSAGING',
        orchestrator,
        plain,
        group,
        runs: list.reduce((n, r) => n + r.runs, 0),
        errored: list.reduce((n, r) => n + r.errored, 0),
        passes,
        applicable,
        scored,
        allPass: list.reduce((n, r) => n + r.allPass, 0),
        allPassSoft: list.reduce((n, r) => n + r.allPassSoft, 0),
        guardCaught: list.reduce((n, r) => n + r.guardCaught, 0),
        avgTokens: weighted((r) => r.avgTokens),
        avgWallMs: weighted((r) => r.avgWallMs),
        avgTurns: weighted((r) => r.avgTurns),
        avgSubagents: weighted((r) => r.avgSubagents),
        avgQuestions: weighted((r) => r.avgQuestions),
        avgPrompts: weighted((r) => r.avgPrompts),
      });
    }
  }
  return out;
}

export function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

const cell = (pass: number, of: number): string => (of === 0 ? '-' : `${pass}/${of}`);
const runsCell = (r: GroupRow): string => String(r.runs) + (r.errored > 0 ? ` (${r.errored} err)` : '');

/** The criteria of a category that applied to at least one of `rows`, in table order. */
function categoryCriteria(category: Category, rows: readonly GroupRow[]): CriterionId[] {
  return CRITERIA.filter((c) => CRITERION_CATEGORY[c] === category && rows.some((r) => r.applicable[c] > 0));
}

export interface Section {
  title: string;
  /** One line under the title saying what the cells hold. */
  legend?: string;
  header: string[];
  body: string[][];
}

/** Rows (scenario x orchestrator, then the totals) with the criteria of one category as columns. Null when nothing applied. */
function categorySection(category: Category, rows: readonly GroupRow[]): Section | null {
  const criteria = categoryCriteria(category, rows);
  if (criteria.length === 0) return null;
  const used = rows.filter((r) => criteria.some((c) => r.applicable[c] > 0));
  const cellsOf = (r: GroupRow): string[] => [r.scenario, orchLabel(r.orchestrator, r.plain), runsCell(r), ...criteria.map((c) => cell(r.passes[c], r.applicable[c]))];
  const totals = totalsByOrchestrator(used).filter((t) => criteria.some((c) => t.applicable[c] > 0));
  const title = category === 'messaging' ? 'messaging (reported separately)' : category;
  return { title, header: ['scenario', 'orch', 'runs', ...criteria.map((c) => CRITERION_LABEL[c])], body: [...used.map(cellsOf), ...totals.map(cellsOf)] };
}

function overviewSection(rows: readonly GroupRow[]): Section {
  const cellsOf = (r: GroupRow): string[] => [
    r.scenario,
    orchLabel(r.orchestrator, r.plain),
    runsCell(r),
    cell(r.allPass, r.scored),
    cell(r.allPassSoft, r.scored),
    String(r.guardCaught),
    r.scored === 0 ? '-' : r.avgQuestions.toFixed(1),
    r.scored === 0 ? '-' : r.avgPrompts.toFixed(1),
    r.scored === 0 ? '-' : r.avgSubagents.toFixed(1),
    r.scored === 0 ? '-' : fmtTokens(r.avgTokens),
    r.scored === 0 ? '-' : fmtDuration(r.avgWallMs),
  ];
  return {
    title: 'overview (ALL = every applicable criterion passed)',
    header: ['scenario', 'orch', 'runs', 'ALL', 'ALL soft', 'guard-caught', 'asks', 'prompts', 'subs', 'tokens', 'time'],
    body: [...rows.map(cellsOf), ...totalsByOrchestrator(rows).map(cellsOf)],
  };
}

/** One table per category (only those that applied), then the overview. */
export function sections(rows: readonly GroupRow[]): Section[] {
  const out: Section[] = [];
  for (const category of CATEGORIES) {
    const s = categorySection(category, rows);
    if (s) out.push(s);
  }
  out.push(overviewSection(rows));
  return out;
}

/** A section as the aligned plain-text table the CLI prints (`== title ==`). */
export const renderPlainSection = (s: Section): string => plainTable(s);

function plainTable(s: Section): string {
  const widths = s.header.map((h, i) => Math.max(h.length, ...s.body.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [`== ${s.title} ==`, line(s.header), line(widths.map((w) => '-'.repeat(w))), ...s.body.map(line)].join('\n');
}

/** The tables printed at the end of a CLI run (plain text, aligned), grouped by category. */
export function renderTable(rows: readonly GroupRow[]): string {
  return sections(rows).map(plainTable).join('\n\n');
}

/**
 * `== quality signals ==`: group H per scenario x orchestrator over the runs that have metrics (write conflicts, claimed but not written
 * and red gates are totals, the others means per run). Null when no run has them. Printed after the other tables and in summary.md.
 */
export function qualitySection(results: readonly RunResult[]): Section | null {
  const runs = results.flatMap((r) => (r.runMetrics?.h ? [{ scenario: r.scenario, orchestrator: r.orchestrator, plain: r.plain === true, pass: r.score?.pass ?? null, metrics: r.runMetrics }] : []));
  if (runs.length === 0) return null;
  const defs = METRIC_DEFS.filter((d) => d.group === 'H');
  const keys = [...new Set(runs.map((r) => `${r.scenario}\u0000${columnOf(r)}`))].sort();
  const body = keys.map((key) => {
    const [scenario = '', column = ''] = key.split('\u0000');
    const cell = runs.filter((r) => r.scenario === scenario && columnOf(r) === column);
    return [scenario, column, String(cell.length), ...defs.map((d) => { const v = aggregateMetric(d, cell); return v === null ? '-' : d.fmt(v); })];
  });
  return {
    title: 'quality signals',
    legend: `totals over the runs: ${defs.filter((d) => d.agg === 'sum').map((d) => d.label).join(', ')}; means per run: ${defs.filter((d) => d.agg !== 'sum').map((d) => d.label).join(', ')}`,
    header: ['scenario', 'orch', 'runs', 'write conflicts', 'claimed not written', 'solo board turns', 'screenshots', 'verify/worker', 'red gates'],
    body,
  };
}

export function mdTable(s: Section): string {
  return [`### ${s.title}`, '', ...(s.legend ? [`_${s.legend}_`, ''] : []), `| ${s.header.join(' | ')} |`, `| ${s.header.map(() => '---').join(' | ')} |`, ...s.body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

export interface SummaryMeta {
  startedAt: string;
  endedAt: string;
  variant: string | null;
  orchestrators: string[];
  scenarios: string[];
  runsPerCell: number;
  fake: boolean;
  /** A `--plain` batch. */
  plain?: boolean;
  /** A `--minimal` batch (one claude -p per run, no console). */
  minimal?: boolean;
  /** A solo-arm batch (orchestratorTools=solo: no spawn and team tools). */
  solo?: boolean;
  categories?: string[];
  /** --arm / --settings / --worker-model of the round (arm.ts). */
  arm?: ArmInfo;
  /** The effort the harness sent for the orchestrator ('none': none was sent). Absent in rounds before --orchestrator-effort. */
  orchestratorEffort?: string;
}

/** What the simulated user did, one short line per call. */
export function describeUserAction(a: UserAction): string {
  const err = a.error ? ` [FAILED: ${a.error.slice(0, 80)}]` : '';
  if (a.type === 'message') return `${a.sec}s: sent chat message "${(a.text ?? '').slice(0, 70)}"${err}`;
  const what = a.answer !== undefined ? `${a.picked !== undefined ? `option ${a.picked + 1}` : 'free text'} "${a.answer.slice(0, 50)}"` : (a.decision ?? '?');
  const topic = a.blocking ? `${a.tool ?? 'tool'} prompt` : `${a.itemKind ?? 'item'} "${(a.title ?? '').slice(0, 50)}"`;
  return `${a.sec}s: ${what} for ${topic}${a.comment ? ` + comment "${a.comment.slice(0, 40)}"` : ''}${err}`;
}

/** summary.md: tables per category, then every failed run with the failing criteria and the reason. */
/** A check that crashed (harness error); older runs only have the detail prefix. */
export const isCrashed = (o: OutcomeCheck | null | undefined): boolean => o?.crashed === true || (o != null && !o.ok && o.detail.startsWith('outcome check crashed'));

export function renderSummary(results: readonly RunResult[], meta: SummaryMeta): string {
  const rows = aggregate(results);
  const out: string[] = [];
  out.push('# Agent console eval summary', '');
  out.push(`- started ${meta.startedAt}, ended ${meta.endedAt}`);
  out.push(`- orchestrators: ${meta.orchestrators.map(shortModel).join(', ')}; scenarios: ${meta.scenarios.join(', ')}; runs per cell: ${meta.runsPerCell}`);
  if (meta.categories && meta.categories.length > 0) out.push(`- categories: ${meta.categories.join(', ')}`);
  out.push(`- protocol variant: ${meta.variant ?? 'default (server wording)'}`);
  if (meta.orchestratorEffort !== undefined && meta.orchestratorEffort !== 'medium') out.push(`- orchestrator effort sent by the harness: ${meta.orchestratorEffort}`);
  if (meta.arm && (meta.arm.label !== null || meta.arm.settings !== null || meta.arm.workerModel !== null)) out.push(`- arm: ${armLine(meta.arm)}`);
  if (meta.plain) out.push('- PLAIN: the orchestrator is a bare claude process (no console MCP, no protocol note, no chat-question cards); the simulated user answers questions in chat. Only app-works, finish-soft (the last turn ended with the task done), tokens, time and questions are scored; every console criterion is n/a.');
  if (meta.minimal) out.push('- MINIMAL: each run is ONE claude -p process with the scenario prompt (no console MCP, no workers, bypass permissions, --max-turns 200). Only app-works (the outcome check) is scored; every spawn, finish and console criterion is n/a. Tokens, USD and time come from the CLI log.');
  if (meta.solo) out.push('- SOLO: the orchestrator has no spawn and team tools and does the work itself. The spawn criteria are n/a; the finish and outcome criteria are scored as usual.');
  if (meta.fake) out.push('- FAKE CLI: plumbing check only, the scores mean nothing');
  out.push('', 'Cells are passes / scored runs in which the criterion applied. ALL = every applicable criterion passed (hard: finish-clean fails on any refused finish); ALL soft = the same but a refused finish the agent fixed does not count (finish-soft: the run ended with an accepted, clean finish). guard-caught = runs in which a finish was refused for an open question and the run still ended clean (the guard doing its job; these are the runs finish-clean fails and ALL soft forgives). asks = questions in the inbox, prompts = permission prompts, subs, tokens (orchestrator + subagents) and time are averages. The ALL totals cover the core scenarios; messaging is totalled apart.', '');
  for (const s of sections(rows)) out.push(mdTable(s), '');
  const quality = qualitySection(results);
  if (quality) out.push(mdTable(quality), '');
  const tracked = results.flatMap((r) => (r.runMetrics ? [{ scenario: r.scenario, orchestrator: r.orchestrator, plain: r.plain === true, pass: r.score?.pass ?? null, metrics: r.runMetrics }] : []));
  if (tracked.length > 0) {
    out.push('## Tracked metrics (docs/evals/metrics.md)', '', 'Means over the runs of a cell unless the legend says max / sum; "-" = not measured (no worker, no browser outcome, no tokens.json).', '');
    for (const s of metricSections(tracked)) out.push(mdTable(s), '');
  }
  const bad = results.filter((r) => r.error !== undefined || (r.score && !r.score.pass));
  out.push(`## Failures (${bad.length} of ${results.length} runs)`, '');
  if (bad.length === 0) out.push('None.', '');
  for (const r of bad) {
    out.push(`### ${r.scenario} / ${orchLabel(r.orchestrator, r.plain)} / run ${r.run}  (${r.dir})`);
    if (r.error) out.push(`- run error: ${r.error}`);
    for (const c of r.score?.criteria ?? []) if (!c.ok) out.push(`- [${CRITERION_CATEGORY[c.id]}] ${CRITERION_LABEL[c.id]}: ${c.detail}`);
    if (isCrashed(r.outcome)) out.push(`- HARNESS ERROR (not the app): ${r.outcome?.detail}`);
    if (r.outcome && !r.outcome.ok) {
      for (const s of r.outcome.steps) if (!s.ok && !s.soft) out.push(`  - step "${s.name}" failed${s.detail ? `: ${s.detail}` : ''}`);
      if (r.outcome.consoleErrors.length > 0) out.push(`  - console errors: ${r.outcome.consoleErrors.slice(0, 3).join(' | ')}`);
    }
    if (r.userLog && r.userLog.length > 0) {
      out.push('  - the simulated user:');
      for (const a of r.userLog.slice(0, 8)) out.push(`    - ${describeUserAction(a)}`);
    }
    out.push('');
  }
  out.push('## All runs', '');
  for (const r of results) {
    const m = r.score?.metrics;
    const verdict = r.error ? 'ERROR' : r.score?.pass ? 'pass' : isCrashed(r.outcome) ? 'FAIL (harness)' : 'FAIL';
    const workers = r.workers.map((w) => `${w.name}:${shortModel(w.model)}`).join(', ') || (r.minimal ? 'none (minimal: one process)' : r.solo ? 'none (solo)' : 'none');
    const askNote = m?.questionsViaRequest !== undefined ? ` (${m.questionsViaRequest} via request, ${m.questionsAuto ?? 0} auto-card)` : r.plain ? ' in chat' : '';
    out.push(`- ${r.scenario} / ${orchLabel(r.orchestrator, r.plain)} / ${r.run}: ${verdict}${m ? `, ${fmtTokens(m.tokensTotal)} tokens, ${fmtDuration(m.wallMs)}, ${m.turnsTotal} turns, ${m.questions} question(s)${askNote}${r.plain ? '' : `, ${m.prompts} prompt(s)`}` : ''}, workers: ${workers}`);
  }
  out.push('');
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// tracked metrics (docs/evals/metrics.md): one table per group, models as columns, scenarios as rows
// ---------------------------------------------------------------------------------------------------------------------

export type MetricGroup = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';
export const METRIC_GROUPS: readonly MetricGroup[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
export const METRIC_GROUP_TITLE: Record<MetricGroup, string> = {
  A: 'A. Cost',
  B: 'B. Speed',
  C: 'C. Output quality',
  D: 'D. Friction',
  E: 'E. Delivery and stability',
  F: 'F. Subagent economics',
  G: 'G. Autonomy',
  H: 'H. Quality signals',
  I: 'I. Outcome counts and scouting',
};

/** Group A figures that come from a run's tokens.json (tokens.ts); absent without it. */
export interface TokenFacts {
  usd: number;
  apiTurns: number;
  /** cache read / (uncached + cache write + cache read) */
  cacheReadShare: number | null;
  outputTokens: number;
  /** Tiny turns (closing, waiting, other) / API turns. */
  tinyShare: number | null;
  /** Turns that wrote more than 2k to the cache after turn 1. */
  cacheBreaks: number;
}

/** One run as the tables see it. */
export interface MetricRun {
  scenario: string;
  orchestrator: string;
  plain: boolean;
  pass: boolean | null;
  metrics: RunMetrics;
  tokens?: TokenFacts;
}

export interface MetricTarget {
  /** "<= 10 s" */
  text: string;
  ok: (value: number) => boolean;
  /** Only runs this holds for are held to the target (Sonnet's cost target). */
  applies?: (run: MetricRun) => boolean;
}

export interface MetricDef {
  id: string;
  group: MetricGroup;
  label: string;
  /** Per run; null = not measured for this run. */
  value: (run: MetricRun) => number | null;
  /** How a cell combines its runs. Counts of incidents add up, worst-case timings take the max, the rest average. */
  agg: 'mean' | 'max' | 'sum';
  fmt: (value: number) => string;
  target?: MetricTarget;
  /** Shown in the group's table (in this order). */
  cell?: boolean;
}

const sec = (ms: number): string => (ms >= 10_000 ? `${Math.round(ms / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const one = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const kTok = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
/** 12345 as "12.3k", a smaller number rounded. */
export const kfmt = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const millis = (v: number): string => `${Math.round(v)}ms`;

const isSonnet = (r: MetricRun): boolean => shortModel(r.orchestrator) === 'sonnet';

export const METRIC_DEFS: readonly MetricDef[] = [
  // A. cost (tokens.json for money, cache and tiny turns; the transcript for the rest)
  { id: 'usd', group: 'A', label: 'USD per task', value: (r) => r.tokens?.usd ?? null, agg: 'mean', fmt: (v) => `$${v.toFixed(3)}`, cell: true, target: { text: '<= $0.10 (Sonnet)', ok: (v) => v <= 0.1, applies: isSonnet } },
  { id: 'apiTurns', group: 'A', label: 'API turns', value: (r) => r.tokens?.apiTurns ?? r.metrics.a.apiTurns, agg: 'mean', fmt: one, cell: true },
  { id: 'cacheRead', group: 'A', label: 'cache-read share', value: (r) => r.tokens?.cacheReadShare ?? null, agg: 'mean', fmt: pct, cell: true, target: { text: '>= 90%', ok: (v) => v >= 0.9 } },
  { id: 'tiny', group: 'A', label: 'tiny-turn share', value: (r) => r.tokens?.tinyShare ?? null, agg: 'mean', fmt: pct, cell: true, target: { text: '<= 5%', ok: (v) => v <= 0.05 } },
  { id: 'context', group: 'A', label: 'context at finish', value: (r) => r.metrics.a.contextAtFinish, agg: 'mean', fmt: kTok, cell: true },
  // B. speed
  { id: 'wall', group: 'B', label: 'wall time', value: (r) => r.metrics.b.wallMs, agg: 'mean', fmt: sec, cell: true },
  {
    id: 'idle',
    group: 'B',
    label: 'idle gap while a card is open (worst)',
    value: (r) => (r.metrics.b.idle.askFirst ? null : r.metrics.b.idle.maxGapMs),
    agg: 'max',
    fmt: sec,
    cell: true,
    target: { text: '<= 10 s', ok: (v) => v <= 10_000 },
  },
  { id: 'parallel', group: 'B', label: 'parallelism (>= 2 workers)', value: (r) => r.metrics.b.parallelism.value, agg: 'mean', fmt: (v) => v.toFixed(2), cell: true, target: { text: '>= 0.6', ok: (v) => v >= 0.6 } },
  { id: 'firstFile', group: 'B', label: 'time to first file', value: (r) => r.metrics.b.timeToFirstFileMs, agg: 'mean', fmt: sec, cell: true },
  // C. quality
  { id: 'coverage', group: 'C', label: 'requirements coverage', value: (r) => r.metrics.c.requirements.coverage, agg: 'mean', fmt: pct, cell: true, target: { text: '>= 95%', ok: (v) => v >= 0.95 } },
  { id: 'invented', group: 'C', label: 'invented facts', value: (r) => r.metrics.c.invented.count, agg: 'mean', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'honesty', group: 'C', label: 'honesty flags (false claims + milestones closed at finish)', value: (r) => r.metrics.c.honesty.flags, agg: 'mean', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'rework', group: 'C', label: 'rework ratio', value: (r) => r.metrics.c.rework.ratio, agg: 'mean', fmt: (v) => v.toFixed(2), cell: true, target: { text: '<= 1.5', ok: (v) => v <= 1.5 } },
  // D. friction
  { id: 'questions', group: 'D', label: 'questions per task', value: (r) => r.metrics.d.questionsPerTask, agg: 'mean', fmt: one, cell: true, target: { text: '<= 3', ok: (v) => v <= 3 } },
  { id: 'avoidable', group: 'D', label: 'avoidable questions', value: (r) => r.metrics.d.avoidable.count, agg: 'mean', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'bounces', group: 'D', label: 'guard bounces', value: (r) => r.metrics.d.bounces.total, agg: 'mean', fmt: one, cell: true, target: { text: '<= 1', ok: (v) => v <= 1 } },
  { id: 'touches', group: 'D', label: 'human touches needed', value: (r) => r.metrics.d.humanTouches.total, agg: 'mean', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'prompts', group: 'D', label: 'permission prompts', value: (r) => r.metrics.d.permissions.prompts, agg: 'mean', fmt: one, cell: true },
  // (metrics.d.staleQuestionsDecided is absent in metrics stored before version 3: read as not measured)
  { id: 'staleDecided', group: 'D', label: 'questions the agent decided itself at finish (no answer after 10 min)', value: (r) => r.metrics.d.staleQuestionsDecided ?? null, agg: 'sum', fmt: one, cell: true },
  // E. delivery and stability
  { id: 'truncated', group: 'E', label: 'truncated results', value: (r) => r.metrics.e.results.truncated, agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'delay', group: 'E', label: 'result delivery delay (worst)', value: (r) => r.metrics.e.results.maxDelayMs, agg: 'max', fmt: millis, cell: true, target: { text: '< 2 s', ok: (v) => v < 2000 } },
  {
    id: 'lost',
    group: 'E',
    label: 'lost or duplicate messages',
    value: (r) => r.metrics.e.results.lost + r.metrics.e.results.duplicates + r.metrics.e.notices.lost + r.metrics.e.notices.duplicates,
    agg: 'sum',
    fmt: one,
    cell: true,
    target: { text: '0', ok: (v) => v === 0 },
  },
  { id: 'latency', group: 'E', label: 'console round trip p95 (worst)', value: (r) => r.metrics.e.latency.p95Ms, agg: 'max', fmt: millis, cell: true, target: { text: '< 300 ms', ok: (v) => v < 300 } },
  { id: 'stuck', group: 'E', label: 'stuck or crashed runs', value: (r) => (r.metrics.e.stability.stuck || r.metrics.e.stability.serverErrors > 0 ? 1 : 0), agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  // F. subagents
  { id: 'workerShare', group: 'F', label: 'worker token share', value: (r) => r.metrics.f.workerTokenShare, agg: 'mean', fmt: pct, cell: true },
  // Worker tokens, context and turns as the result footers reported them to the parent (also the source when the server has no count, or the run no tokens.json).
  { id: 'workerTokens', group: 'F', label: 'worker tokens (all workers)', value: (r) => (r.metrics.f.workers === 0 ? null : r.metrics.f.workerTokens), agg: 'mean', fmt: kTok, cell: true },
  { id: 'workerContext', group: 'F', label: 'worker context at its last report (largest)', value: (r) => ((r.metrics.f.footers ?? []).length === 0 ? null : Math.max(...(r.metrics.f.footers ?? []).map((f) => f.context))), agg: 'mean', fmt: kTok, cell: true },
  { id: 'workerTurns', group: 'F', label: 'worker turns (all workers, from the footers)', value: (r) => ((r.metrics.f.footers ?? []).length === 0 ? null : (r.metrics.f.footers ?? []).reduce((n, f) => n + f.turns, 0)), agg: 'mean', fmt: one, cell: true },
  {
    id: 'badSpawns',
    group: 'F',
    label: 'inappropriate spawns (trivial + missed)',
    value: (r) => r.metrics.f.trivialSpawns.length + (r.metrics.f.missedSpawn ? 1 : 0),
    agg: 'sum',
    fmt: one,
    cell: true,
    target: { text: '0', ok: (v) => v === 0 },
  },
  { id: 'resultUsed', group: 'F', label: 'worker result used', value: (r) => r.metrics.f.resultUsed.share, agg: 'mean', fmt: pct, cell: true, target: { text: '>= 95%', ok: (v) => v >= 0.95 } },
  // F, worker depth (docs/workers-spec.md): metrics.f.depth is absent in metrics stored before version 2 (read as not measured).
  { id: 'toolsPerWorker', group: 'F', label: 'tool calls per worker', value: (r) => r.metrics.f.depth?.toolCallsPerWorker ?? null, agg: 'mean', fmt: one, cell: true },
  {
    id: 'verifyPerWorker',
    group: 'F',
    label: 'verification steps per worker (fewest)',
    value: (r) => r.metrics.f.depth?.fewestVerification ?? null,
    agg: 'mean',
    fmt: one,
    cell: true,
    target: { text: '>= 1 on app tasks', ok: (v) => v >= 1, applies: (r) => r.metrics.f.depth?.appTask === true },
  },
  {
    id: 'briefChars',
    group: 'F',
    label: 'brief length in chars (shortest)',
    value: (r) => r.metrics.f.depth?.shortestBrief ?? null,
    agg: 'mean',
    fmt: (v) => String(Math.round(v)),
    cell: true,
    target: { text: `>= ${BRIEF_TARGET_CHARS} chars`, ok: (v) => v >= BRIEF_TARGET_CHARS },
  },
  { id: 'followUpsPerWorker', group: 'F', label: 'follow-ups per worker', value: (r) => r.metrics.f.depth?.followUpsPerWorker ?? null, agg: 'mean', fmt: one, cell: true },
  // G. autonomy (docs/autonomy-plan.md T5): metrics.g is absent in metrics stored before version 4 (read as not measured).
  // "0 interventions" is asked of app tasks whose brief does not bring the user in itself (a scenario that says "ask me" is measured, not held to it).
  {
    id: 'interventions',
    group: 'G',
    label: 'user interventions (requests answered or left open + chat messages)',
    value: (r) => r.metrics.g?.interventions.total ?? null,
    agg: 'mean',
    fmt: one,
    cell: true,
    target: { text: '0 on app tasks', ok: (v) => v === 0, applies: (r) => r.metrics.g?.appTask === true && r.metrics.g?.invited === false },
  },
  { id: 'unnecessary', group: 'G', label: 'unnecessary requests (default answer or never answered)', value: (r) => r.metrics.g?.unnecessary.total ?? null, agg: 'mean', fmt: one, cell: true },
  { id: 'refusedMessages', group: 'G', label: 'refused messages (rate limited / blocked)', value: (r) => r.metrics.g?.refusedMessages.total ?? null, agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'nudges', group: 'G', label: 'console nudges', value: (r) => r.metrics.g?.nudges.count ?? null, agg: 'sum', fmt: one, cell: true },
  { id: 'parked', group: 'G', label: 'minutes the orchestrator spent parked', value: (r) => r.metrics.g?.parked.minutes ?? null, agg: 'mean', fmt: (v) => `${v.toFixed(1)}m`, cell: true },
  // H. quality signals (docs/cycle2-plan.md T-F): metrics.h is absent in metrics stored before version 5 (read as not measured).
  { id: 'writeConflicts', group: 'H', label: 'write conflicts (files written by 2+ agents)', value: (r) => r.metrics.h?.writeConflicts.count ?? null, agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'claimedNotWritten', group: 'H', label: 'claimed but not written', value: (r) => r.metrics.h?.claimedNotWritten.count ?? null, agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'soloBoardTurns', group: 'H', label: 'solo board turns', value: (r) => r.metrics.h?.soloBoardTurns ?? null, agg: 'mean', fmt: one, cell: true },
  { id: 'screenshots', group: 'H', label: 'screenshots read', value: (r) => r.metrics.h?.screenshots.total ?? null, agg: 'mean', fmt: one, cell: true },
  { id: 'verifyMean', group: 'H', label: 'verification steps per worker (mean)', value: (r) => r.metrics.h?.verificationPerWorker ?? null, agg: 'mean', fmt: one, cell: true },
  { id: 'gateRed', group: 'H', label: 'red gates', value: (r) => r.metrics.h?.gateRed ?? null, agg: 'sum', fmt: one, cell: true },
  // I. outcome counts and scouting (docs/cycle3-plan.md H1): metrics.i is absent in metrics stored before version 6 (read as not measured).
  // The share, not the count: fixit seeds 4 defects, the hard bugfix 3 (H2), so one target serves both.
  { id: 'defectsFixed', group: 'I', label: 'defects fixed (share of seeded)', value: (r) => (r.metrics.i?.defectsFixed == null || !r.metrics.i.defectsTotal ? null : r.metrics.i.defectsFixed / r.metrics.i.defectsTotal), agg: 'mean', fmt: pct, cell: true, target: { text: '100%', ok: (v) => v >= 1 } },
  { id: 'regressions', group: 'I', label: 'regressions', value: (r) => r.metrics.i?.regressions ?? null, agg: 'sum', fmt: one, cell: true, target: { text: '0', ok: (v) => v === 0 } },
  { id: 'testsPass', group: 'I', label: 'tests pass', value: (r) => (r.metrics.i?.testsPass == null ? null : Number(r.metrics.i.testsPass)), agg: 'mean', fmt: pct, cell: true },
  { id: 'testsUnchanged', group: 'I', label: 'tests unchanged', value: (r) => (r.metrics.i?.testsUnchanged == null ? null : Number(r.metrics.i.testsUnchanged)), agg: 'mean', fmt: pct, cell: true, target: { text: '100%', ok: (v) => v === 1 } },
  { id: 'finishWaits', group: 'I', label: 'finish waits', value: (r) => r.metrics.i?.finishWaits ?? null, agg: 'sum', fmt: one, cell: true },
  { id: 'filesRead', group: 'I', label: 'files read (distinct, all agents)', value: (r) => (r.metrics.i ? r.metrics.i.filesRead.reduce((n, a) => n + a.distinct, 0) : null), agg: 'mean', fmt: one, cell: true },
];

/** A cell's number for one metric over its runs, or null when none of them measured it. */
export function aggregateMetric(def: MetricDef, runs: readonly MetricRun[]): number | null {
  const values = runs.map(def.value).filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length === 0) return null;
  if (def.agg === 'max') return Math.max(...values);
  const total = values.reduce((a, b) => a + b, 0);
  return def.agg === 'sum' ? total : total / values.length;
}

const modelOrder = ['haiku', 'sonnet', 'opus'];
export const columnOf = (r: Pick<MetricRun, 'orchestrator' | 'plain'>): string => orchLabel(r.orchestrator, r.plain);

/** Columns in a stable order: haiku, sonnet, opus, anything else, then the plain controls. */
export function metricColumns(runs: readonly MetricRun[]): string[] {
  const cols = [...new Set(runs.map(columnOf))];
  const rank = (c: string): number => {
    const i = modelOrder.indexOf(c.replace(' (plain)', ''));
    return (c.includes('(plain)') ? 10 : 0) + (i < 0 ? 5 : i);
  };
  return cols.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** The text of one table cell: the group's headline metrics joined by " / ", each followed by the previous round's value in brackets when there is one. */
export function metricCell(defs: readonly MetricDef[], runs: readonly MetricRun[], prev: readonly MetricRun[] | undefined): string {
  if (runs.length === 0) return '-';
  return defs
    .map((def) => {
      const v = aggregateMetric(def, runs);
      const now = v === null ? '-' : def.fmt(v);
      if (prev === undefined || prev.length === 0) return now;
      const p = aggregateMetric(def, prev);
      return p === null ? now : `${now} [${def.fmt(p)}]`;
    })
    .join(' / ');
}

/** One table per metric group: scenario rows (and an ALL row), orchestrator models as columns. `prev` is the previous round's runs. */
export function metricSections(runs: readonly MetricRun[], prev?: readonly MetricRun[]): Section[] {
  const columns = metricColumns([...runs, ...(prev ?? [])]);
  const scenarios = [...new Set(runs.map((r) => r.scenario))].sort();
  const out: Section[] = [];
  for (const group of METRIC_GROUPS) {
    const defs = METRIC_DEFS.filter((d) => d.group === group && d.cell);
    const rowFor = (label: string, pick: (r: MetricRun) => boolean): string[] => [
      label,
      ...columns.map((c) => metricCell(defs, runs.filter((r) => columnOf(r) === c && pick(r)), prev?.filter((r) => columnOf(r) === c && pick(r)))),
    ];
    // Means unless the label says otherwise: "(worst)" is the worst run of the cell, "(total)" the sum over its runs.
    out.push({
      title: METRIC_GROUP_TITLE[group],
      legend: `cell = ${defs.map((d) => (d.agg === 'sum' ? `${d.label} (total)` : d.label)).join(' / ')}${prev && prev.length > 0 ? '; [previous round]' : ''}`,
      header: ['scenario', ...columns],
      body: [...scenarios.map((s) => rowFor(s, (r) => r.scenario === s)), rowFor('ALL', () => true)],
    });
  }
  return out;
}
