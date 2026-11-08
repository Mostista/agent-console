/**
 * `--tokens DIR[,DIR...]`: token accounting over stored run folders (no agents run). Reads each run's transcripts and the CLI's
 * stream-json logs, writes tokens.json and tokens.md next to the folder's results, and renders the combined markdown summary.
 * The accounting itself is in tokens.ts (pure); this file is the disk access, the grouping and the tables.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSummary, TranscriptItem } from '@console/shared';
import { shortModel } from './report.js';
import {
  accountAgent,
  accountFromTranscript,
  accountRun,
  cacheReadShare,
  consoleCalls,
  inputSide,
  listUsd,
  parseCliLog,
  share,
  sumAccounts,
  tinyBucket,
  totalUsage,
  wasteCallCount,
  zeroUsage,
  type AgentAccount,
  type AgentMeta,
  type AgentRole,
  type RunAccount,
  type Usage,
} from './tokens.js';
import type { RunResult } from './types.js';

interface StoredTranscript {
  agent: AgentSummary;
  items: TranscriptItem[];
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

const relDir = (dir: string): string => dir.replace(/\\/g, '/');

/** The CLI's raw stream-json logs of one agent in a round folder (`data/logs/<agentId>/*.jsonl`), oldest session first, joined. Empty when none. */
export function readAgentLogs(batchDir: string, agentId: string): string {
  const dir = path.join(batchDir, 'data', 'logs', agentId);
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return '';
  }
  const stamped = files.map((f) => {
    const full = path.join(dir, f);
    const st = fs.statSync(full);
    return { full, at: st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs };
  });
  return stamped
    .sort((a, b) => a.at - b.at)
    .map((f) => fs.readFileSync(f.full, 'utf8'))
    .join('\n');
}

/** One stored run with its accounting and what the original report said about it. */
export interface BatchRun {
  account: RunAccount;
  /** Round folder name. */
  folder: string;
  /** results.json meta.variant (protocol-note variant), or null for the default note. */
  variant: string | null;
  /** tokensTotal of the stored score (the harness' own figure: the servers' tokensUsedTotal summed). */
  reportedTokens: number | null;
  pass: boolean | null;
}

export interface BatchAccount {
  folder: string;
  variant: string | null;
  runs: BatchRun[];
  /** Runs without transcripts (errored) and runs without a CLI log (accounted from the transcript). */
  skipped: string[];
  transcriptOnly: string[];
}

function roleOf(agent: AgentSummary, orchestratorId: string | null, runName: string): AgentRole {
  if (agent.config.name === runName || agent.config.id === orchestratorId) return 'orchestrator';
  if (/-peer\d+$/.test(agent.config.name) && !agent.config.spawnedBy) return 'peer';
  return agent.config.spawnedBy ? 'subagent' : 'orchestrator';
}

/** Accounts one stored run. Null when it has no transcripts. */
export function accountStoredRun(batchDir: string, result: RunResult): { account: RunAccount; transcriptOnly: boolean } | null {
  const dir = path.join(batchDir, ...relDir(result.dir).split('/'));
  const tdir = path.join(dir, 'transcripts');
  if (!fs.existsSync(tdir)) return null;
  const files = fs.readdirSync(tdir).filter((f) => f.endsWith('.json'));
  const stored = files.map((f) => ({ f, t: readJson<StoredTranscript>(path.join(tdir, f)) })).filter((x): x is { f: string; t: StoredTranscript } => x.t !== null && x.t.agent !== undefined);
  if (stored.length === 0) return null;
  const runName = `${result.scenario}-${shortModel(result.orchestrator)}-${result.run}`;
  const orchestratorId = stored.find((x) => x.t.agent.config.name === runName)?.t.agent.config.id ?? null;
  let transcriptOnly = false;
  const agents: AgentAccount[] = [];
  for (const { f, t } of stored) {
    const a = t.agent;
    const turnEndUsage = t.items.reduce<Usage>(
      (u, it) => (it.kind === 'turn_end' ? { input: u.input + it.usage.input, cacheWrite: u.cacheWrite + it.usage.cacheCreation, cacheRead: u.cacheRead + it.usage.cacheRead, output: u.output + it.usage.output } : u),
      zeroUsage(),
    );
    const cost = a.status.costUsd ?? t.items.reduce((s, it) => s + (it.kind === 'turn_end' ? it.costUsd : 0), 0);
    const meta: AgentMeta = { agentId: a.config.id, name: a.config.name, role: roleOf(a, orchestratorId, runName), model: a.config.model, costUsd: cost > 0 ? cost : null, turnEndUsage };
    const own = path.join(tdir, f.replace(/\.json$/, '.cli.jsonl'));
    const raw = fs.existsSync(own) ? fs.readFileSync(own, 'utf8') : readAgentLogs(batchDir, a.config.id);
    const log = raw === '' ? null : parseCliLog(raw);
    if (log && log.turns.length > 0) agents.push(accountAgent(meta, log));
    else {
      transcriptOnly = true;
      agents.push(accountFromTranscript(meta, t.items));
    }
  }
  return { account: accountRun({ dir: relDir(result.dir), scenario: result.scenario, model: result.orchestrator }, agents), transcriptOnly };
}

