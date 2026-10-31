/** Aggregation and rendering of results: pure, tested without running anything. */
import { findModel } from '@console/shared';
import { CATEGORIES, CRITERIA, CRITERION_CATEGORY, CRITERION_LABEL, type Category, type CriterionId, type RunResult, type UserAction } from './types.js';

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

interface Section {
  title: string;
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

function plainTable(s: Section): string {
  const widths = s.header.map((h, i) => Math.max(h.length, ...s.body.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [`== ${s.title} ==`, line(s.header), line(widths.map((w) => '-'.repeat(w))), ...s.body.map(line)].join('\n');
}

/** The tables printed at the end of a CLI run (plain text, aligned), grouped by category. */
export function renderTable(rows: readonly GroupRow[]): string {
  return sections(rows).map(plainTable).join('\n\n');
}

function mdTable(s: Section): string {
  return [`### ${s.title}`, '', `| ${s.header.join(' | ')} |`, `| ${s.header.map(() => '---').join(' | ')} |`, ...s.body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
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
  categories?: string[];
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
export function renderSummary(results: readonly RunResult[], meta: SummaryMeta): string {
  const rows = aggregate(results);
  const out: string[] = [];
  out.push('# Agent console eval summary', '');
  out.push(`- started ${meta.startedAt}, ended ${meta.endedAt}`);
  out.push(`- orchestrators: ${meta.orchestrators.map(shortModel).join(', ')}; scenarios: ${meta.scenarios.join(', ')}; runs per cell: ${meta.runsPerCell}`);
  if (meta.categories && meta.categories.length > 0) out.push(`- categories: ${meta.categories.join(', ')}`);
  out.push(`- protocol variant: ${meta.variant ?? 'default (server wording)'}`);
  if (meta.plain) out.push('- PLAIN: the orchestrator is a bare claude process (no console MCP, no protocol note, no chat-question cards); the simulated user answers questions in chat. Only app-works, finish-soft (the last turn ended with the task done), tokens, time and questions are scored; every console criterion is n/a.');
  if (meta.fake) out.push('- FAKE CLI: plumbing check only, the scores mean nothing');
  out.push('', 'Cells are passes / scored runs in which the criterion applied. ALL = every applicable criterion passed (hard: finish-clean fails on any refused finish); ALL soft = the same but a refused finish the agent fixed does not count (finish-soft: the run ended with an accepted, clean finish). guard-caught = runs in which a finish was refused for an open question and the run still ended clean (the guard doing its job; these are the runs finish-clean fails and ALL soft forgives). asks = questions in the inbox, prompts = permission prompts, subs, tokens (orchestrator + subagents) and time are averages. The ALL totals cover the core scenarios; messaging is totalled apart.', '');
  for (const s of sections(rows)) out.push(mdTable(s), '');
  const bad = results.filter((r) => r.error !== undefined || (r.score && !r.score.pass));
  out.push(`## Failures (${bad.length} of ${results.length} runs)`, '');
  if (bad.length === 0) out.push('None.', '');
  for (const r of bad) {
    out.push(`### ${r.scenario} / ${orchLabel(r.orchestrator, r.plain)} / run ${r.run}  (${r.dir})`);
    if (r.error) out.push(`- run error: ${r.error}`);
    for (const c of r.score?.criteria ?? []) if (!c.ok) out.push(`- [${CRITERION_CATEGORY[c.id]}] ${CRITERION_LABEL[c.id]}: ${c.detail}`);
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
    const verdict = r.error ? 'ERROR' : r.score?.pass ? 'pass' : 'FAIL';
    const workers = r.workers.map((w) => `${w.name}:${shortModel(w.model)}`).join(', ') || 'none';
    const askNote = m?.questionsViaRequest !== undefined ? ` (${m.questionsViaRequest} via request, ${m.questionsAuto ?? 0} auto-card)` : r.plain ? ' in chat' : '';
    out.push(`- ${r.scenario} / ${orchLabel(r.orchestrator, r.plain)} / ${r.run}: ${verdict}${m ? `, ${fmtTokens(m.tokensTotal)} tokens, ${fmtDuration(m.wallMs)}, ${m.turnsTotal} turns, ${m.questions} question(s)${askNote}${r.plain ? '' : `, ${m.prompts} prompt(s)`}` : ''}, workers: ${workers}`);
  }
  out.push('');
  return out.join('\n');
}
