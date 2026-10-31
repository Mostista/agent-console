/**
 * Persistent workers (docs/workers-spec.md): a worker stays idle after it reported and is retired when its parent calls `finish`.
 * Pure helpers over the stored-run shapes the scoring already reads (agent summaries + transcripts), shared by score.ts and metrics.ts:
 *
 *  - the `[result from <name>]` blocks of the parent's chat, all of them (a worker that got a follow-up reports again);
 *  - the parent's follow-ups: an accepted `message` to a worker that had already reported;
 *  - whether a worker "ended": delivered at least one result and is retired / finished or idle-reported, not mid-turn.
 *
 * Old stored runs (workers auto-finished after their single result) score exactly as before: every one of their workers has `finished`
 * set, one result block and no follow-up.
 */
import { RESULT_PREFIX, type AgentSummary, type ToolCallItem, type TranscriptItem } from '@console/shared';
import { isRefused, isTool, norm, resultOf, toolCalls } from './tx.js';
import type { RunData } from './types.js';

export interface ResultBlock {
  name: string;
  /** `[result from X] failed: ...` */
  failed: boolean;
  /** What the worker wrote: the text after the prefix WITHOUT the console's footer line. */
  body: string;
  /** The footer line `(<name>: 82k tokens, 23k context, 2 turn(s))`, parsed; null when the result has none (older servers). */
  footer: ResultFooter | null;
  seq: number;
  ts: string;
}

// ---- the result footer ----

/** The footer line the console puts at the end of each `[result from <name>]`: `(<name>: 82k tokens, 23k context, 2 turn(s))`. */
export interface ResultFooter {
  name: string;
  /** All tokens the worker has used so far. */
  tokens: number;
  /** The worker's context size now. */
  context: number;
  /** Its turns so far. */
  turns: number;
}

const COUNT = '(\\d[\\d.,]*)\\s*([kKmM]?)';
/** The last line of a result body. "turn(s)" is the server's wording; "turn" and "turns" are read too. */
const FOOTER_RE = new RegExp(`(?:^|\\n)[ \\t]*\\(([^\\n]+?): ${COUNT} tokens?, ${COUNT} context, (\\d+) turns?(?:\\(s\\))?\\)[ \\t]*$`);

/** "82k" is 82000, "1.2m" 1200000, "950" 950, "1,234" 1234. */
export function parseCount(num: string, suffix: string): number {
  const n = Number(num.replace(/,/g, ''));
  if (!Number.isFinite(n)) return 0;
  const f = suffix.toLowerCase() === 'm' ? 1_000_000 : suffix.toLowerCase() === 'k' ? 1000 : 1;
  return Math.round(n * f);
}

/** The footer at the end of a result body, parsed; null without one. */
export function parseResultFooter(body: string): ResultFooter | null {
  const m = FOOTER_RE.exec(body.trimEnd());
  if (!m) return null;
  return { name: m[1] as string, tokens: parseCount(m[2] as string, m[3] as string), context: parseCount(m[4] as string, m[5] as string), turns: Number(m[6]) };
}

/** The body without its footer line (and the blank line before it): what the worker wrote. Compare and size THIS, never the raw text. */
export function stripResultFooter(body: string): string {
  const t = body.trimEnd();
  const m = FOOTER_RE.exec(t);
  return m ? t.slice(0, m.index).trim() : body.trim();
}

const RESULT_RE = /^\[result from ([^\]]+)\]( failed:)?\s*([\s\S]*)$/;

