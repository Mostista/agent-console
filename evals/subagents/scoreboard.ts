/**
 * `--scoreboard DIR[,DIR...]`: docs/evals/scoreboard.md, the tracked metrics of docs/evals/metrics.md for the runs of the given run
 * folders: one table per group A-F (scenario rows, orchestrator models as columns, the previous round's value in brackets when
 * `--prev` is given), then the three metrics furthest from their target. Group A comes from each run's tokens.json when it has one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { armLine, readArm, type ArmInfo } from './arm.js';
import { loadBatchMetrics } from './rescore.js';
import { serverErrorLines } from './metrics.js';
import { METRIC_DEFS, aggregateMetric, columnOf, mdTable, metricColumns, metricSections, shortModel, type MetricDef, type MetricRun, type Section, type TokenFacts } from './report.js';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The group A facts of one tokens.json run entry (`total`), read defensively: a missing field is null, not an error. */
export function tokenFactsOf(total: unknown): TokenFacts | null {
  const t = obj(total);
  const usd = num(t.usd) ?? num(t.costUsd);
  const apiTurns = num(t.apiTurns);
  if (usd === null || apiTurns === null) return null;
  const usage = obj(t.usage);
  const input = num(usage.input) ?? 0;
  const write = num(usage.cacheWrite) ?? 0;
  const read = num(usage.cacheRead) ?? 0;
  const all = input + write + read;
  const tiny = obj(t.tiny);
  const tinyTurns = ['closing', 'waiting', 'other'].reduce((n, k) => n + (num(obj(tiny[k]).turns) ?? 0), 0);
  return {
    usd,
    apiTurns,
    cacheReadShare: all > 0 ? read / all : null,
    outputTokens: num(usage.output) ?? 0,
    tinyShare: apiTurns > 0 ? tinyTurns / apiTurns : null,
    cacheBreaks: num(obj(obj(t.cache).bigWrites).turns) ?? 0,
  };
}

/** tokens.json of a run folder by run folder name ("bakery/sonnet-1"); empty when the folder has none. */
export function loadTokenFacts(batchDir: string): Map<string, TokenFacts> {
  const out = new Map<string, TokenFacts>();
  try {
    const parsed = obj(JSON.parse(fs.readFileSync(path.join(batchDir, 'tokens.json'), 'utf8')));
    for (const run of Array.isArray(parsed.runs) ? parsed.runs : []) {
      const r = obj(run);
      const facts = tokenFactsOf(r.total);
      if (typeof r.dir === 'string' && facts) out.set(r.dir.replace(/\\/g, '/'), facts);
    }
  } catch {
    /* no tokens.json: group A shows n/a */
  }
  return out;
}

/** Raw token usage of one run (tokens.json `total`), for the per-scenario tokens rows. */
export interface TokenRun {
  scenario: string;
  /** Explicit model id of the orchestrator. */
  model: string;
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  usd: number;
}

/** The runs of the given folders' tokens.json files; folders without one add nothing. */
export function loadTokenRuns(batchDirs: readonly string[]): TokenRun[] {
  const out: TokenRun[] = [];
  for (const dir of batchDirs) {
    try {
      const parsed = obj(JSON.parse(fs.readFileSync(path.join(dir, 'tokens.json'), 'utf8')));
      for (const run of Array.isArray(parsed.runs) ? parsed.runs : []) {
        const r = obj(run);
        const t = obj(r.total);
        const usage = obj(t.usage);
        const usd = num(t.usd) ?? num(t.costUsd);
        if (typeof r.scenario !== 'string' || usd === null) continue;
        out.push({ scenario: r.scenario, model: typeof r.model === 'string' ? r.model : '?', input: num(usage.input) ?? 0, cacheWrite: num(usage.cacheWrite) ?? 0, cacheRead: num(usage.cacheRead) ?? 0, output: num(usage.output) ?? 0, usd });
      }
    } catch {
      /* no tokens.json */
    }
  }
  return out;
}

const kfmt = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));

/**
 * Per scenario and orchestrator model, the tokens of one run on average (uncached input / cache write / cache read / output) and the USD,
 * for this round and, when given, the previous one, so two arms are compared at a glance. Null without any tokens.json.
 */