/** Accounts every run of a round folder (from its results.json). */
export function accountBatch(batchDir: string): BatchAccount {
  const original = readJson<{ meta: { variant: string | null }; runs: RunResult[] }>(path.join(batchDir, 'results.json'));
  if (!original) throw new Error(`no results.json in ${batchDir}`);
  const folder = path.basename(path.resolve(batchDir));
  const out: BatchAccount = { folder, variant: original.meta.variant ?? null, runs: [], skipped: [], transcriptOnly: [] };
  for (const run of original.runs) {
    if (run.error !== undefined) {
      out.skipped.push(relDir(run.dir));
      continue;
    }
    const acc = accountStoredRun(batchDir, run);
    if (!acc) {
      out.skipped.push(relDir(run.dir));
      continue;
    }
    if (acc.transcriptOnly) out.transcriptOnly.push(relDir(run.dir));
    out.runs.push({ account: acc.account, folder, variant: out.variant, reportedTokens: run.score?.metrics.tokensTotal ?? null, pass: run.score?.pass ?? null });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- summary

/** A group of runs (one model x scenario, of one note variant) with pooled sums. */
export interface SummaryRow {
  variant: string | null;
  model: string;
  scenario: string;
  runs: number;
  /** Sum of the runs' accounts (divide by `runs` for per-run figures). */
  sum: AgentAccount;
  orchestrator: AgentAccount;
  subagents: AgentAccount;
  /** Delivery stats over the orchestrators' `[result from` messages. */
  reportedTokens: number;
}

export function summarize(runs: readonly BatchRun[]): SummaryRow[] {
  const groups = new Map<string, BatchRun[]>();
  for (const r of runs) {
    const key = [r.variant ?? '', r.account.model, r.account.scenario].join('\u0000');
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const rows: SummaryRow[] = [];
  for (const list of groups.values()) rows.push(rowOf(list, list[0]?.account.scenario ?? ''));
  return rows.sort((a, b) => (a.variant ?? '').localeCompare(b.variant ?? '') || a.model.localeCompare(b.model) || a.scenario.localeCompare(b.scenario));
}

function rowOf(list: readonly BatchRun[], scenario: string): SummaryRow {
  const first = list[0] as BatchRun;
  return {
    variant: first.variant,
    model: first.account.model,
    scenario,
    runs: list.length,
    sum: sumAccounts(list.map((r) => r.account.total), 'sum'),
    orchestrator: sumAccounts(list.map((r) => r.account.orchestrator), 'orchestrator'),
    subagents: sumAccounts(list.map((r) => r.account.subagents), 'subagents', 'subagent'),
    reportedTokens: list.reduce((s, r) => s + (r.reportedTokens ?? 0), 0),
  };
}

/** Per model (and note variant): one ALL row over its scenarios. */
export function totalsByModel(runs: readonly BatchRun[]): SummaryRow[] {
  const groups = new Map<string, BatchRun[]>();
  for (const r of runs) {
    const key = [r.variant ?? '', r.account.model].join('\u0000');
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((l) => rowOf(l, 'ALL')).sort((a, b) => (a.variant ?? '').localeCompare(b.variant ?? '') || a.model.localeCompare(b.model));
}

const kfmt = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const pct = (v: number): string => `${(v * 100).toFixed(0)}%`;
const usd = (v: number): string => `$${v.toFixed(3)}`;
/** "sonnet" for the default note, "sonnet [r4-sonnet.txt]" for a protocol-note variant. */
const modelLabel = (r: SummaryRow): string => `${shortModel(r.model)}${r.variant ? ` [${r.variant.split(' ')[0]}]` : ''}`;

const perRun = (row: SummaryRow, v: number): number => (row.runs === 0 ? 0 : v / row.runs);

/** Main table: tokens by kind and USD per run, API turns, console calls, cache-read share. */
function renderTotalsTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    const s = r.sum;
    lines.push(
      `| ${modelLabel(r)} | ${r.scenario} | ${r.runs} | ${kfmt(perRun(r, s.usage.input))} | ${kfmt(perRun(r, s.usage.cacheWrite))} | ${kfmt(perRun(r, s.usage.cacheRead))} | ${kfmt(perRun(r, s.usage.output))} | ${usd(perRun(r, s.usd))} | ${perRun(r, s.apiTurns).toFixed(1)} | ${perRun(r, consoleCalls(s)).toFixed(1)} | ${pct(cacheReadShare(s.usage))} |`,
    );
  }
  return lines.join('\n');
}

/**
 * Where the USD goes, a partition of each row: the fixed prefix (input side of every agent's first call), console-only calls (all tool
 * uses of the call are console calls), calls that mix a console call with other tools, tiny answers, and the rest (the agent's own work).
 * `waste` is part of the other columns (calls whose every tool use failed or repeated), `subagents` is the share of the whole run.
 */
function renderSplitTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    const s = r.sum;
    const mixed = s.consoleTurns.usd - s.consoleSolo.usd;
    lines.push(
      `| ${modelLabel(r)} | ${r.scenario} | ${r.runs} | ${pct(share(s.prefix.usd, s.usd))} | ${pct(share(s.work.usd, s.usd))} | ${pct(share(s.consoleSolo.usd, s.usd))} | ${pct(share(mixed, s.usd))} | ${pct(share(tinyBucket(s).usd, s.usd))} | ${pct(share(s.waste.usd, s.usd))} | ${pct(share(r.subagents.usd, s.usd))} |`,
    );
  }
  return lines.join('\n');
}