/** Where a coalesced message splits: the server joins results that queued up while the parent was mid-turn with a newline. */
const RESULT_SPLIT = /\n(?=\[result from )/;

/** Every `[result from <name>]` block in the parent's chat, in order. One message may hold several (coalesced), one block after the other. */
export function resultBlocks(items: readonly TranscriptItem[]): ResultBlock[] {
  const out: ResultBlock[] = [];
  for (const item of items) {
    if (item.kind !== 'user_message' || !item.text.startsWith(RESULT_PREFIX)) continue;
    for (const block of item.text.split(RESULT_SPLIT)) {
      const m = RESULT_RE.exec(block);
      if (m) out.push({ name: m[1] as string, failed: m[2] !== undefined, body: stripResultFooter(m[3] ?? ''), footer: parseResultFooter(m[3] ?? ''), seq: item.seq, ts: item.ts });
    }
  }
  return out;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What an accepted `message` answers with. */
export const MESSAGE_OK = /^ok\b/i;

const parentItems = (run: RunData): readonly TranscriptItem[] => run.transcripts[run.orchestrator.config.id] ?? [];

/** The worker of this run a `message` call is addressed to (by name or id), or undefined. */
export function workerAddressed(run: RunData, to: string): AgentSummary | undefined {
  return run.subagents.find((s) => s.config.name === to || s.config.id === to || norm(s.config.name) === norm(to));
}

export interface FollowUp {
  worker: string;
  /** Seq of the `message` call in the parent's chat. */
  seq: number;
  ts: string;
  text: string;
}

export interface FollowUpScan {
  /** Accepted messages to a worker that had already delivered its first result. */
  followUps: FollowUp[];
  /** Every `message` call of the parent, accepted or not. */
  calls: number;
  /** Accepted messages to a worker that had not reported yet (a nudge, not a follow-up). */
  beforeReport: number;
  /** Messages addressed to nobody of this run's workers. */
  toOthers: number;
  refused: number;
}

/** The parent's `message` calls sorted into follow-ups and everything else. */
export function scanFollowUps(run: RunData): FollowUpScan {
  const items = parentItems(run);
  const blocks = resultBlocks(items);
  const scan: FollowUpScan = { followUps: [], calls: 0, beforeReport: 0, toOthers: 0, refused: 0 };
  for (const call of toolCalls(items).filter((c) => isTool(c, 'message'))) {
    scan.calls++;
    const worker = workerAddressed(run, str(call.input.to));
    if (!worker) {
      scan.toOthers++;
      continue;
    }
    if (isRefused(resultOf(items, call.toolUseId), MESSAGE_OK)) {
      scan.refused++;
      continue;
    }
    const first = blocks.find((b) => b.name === worker.config.name);
    if (!first || first.seq > call.seq) {
      scan.beforeReport++;
      continue;
    }
    scan.followUps.push({ worker: worker.config.name, seq: call.seq, ts: call.ts, text: str(call.input.text) });
  }
  return scan;
}

/** The result blocks that count: each worker's first, plus a later one for each follow-up that came before it. The rest are duplicates. */
export function workerResults(run: RunData): { legit: ResultBlock[]; duplicates: number } {
  const blocks = resultBlocks(parentItems(run));
  const { followUps } = scanFollowUps(run);
  const seen = new Map<string, number>();
  const legit: ResultBlock[] = [];
  for (const b of blocks) {
    const k = seen.get(b.name) ?? 0;
    seen.set(b.name, k + 1);
    if (k === 0 || followUps.filter((f) => f.worker === b.name && f.seq < b.seq).length >= k) legit.push(b);
  }
  return { legit, duplicates: blocks.length - legit.length };
}

/** Whether the worker received this follow-up as a message after its task (a plain user message that contains the text). */
export function followUpArrived(run: RunData, f: FollowUp): boolean {
  const sub = run.subagents.find((s) => s.config.name === f.worker);
  if (!sub) return false;
  const needle = norm(f.text).slice(0, 40);
  const users = (run.transcripts[sub.config.id] ?? []).filter((i) => i.kind === 'user_message');
  return users.slice(1).some((i) => i.kind === 'user_message' && norm(i.text).includes(needle));
}

// ---- did the worker end? ----

/** `reported` / `reports` are set by the server on AgentSummary (docs/workers-spec.md contract); older stored runs do not have them. */
function serverReports(sub: AgentSummary): { reported: boolean; reports: number } {
  const x = sub as AgentSummary & { reported?: boolean; reports?: number };
  return { reported: x.reported === true, reports: typeof x.reports === 'number' ? x.reports : 0 };
}

export interface WorkerEnd {
  ok: boolean;
  /** 'finished': retired or auto-finished (on the shelf); 'idle-reported': still on the graph, idle, after its report. */
  kind?: 'finished' | 'idle-reported';
  /** What is wrong, without the worker's name ("ended as working, not finished"). */
  problem?: string;
}

/**
 * Whether a worker ended in an accepted way: it is on the shelf (retired by the parent's `finish`, or auto-finished in older runs), or it
 * is idle after reporting (the server said so with `reported`, or it delivered a result and sits between turns). Mid-turn (working,
 * starting) and crashed (error) workers never count. `hasResult`: a `[result from <name>]` reached the parent.
 */
export function workerEnd(sub: AgentSummary, hasResult: boolean): WorkerEnd {
  const state = sub.status.state;
  const wrong = { ok: false, problem: `ended as ${state}${sub.finished ? '' : ', not finished'}` };
  if (state === 'error' || state === 'working' || state === 'starting') return wrong;
  if (sub.finished != null) return { ok: true, kind: 'finished' };
  const { reported, reports } = serverReports(sub);
  if (reported || reports > 0) return { ok: true, kind: 'idle-reported' };
  if (hasResult && (state === 'waiting' || state === 'idle')) return { ok: true, kind: 'idle-reported' };
  return wrong;
}

/** Each worker's LAST result footer, by worker name (a later report carries the worker's figures at that later time). */
export function lastFooters(run: RunData): Map<string, ResultFooter> {
  const out = new Map<string, ResultFooter>();
  for (const b of resultBlocks(parentItems(run))) if (b.footer) out.set(b.name, b.footer);
  return out;
}

/**
 * Tokens per worker: the server's count (`tokensUsedTotal`); a worker without one (a stored run whose summaries lost it, a run with no
 * tokens.json to take it from) falls back to the figure in its last result footer.
 */
export function workerTokenList(run: RunData): { name: string; tokens: number; fromFooter: boolean }[] {
  const footers = lastFooters(run);
  return run.subagents.map((s) => {
    const own = s.status.tokensUsedTotal;
    const footer = footers.get(s.config.name);
    return own > 0 || !footer ? { name: s.config.name, tokens: own, fromFooter: false } : { name: s.config.name, tokens: footer.tokens, fromFooter: true };
  });
}

/** The accepted `spawn` call that started a worker (by name), for its brief. */
export function spawnCallOf(run: RunData, name: string): ToolCallItem | undefined {
  const items = parentItems(run);
  return toolCalls(items).find((c) => isTool(c, 'spawn') && str(c.input.name) === name && !isRefused(resultOf(items, c.toolUseId), /^started\b/i));
}