export function tokensSection(current: readonly TokenRun[], currentLabel: string, previous: readonly TokenRun[] = [], previousLabel = 'previous'): Section | null {
  if (current.length === 0 && previous.length === 0) return null;
  const keys = [...new Set([...current, ...previous].map((r) => `${r.scenario}@@${r.model}`))].sort();
  const body: string[][] = [];
  const row = (scenario: string, model: string, round: string, runs: readonly TokenRun[]): string[] => {
    if (runs.length === 0) return [scenario, shortModel(model), round, '0', '-', '-', '-', '-', '-'];
    const mean = (f: (r: TokenRun) => number): number => runs.reduce((n, r) => n + f(r), 0) / runs.length;
    return [scenario, shortModel(model), round, String(runs.length), kfmt(mean((r) => r.input)), kfmt(mean((r) => r.cacheWrite)), kfmt(mean((r) => r.cacheRead)), kfmt(mean((r) => r.output)), `$${mean((r) => r.usd).toFixed(3)}`];
  };
  for (const key of keys) {
    const [scenario = '', model = ''] = key.split('@@');
    const pick = (list: readonly TokenRun[]): TokenRun[] => list.filter((r) => r.scenario === scenario && r.model === model);
    body.push(row(scenario, model, currentLabel, pick(current)));
    if (previous.length > 0) body.push(row(scenario, model, `[${previousLabel}]`, pick(previous)));
  }
  return {
    title: 'Tokens and USD per run',
    legend: 'Mean per run over every agent of the run (orchestrator, workers, peers), from tokens.json. uncached = fresh input, c.write = cache write, c.read = cache read; the round column is the arm label (or the folder names).',
    header: ['scenario', 'model', 'round', 'runs', 'uncached', 'c.write', 'c.read', 'output', 'USD/run'],
    body,
  };
}

/** The runs of the given folders, ready for the tables (runs without metrics are dropped). */
export function loadMetricRuns(batchDirs: readonly string[]): { runs: MetricRun[]; dropped: number; withTokens: number } {
  const runs: MetricRun[] = [];
  let dropped = 0;
  for (const dir of batchDirs) {
    const tokens = loadTokenFacts(dir);
    for (const r of loadBatchMetrics(dir)) {
      if (!r.metrics) {
        dropped++;
        continue;
      }
      runs.push({ scenario: r.scenario, orchestrator: r.orchestrator, plain: r.plain, pass: r.pass, metrics: r.metrics, tokens: tokens.get(r.dir) });
    }
  }
  return { runs, dropped, withTokens: runs.filter((r) => r.tokens !== undefined).length };
}

export interface Violation {
  def: MetricDef;
  target: string;
  /** The metric over all runs it was measured in (mean, worst run or total, as its table does). */
  measured: number | null;
  /** Runs that miss the target, and runs it was measured in (and held to a target). */
  violating: number;
  measuredRuns: number;
  /** The scenario x model cell with the highest share of runs missing it. */
  worstCell: string;
}

/** Every metric with a target, ranked by the (smoothed) share of runs that miss it, then by how many. */
export function violations(runs: readonly MetricRun[]): Violation[] {
  const out: Violation[] = [];
  for (const def of METRIC_DEFS) {
    const target = def.target;
    if (!target) continue;
    const held = runs.filter((r) => (target.applies ? target.applies(r) : true) && def.value(r) !== null);
    if (held.length === 0) continue;
    const bad = (r: MetricRun): boolean => !target.ok(def.value(r) as number);
    const violating = held.filter(bad).length;
    const cells = new Map<string, { n: number; bad: number }>();
    for (const r of held) {
      const key = `${r.scenario} / ${shortModel(r.orchestrator)}${r.plain ? ' (plain)' : ''}`;
      const c = cells.get(key) ?? { n: 0, bad: 0 };
      c.n++;
      if (bad(r)) c.bad++;
      cells.set(key, c);
    }
    const worst = [...cells.entries()].sort((a, b) => b[1].bad / b[1].n - a[1].bad / a[1].n || b[1].bad - a[1].bad)[0];
    out.push({
      def,
      target: target.text,
      measured: aggregateMetric(def, held),
      violating,
      measuredRuns: held.length,
      worstCell: worst && worst[1].bad > 0 ? `${worst[0]} (${worst[1].bad}/${worst[1].n})` : '-',
    });
  }
  // The share of runs that miss the target, with two imaginary passing runs added so one bad run of one does not outrank 30 of 34.
  const badness = (v: Violation): number => v.violating / (v.measuredRuns + 2);
  return out.sort((a, b) => badness(b) - badness(a) || b.violating - a.violating);
}

/** The "worst three vs target" section. Metrics that no run misses are not listed. */
export function worstThreeSection(runs: readonly MetricRun[]): string {
  const worst = violations(runs).filter((v) => v.violating > 0).slice(0, 3);
  const lines = ['## Worst three vs target', ''];
  if (worst.length === 0) {
    lines.push('Every measured metric meets its target.', '');
    return lines.join('\n');
  }
  lines.push(
    mdTable({
      title: 'Ranked by the share of runs that miss the target (small samples discounted)',
      header: ['#', 'metric', 'target', 'measured', 'runs missing it', 'worst cell'],
      body: worst.map((v, i) => [String(i + 1), `${v.def.group}: ${v.def.label}`, v.target, v.measured === null ? '-' : v.def.fmt(v.measured), `${v.violating}/${v.measuredRuns} (${Math.round((100 * v.violating) / v.measuredRuns)}%)`, v.worstCell]),
    }),
    '',
  );
  return lines.join('\n');
}