/** Deliveries: `[console]` notices, `[result from` messages (size, cap), the subagents' share. */
function renderDeliveryTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    const c = r.sum.notices.console;
    const d = r.sum.notices.result;
    lines.push(
      `| ${modelLabel(r)} | ${r.scenario} | ${r.runs} | ${perRun(r, c.count).toFixed(1)} (${c.count === 0 ? '-' : Math.round(c.chars / c.count)}) | ${perRun(r, d.count).toFixed(1)} | ${d.count === 0 ? '-' : `${Math.round(d.chars / d.count)} / ${d.maxChars}`} | ${d.capped} | ${pct(share(r.subagents.usd, r.sum.usd))} | ${perRun(r, r.subagents.apiTurns).toFixed(1)} |`,
    );
  }
  return lines.join('\n');
}

/** Per console tool (pooled over `rows`): calls per run, the turns that held them, their USD share and the reply sizes. */
function renderToolTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | tool | calls/run | turns/run | solo turns/run | tokens of its turns/run (read+write+out) | its turns USD % | solo USD % | USD per solo turn | avg call / reply chars | errors |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  const models = [...new Set(rows.map(modelLabel))];
  for (const m of models) {
    const list = rows.filter((r) => modelLabel(r) === m);
    const runs = list.reduce((s, r) => s + r.runs, 0);
    const sum = sumAccounts(list.map((r) => r.sum), 'pool');
    for (const [name, t] of Object.entries(sum.consoleTools).sort((a, b) => b[1].turnBucket.usd - a[1].turnBucket.usd)) {
      const tokens = inputSide(t.turnBucket.usage) + t.turnBucket.usage.output;
      lines.push(
        `| ${m} | ${name} | ${(t.calls / runs).toFixed(2)} | ${(t.turns / runs).toFixed(2)} | ${(t.soloTurns / runs).toFixed(2)} | ${kfmt(tokens / runs)} | ${pct(share(t.turnBucket.usd, sum.usd))} | ${pct(share(t.soloBucket.usd, sum.usd))} | ${t.soloTurns === 0 ? '-' : usd(t.soloBucket.usd / t.soloTurns)} | ${t.calls === 0 ? '-' : `${Math.round(t.inputChars / t.calls)} / ${Math.round(t.replyChars / t.calls)}`} | ${t.errors} |`,
      );
    }
  }
  return lines.join('\n');
}

/**
 * The write / read / output split of each side of a run (docs/next-steps/cycle2-tokens.md section 0): the orchestrator and all workers
 * together, per run on average. Tokens by kind, and each kind's share of that side's list-price USD (output, cache writes, cache reads,
 * uncached input; the list price of the side's own model, so the shares add to 100% and the money column is the CLI's cost).
 */
function renderAgentSplitTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | scenario | agents | runs | output | c.write | c.read | uncached | USD | output % | c.write % | c.read % | uncached % |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    for (const [label, a] of [['orchestrator', r.orchestrator], ['workers', r.subagents]] as const) {
      if (totalUsage(a.usage) === 0) continue;
      const u = a.usage;
      const kind = (k: keyof typeof u): number => listUsd(a.model, { ...zeroUsage(), [k]: u[k] });
      const list = listUsd(a.model, u);
      lines.push(
        `| ${modelLabel(r)} | ${r.scenario} | ${label} | ${r.runs} | ${kfmt(perRun(r, u.output))} | ${kfmt(perRun(r, u.cacheWrite))} | ${kfmt(perRun(r, u.cacheRead))} | ${kfmt(perRun(r, u.input))} | ${usd(perRun(r, a.usd))} | ${pct(share(kind('output'), list))} | ${pct(share(kind('cacheWrite'), list))} | ${pct(share(kind('cacheRead'), list))} | ${pct(share(kind('input'), list))} |`,
      );
    }
  }
  return lines.join('\n');
}

