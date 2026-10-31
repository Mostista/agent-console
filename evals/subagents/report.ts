/** Aggregation and rendering of results: pure, tested without running anything. */
import { findModel } from '@console/shared';
import { CRITERIA, CRITERION_LABEL, type CriterionId, type RunResult } from './types.js';

export interface GroupRow {
  scenario: string;
  orchestrator: string;
  runs: number;
  /** Runs that could not be scored at all (server/agent error). */
  errored: number;
  /** Passes per criterion, over scored runs. */
  passes: Record<CriterionId, number>;
  scored: number;
  /** Runs where all seven criteria passed. */
  allPass: number;
  avgTokens: number;
  avgWallMs: number;
  avgTurns: number;
  avgSubagents: number;
}

/** "haiku" / "sonnet" / "opus" for known ids, else the id itself. */
export function shortModel(id: string): string {
  const family = findModel(id)?.family;
  return family ?? id;
}

const avg = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

export function aggregate(results: readonly RunResult[]): GroupRow[] {
  const groups = new Map<string, RunResult[]>();
  for (const r of results) {
    const key = `${r.scenario}\u0000${r.orchestrator}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const rows: GroupRow[] = [];
  for (const list of groups.values()) {
    const first = list[0] as RunResult;
    const scored = list.filter((r) => r.score !== null);
    const passes = Object.fromEntries(CRITERIA.map((c) => [c, 0])) as Record<CriterionId, number>;
    for (const r of scored) for (const c of r.score?.criteria ?? []) if (c.ok) passes[c.id]++;
    rows.push({
      scenario: first.scenario,
      orchestrator: first.orchestrator,
      runs: list.length,
      errored: list.length - scored.length,
      passes,
      scored: scored.length,
      allPass: scored.filter((r) => r.score?.pass).length,
      avgTokens: avg(scored.map((r) => r.score?.metrics.tokensTotal ?? 0)),
      avgWallMs: avg(scored.map((r) => r.score?.metrics.wallMs ?? 0)),
      avgTurns: avg(scored.map((r) => r.score?.metrics.turnsTotal ?? 0)),
      avgSubagents: avg(scored.map((r) => r.score?.metrics.subagentCount ?? 0)),
    });
  }
  return rows.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.orchestrator.localeCompare(b.orchestrator));
}

/** Per orchestrator model over all its scenarios: the headline "pass rate" the spec's 95% target is measured on. */
export function totalsByOrchestrator(rows: readonly GroupRow[]): GroupRow[] {
  const by = new Map<string, GroupRow[]>();
  for (const r of rows) by.set(r.orchestrator, [...(by.get(r.orchestrator) ?? []), r]);
  const out: GroupRow[] = [];
  for (const [orchestrator, list] of by) {
    const scored = list.reduce((n, r) => n + r.scored, 0);
    const weighted = (pick: (r: GroupRow) => number): number => (scored === 0 ? 0 : list.reduce((n, r) => n + pick(r) * r.scored, 0) / scored);
    const passes = Object.fromEntries(CRITERIA.map((c) => [c, list.reduce((n, r) => n + r.passes[c], 0)])) as Record<CriterionId, number>;
    out.push({
      scenario: 'ALL',
      orchestrator,
      runs: list.reduce((n, r) => n + r.runs, 0),
      errored: list.reduce((n, r) => n + r.errored, 0),
      passes,
      scored,
      allPass: list.reduce((n, r) => n + r.allPass, 0),
      avgTokens: weighted((r) => r.avgTokens),
      avgWallMs: weighted((r) => r.avgWallMs),
      avgTurns: weighted((r) => r.avgTurns),
      avgSubagents: weighted((r) => r.avgSubagents),
    });
  }
  return out.sort((a, b) => a.orchestrator.localeCompare(b.orchestrator));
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

const cell = (pass: number, scored: number): string => (scored === 0 ? '-' : `${pass}/${scored}`);

function tableCells(r: GroupRow): string[] {
  return [
    r.scenario,
    shortModel(r.orchestrator),
    String(r.runs) + (r.errored > 0 ? ` (${r.errored} err)` : ''),
    ...CRITERIA.map((c) => cell(r.passes[c], r.scored)),
    cell(r.allPass, r.scored),
    r.scored === 0 ? '-' : r.avgSubagents.toFixed(1),
    r.scored === 0 ? '-' : fmtTokens(r.avgTokens),
    r.scored === 0 ? '-' : fmtDuration(r.avgWallMs),
  ];
}

const HEADER = ['scenario', 'orch', 'runs', ...CRITERIA.map((c) => CRITERION_LABEL[c]), 'ALL', 'subs', 'tokens', 'time'];

/** The compact table printed at the end of a CLI run (plain text, aligned). */
export function renderTable(rows: readonly GroupRow[]): string {
  const body = [...rows.map(tableCells), ...(rows.length > 0 ? [[], ...totalsByOrchestrator(rows).map(tableCells)] : [])];
  const widths = HEADER.map((h, i) => Math.max(h.length, ...body.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(HEADER), line(widths.map((w) => '-'.repeat(w))), ...body.map((r) => (r.length === 0 ? '' : line(r)))].join('\n');
}

function mdTable(rows: readonly GroupRow[]): string {
  const head = `| ${HEADER.join(' | ')} |`;
  const sep = `| ${HEADER.map(() => '---').join(' | ')} |`;
  const lines = [...rows, ...totalsByOrchestrator(rows)].map((r) => `| ${tableCells(r).join(' | ')} |`);
  return [head, sep, ...lines].join('\n');
}

export interface SummaryMeta {
  startedAt: string;
  endedAt: string;
  variant: string | null;
  orchestrators: string[];
  scenarios: string[];
  runsPerCell: number;
  fake: boolean;
}

/** summary.md: the table, then every failed run with the failing criteria and the reason. */
export function renderSummary(results: readonly RunResult[], meta: SummaryMeta): string {
  const rows = aggregate(results);
  const out: string[] = [];
  out.push('# Subagent eval summary', '');
  out.push(`- started ${meta.startedAt}, ended ${meta.endedAt}`);
  out.push(`- orchestrators: ${meta.orchestrators.map(shortModel).join(', ')}; scenarios: ${meta.scenarios.join(', ')}; runs per cell: ${meta.runsPerCell}`);
  out.push(`- protocol variant: ${meta.variant ?? 'default (server wording)'}`);
  if (meta.fake) out.push('- FAKE CLI: plumbing check only, the scores mean nothing');
  out.push('', 'Cells are passes / scored runs. ALL = every criterion a-g passed. subs, tokens and time are averages (tokens: orchestrator + subagents).', '');
  out.push(mdTable(rows), '');
  const bad = results.filter((r) => r.error !== undefined || (r.score && !r.score.pass));
  out.push(`## Failures (${bad.length} of ${results.length} runs)`, '');
  if (bad.length === 0) out.push('None.', '');
  for (const r of bad) {
    out.push(`### ${r.scenario} / ${shortModel(r.orchestrator)} / run ${r.run}  (${r.dir})`);
    if (r.error) out.push(`- run error: ${r.error}`);
    for (const c of r.score?.criteria ?? []) if (!c.ok) out.push(`- ${CRITERION_LABEL[c.id]}: ${c.detail}`);
    if (r.outcome && !r.outcome.ok) {
      for (const s of r.outcome.steps) if (!s.ok && !s.soft) out.push(`  - step "${s.name}" failed${s.detail ? `: ${s.detail}` : ''}`);
      if (r.outcome.consoleErrors.length > 0) out.push(`  - console errors: ${r.outcome.consoleErrors.slice(0, 3).join(' | ')}`);
    }
    out.push('');
  }
  out.push('## All runs', '');
  for (const r of results) {
    const m = r.score?.metrics;
    const verdict = r.error ? 'ERROR' : r.score?.pass ? 'pass' : 'FAIL';
    const workers = r.workers.map((w) => `${w.name}:${shortModel(w.model)}`).join(', ') || 'none';
    out.push(`- ${r.scenario} / ${shortModel(r.orchestrator)} / ${r.run}: ${verdict}${m ? `, ${fmtTokens(m.tokensTotal)} tokens, ${fmtDuration(m.wallMs)}, ${m.turnsTotal} turns` : ''}, workers: ${workers}`);
  }
  out.push('');
  return out.join('\n');
}