export interface ScoreboardInput {
  /** The folders the runs come from (names, for the header). */
  folders: string[];
  runs: MetricRun[];
  dropped: number;
  withTokens: number;
  prev?: { folders: string[]; runs: MetricRun[] };
  /** Error lines in each folder's server.log (folder name -> count). */
  serverErrors: Record<string, number>;
  generatedAt: string;
  /** The arm (label, settings, worker model) of each folder, current round and previous round. */
  arms?: { folder: string; arm: ArmInfo | null }[];
  prevArms?: { folder: string; arm: ArmInfo | null }[];
  /** Raw usage of each run (tokens.json), for the tokens rows. */
  tokenRuns?: TokenRun[];
  prevTokenRuns?: TokenRun[];
}

type FolderArm = { folder: string; arm: ArmInfo | null };

const armLines = (title: string, arms: readonly FolderArm[] | undefined): string[] =>
  arms && arms.some((a) => a.arm !== null) ? [`${title}: ${arms.map((a) => `\`${a.folder}\` ${armLine(a.arm)}`).join('; ')}`] : [];

/** The label a round goes by in the tokens table: its arm labels, else the fallback. */
const roundLabel = (arms: readonly FolderArm[] | undefined, fallback: string): string => {
  const labels = [...new Set((arms ?? []).map((a) => a.arm?.label).filter((l): l is string => !!l))];
  return labels.length > 0 ? labels.join('+') : fallback;
};

/** The scoreboard document. */
export function renderScoreboard(input: ScoreboardInput): string {
  const { runs, prev } = input;
  const out: string[] = [];
  out.push('# Eval scoreboard', '');
  out.push(`Generated ${input.generatedAt} by \`npm run eval:subagents -- --scoreboard\` from ${input.folders.length} run folder(s): ${input.folders.map((f) => `\`${f}\``).join(', ')}. Metric definitions and targets: [metrics.md](metrics.md).`);
  const armText = [...armLines('Arm', input.arms), ...armLines('Previous arm', input.prevArms)];
  if (armText.length > 0) out.push('', ...armText.map((l) => `${l}  `));
  if (prev) out.push(`Values in [brackets] are the previous round, from ${prev.folders.map((f) => `\`${f}\``).join(', ')}.`);
  out.push('');
  out.push(
    `${runs.length} run(s) with metrics${input.dropped > 0 ? `, ${input.dropped} without (the run broke or its data is gone)` : ''}. Group A cost, cache and tiny-turn figures come from each run's tokens.json (${input.withTokens} of ${runs.length} runs have one); "-" means not measured. API turns and context at finish otherwise come from the transcripts (API turns estimated, see \`apiTurnsOf\`).`,
    '',
  );
  const errored = Object.entries(input.serverErrors).filter(([, n]) => n > 0);
  out.push(errored.length === 0 ? 'server.log: no error lines in any folder.' : `server.log error lines: ${errored.map(([f, n]) => `${f} ${n}`).join(', ')}.`, '');

  // how many runs each cell stands on
  const columns = metricColumns(runs);
  const scenarios = [...new Set(runs.map((r) => r.scenario))].sort();
  out.push(
    mdTable({
      title: 'Runs behind each cell',
      header: ['scenario', ...columns],
      body: scenarios.map((s) => [s, ...columns.map((c) => String(runs.filter((r) => r.scenario === s && columnOf(r) === c).length || '-'))]),
    }),
    '',
  );
  const tokens = tokensSection(input.tokenRuns ?? [], roundLabel(input.arms, 'current'), input.prevTokenRuns ?? [], roundLabel(input.prevArms, 'previous'));
  if (tokens) out.push(mdTable(tokens), '');
  for (const s of metricSections(runs, prev?.runs)) out.push(mdTable(s), '');
  out.push(worstThreeSection(runs));
  return out.join('\n');
}

/** Loads the folders, renders the scoreboard and writes it to `outFile`. */
export function writeScoreboard(batchDirs: readonly string[], outFile: string, prevDirs: readonly string[] = []): { outFile: string; text: string; runs: number } {
  const current = loadMetricRuns(batchDirs);
  const prev = prevDirs.length > 0 ? loadMetricRuns(prevDirs) : null;
  const serverErrors: Record<string, number> = {};
  for (const dir of batchDirs) {
    try {
      serverErrors[path.basename(dir)] = serverErrorLines(fs.readFileSync(path.join(dir, 'server.log'), 'utf8')).length;
    } catch {
      serverErrors[path.basename(dir)] = 0;
    }
  }
  const text = renderScoreboard({
    folders: batchDirs.map((d) => path.basename(d)),
    runs: current.runs,
    dropped: current.dropped,
    withTokens: current.withTokens,
    prev: prev ? { folders: prevDirs.map((d) => path.basename(d)), runs: prev.runs } : undefined,
    serverErrors,
    generatedAt: new Date().toISOString().slice(0, 10),
    arms: batchDirs.map((d) => ({ folder: path.basename(d), arm: readArm(d) })),
    prevArms: prevDirs.map((d) => ({ folder: path.basename(d), arm: readArm(d) })),
    tokenRuns: loadTokenRuns(batchDirs),
    prevTokenRuns: loadTokenRuns(prevDirs),
  });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text);
  return { outFile, text, runs: current.runs.length };
}