/** Waste, tiny turns and cache breaks per model (pooled). */
function renderWasteTable(rows: readonly SummaryRow[]): string {
  const lines = ['| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |', '|---|---|---|---|---|---|---|---|---|'];
  const models = [...new Set(rows.map(modelLabel))];
  for (const m of models) {
    const list = rows.filter((r) => modelLabel(r) === m);
    const runs = list.reduce((s, r) => s + r.runs, 0);
    const a = sumAccounts(list.map((r) => r.sum), 'pool');
    const w = a.wasteCalls;
    const t = a.tiny;
    lines.push(
      `| ${m} | ${runs} | ${(wasteCallCount(a) / runs).toFixed(2)} (${(w.refusedFinish / runs).toFixed(2)} / ${(w.consoleError / runs).toFixed(2)} / ${(w.slip / runs).toFixed(2)} / ${(w.resent / runs).toFixed(2)}) | ${pct(share(a.waste.usd, a.usd))} | ${(tinyBucket(a).turns / runs).toFixed(2)} (${(t.closing.turns / runs).toFixed(2)} / ${(t.waiting.turns / runs).toFixed(2)} / ${(t.other.turns / runs).toFixed(2)}) | ${pct(share(tinyBucket(a).usd, a.usd))} | ${(a.cache.bigWrites.turns / runs).toFixed(2)} | ${pct(share(a.cache.bigWrites.usd, a.usd))} | ${(a.cache.misses.turns / runs).toFixed(2)} |`,
    );
  }
  return lines.join('\n');
}

/** The combined markdown summary of a set of runs: ALL rows per model, then the per-scenario table, deliveries, tools, waste. */
export function renderTokensSummary(runs: readonly BatchRun[], title = 'Token accounting'): string {
  const rows = summarize(runs);
  const totals = totalsByModel(runs);
  const check = runs.filter((r) => r.reportedTokens !== null);
  const mine = check.reduce((s, r) => s + totalUsage(r.account.total.usage), 0);
  const theirs = check.reduce((s, r) => s + (r.reportedTokens ?? 0), 0);
  const source = runs.reduce((s, r) => s + r.account.agents.filter((a) => a.source === 'transcript').length, 0);
  const out = [
    `## ${title}`,
    '',
    `${runs.length} run(s). Per-run averages; tokens are API tokens of every agent of the run (orchestrator, subagents, peers). USD = the CLI's cost, split over API calls by list price. Shares are pooled over the group's USD. prefix = input side of each agent's first call; console-only = calls whose tool uses were all console calls; console+work = calls mixing a console call with other tools; tiny = answers under 150 output tokens with no tool call; waste = calls whose every tool use was an error, a malformed call, a refused finish or a repeat. Harness total (tokensUsedTotal) vs this accounting: ${theirs === 0 ? 'n/a' : `${((mine / theirs - 1) * 100).toFixed(2)}%`}${source > 0 ? `; ${source} agent(s) without a CLI log were accounted from the transcript (no turn buckets)` : ''}.`,
    '',
    renderTotalsTable([...totals, ...rows]),
    '',
    '### Where the USD goes',
    '',
    renderSplitTable([...totals, ...rows]),
    '',
    '### Deliveries and subagents',
    '',
    renderDeliveryTable([...totals, ...rows]),
    '',
    '### Console tools',
    '',
    renderToolTable(rows),
    '',
    '### Orchestrator and workers: output, cache writes, cache reads',
    '',
    renderAgentSplitTable([...totals, ...rows]),
    '',
    '### Waste, tiny turns, cache',
    '',
    renderWasteTable(rows),
    '',
  ];
  return out.join('\n');
}

/** Writes tokens.json and tokens.md into the round folder; returns the accounting. */
export function tokensAndWrite(batchDir: string): { batch: BatchAccount; jsonFile: string; mdFile: string } {
  const batch = accountBatch(batchDir);
  const jsonFile = path.join(batchDir, 'tokens.json');
  const mdFile = path.join(batchDir, 'tokens.md');
  fs.writeFileSync(jsonFile, JSON.stringify({ folder: batch.folder, variant: batch.variant, skipped: batch.skipped, transcriptOnly: batch.transcriptOnly, runs: batch.runs.map((r) => ({ ...r.account, reportedTokens: r.reportedTokens, pass: r.pass })) }, null, 1));
  fs.writeFileSync(mdFile, renderTokensSummary(batch.runs, `Token accounting: ${batch.folder}`));
  return { batch, jsonFile, mdFile };
}
