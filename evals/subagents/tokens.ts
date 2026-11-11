/**
 * Token accounting for stored eval runs (docs/evals/tokens.md section 1, directions D2, D5, D6, D8, D9). Pure: it reads text and objects,
 * never the disk (tokens-folder.ts does that).
 *
 * Where the numbers come from. The transcript `turn_end` item carries the CLI's usage per RESULT (one per user message, all API
 * calls of that turn summed). The finer grain, one entry per API call, is only in the CLI's own stream-json log, which the console
 * server keeps in `<run folder>/data/logs/<agentId>/<sessionId>.jsonl` (run.ts now also copies a slim version next to each
 * transcript, see `slimCliLog`). That log is what `parseCliLog` reads:
 *   - `stream_event` message_start: input_tokens, cache_creation_input_tokens (and its 5m/1h split, `cache_creation`), cache_read_input_tokens of the call
 *   - `stream_event` message_delta: the FINAL output_tokens (the `assistant` events carry only the count at block start)
 *   - `assistant` events: the content blocks (tool_use with name and input, text, thinking); several events share one message.id
 *   - `user` events: tool results (full text) and the messages the console injects (`[console] ...`, `[result from ...]`)
 *   - `result` events: the turn's usage, total_cost_usd, num_turns
 * Without partial messages (no stream events) the output of a call is the largest value seen in its `assistant` events, flagged inexact.
 */
import type { TranscriptItem } from '@console/shared';

// ---------------------------------------------------------------------------------------------------------------- usage

export interface Usage {
  /** Uncached input. */
  input: number;
  /** cache_creation_input_tokens: the total, whatever the TTL. */
  cacheWrite: number;
  /**
   * The part of `cacheWrite` written with the 5-minute / 1-hour TTL (`cache_creation.ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens`),
   * present only when the log carried the breakdown. Whatever `cacheWrite` holds beyond the two has an unknown TTL (see `listUsd`).
   */
  cacheWrite5m?: number;
  cacheWrite1h?: number;
  cacheRead: number;
  output: number;
}

export const zeroUsage = (): Usage => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
/** The cache-write fields of a usage (total plus the TTL breakdown when it has one), to copy into another usage. */
export function cacheWriteOf(u: Usage): Pick<Usage, 'cacheWrite' | 'cacheWrite5m' | 'cacheWrite1h'> {
  const out: Pick<Usage, 'cacheWrite' | 'cacheWrite5m' | 'cacheWrite1h'> = { cacheWrite: u.cacheWrite };
  if (u.cacheWrite5m !== undefined) out.cacheWrite5m = u.cacheWrite5m;
  if (u.cacheWrite1h !== undefined) out.cacheWrite1h = u.cacheWrite1h;
  return out;
}
export function addUsage(a: Usage, b: Usage): Usage {
  const out: Usage = { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output };
  if (a.cacheWrite5m !== undefined || b.cacheWrite5m !== undefined) out.cacheWrite5m = (a.cacheWrite5m ?? 0) + (b.cacheWrite5m ?? 0);
  if (a.cacheWrite1h !== undefined || b.cacheWrite1h !== undefined) out.cacheWrite1h = (a.cacheWrite1h ?? 0) + (b.cacheWrite1h ?? 0);
  return out;
}
export const totalUsage = (u: Usage): number => u.input + u.cacheWrite + u.cacheRead + u.output;
/** The "tokens" of the earlier reports: everything the model reads (uncached + cache write + cache read). */
export const inputSide = (u: Usage): number => u.input + u.cacheWrite + u.cacheRead;

/**
 * List prices in USD per million tokens, per model id: [uncached input, cache write, cache read, output]. NOT from a price page: fitted
 * to the `costUsd` of the CLI's own result events across all stored turns (Sonnet and Opus fit exactly, residual 0; Haiku 5.5 fits
 * exactly in the early folders and runs about 1.5x higher in a few later ones, so per-agent costs are always scaled to the CLI's
 * total, see `accountAgent`). Used only to split an agent's CLI cost over its API calls. The `cacheWrite` column is the price of a write
 * whose TTL is unknown (the fit came from 1-hour writes for Sonnet/Opus/Haiku: 2x input); writes with a known TTL are priced by
 * `CACHE_WRITE_FACTOR` instead.
 */
const LIST_PRICES: Record<string, Usage> = {
  'claude-haiku-5-5': { input: 5, cacheWrite: 10, cacheRead: 0.5, output: 25 },
  'claude-sonnet-5-5': { input: 2, cacheWrite: 4, cacheRead: 0.2, output: 10 },
  'claude-opus-5-5': { input: 4, cacheWrite: 8, cacheRead: 0.2, output: 20 },
  'claude-fable-5-1': { input: 10, cacheWrite: 12.5, cacheRead: 0.25, output: 50 },
};

/** Cache-write price as a multiple of the uncached input price, per TTL (the API's list: 5 minutes 1.25x, 1 hour 2x). */
export const CACHE_WRITE_FACTOR = { '5m': 1.25, '1h': 2 } as const;
export type CacheTtl = keyof typeof CACHE_WRITE_FACTOR;

/**
 * List price of a usage. Cache writes with a known TTL (`cacheWrite5m`, `cacheWrite1h`) are priced at 1.25x / 2x input; the rest of
 * `cacheWrite` (no breakdown in the log) at `unknownTtl`'s rate when given, else at the table's `cacheWrite` price.
 */
export function listUsd(model: string, u: Usage, unknownTtl?: CacheTtl): number {
  const p = LIST_PRICES[model] ?? LIST_PRICES['claude-sonnet-5-5'];
  if (!p) return 0;
  const w5 = u.cacheWrite5m ?? 0;
  const w1 = u.cacheWrite1h ?? 0;
  const rest = Math.max(0, u.cacheWrite - w5 - w1);
  const restPrice = unknownTtl ? p.input * CACHE_WRITE_FACTOR[unknownTtl] : p.cacheWrite;
  const write = w5 * p.input * CACHE_WRITE_FACTOR['5m'] + w1 * p.input * CACHE_WRITE_FACTOR['1h'] + rest * restPrice;
  return (u.input * p.input + write + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6;
}

/**
 * The TTL assumed for cache writes the log gives no breakdown for: workers (subagents) run with the 5-minute cache; the rest keep the
 * table's `cacheWrite` price (undefined), which is the 1-hour rate for every model but Fable.
 */
export const fallbackTtl = (role: AgentRole): CacheTtl | undefined => (role === 'subagent' ? '5m' : undefined);

// ---------------------------------------------------------------------------------------------------------------- log parsing

interface LogToolUse {
  id: string;
  name: string;
  input: unknown;
}

/** One API call (one assistant message id). */
interface LogTurn {
  index: number;
  messageId: string;
  ts: string | null;
  usage: Usage;
  /** False when no message_delta was seen: `usage.output` is then the count at block start (a lower bound). */
  outputExact: boolean;
  stopReason: string | null;
  toolUses: LogToolUse[];
  textChars: number;
  thinking: boolean;
  /** Index of the CLI process/session in the log (a handoff or restart starts a new one). */
  session: number;
  /** The first call of its session: it writes the whole fixed prefix to the cache. */
  firstOfSession: boolean;
}

export interface LogReply {
  toolUseId: string;
  chars: number;
  /** First 200 characters. */
  head: string;
  isError: boolean;
}

export type MessageKind = 'console' | 'result' | 'message' | 'user';

/** A user-role text message: the prompt, the user's chat, or something the console injected. */
interface LogMessage {
  kind: MessageKind;
  chars: number;
  head: string;
  /** The text was cut by the 8,000 character cap (`[cut: N more characters`). */
  capped: boolean;
  /** Number of API calls seen before it arrived: the call that first reads it has this index. */
  beforeTurn: number;
}

interface LogResult {
  usage: Usage;
  costUsd: number | null;
  numTurns: number | null;
  durationMs: number | null;
  /** Index of the CLI process/session the result closed. */
  session: number;
  /** The result's `modelUsage` per model id (cumulative for the process). The advisor model shows up here as a second entry. */
  byModel: Record<string, Usage>;
}

export interface ParsedLog {
  turns: LogTurn[];
  replies: Map<string, LogReply>;
  messages: LogMessage[];
  results: LogResult[];
  sessions: number;
}

interface RawUsage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
  /** The write split by TTL (CLI 2.x logs carry it on message_start, assistant and result usage). */
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
}
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
function fromRaw(u: RawUsage | undefined): Usage {
  const out: Usage = { input: n(u?.input_tokens), cacheWrite: n(u?.cache_creation_input_tokens), cacheRead: n(u?.cache_read_input_tokens), output: n(u?.output_tokens) };
  const cc = u?.cache_creation;
  if (cc && typeof cc === 'object') {
    out.cacheWrite5m = n(cc.ephemeral_5m_input_tokens);
    out.cacheWrite1h = n(cc.ephemeral_1h_input_tokens);
  }
  return out;
}

export function messageKind(text: string): MessageKind {
  const t = text.trimStart();
  if (t.startsWith('[console]')) return 'console';
  if (t.startsWith('[result from ')) return 'result';
  if (t.startsWith('[message from ')) return 'message';
  return 'user';
}

/** The text of a tool_result `content` (a string, or a list of text blocks). */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b) => (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('');
  return '';
}

interface Ev {
  type?: string;
  subtype?: string;
  session_id?: string;
  timestamp?: string;
  message?: { id?: string; content?: unknown; usage?: RawUsage; stop_reason?: string | null };
  event?: { type?: string; message?: { id?: string; usage?: RawUsage }; usage?: RawUsage; delta?: { stop_reason?: string | null } };
  usage?: RawUsage;
  total_cost_usd?: number;
  num_turns?: number;
  duration_ms?: number;
  modelUsage?: Record<string, { inputTokens?: number; cacheCreationInputTokens?: number; cacheReadInputTokens?: number; outputTokens?: number }>;
}

function modelUsageOf(m: Ev['modelUsage']): Record<string, Usage> {
  const out: Record<string, Usage> = {};
  for (const [id, u] of Object.entries(m ?? {})) out[id] = { input: n(u.inputTokens), cacheWrite: n(u.cacheCreationInputTokens), cacheRead: n(u.cacheReadInputTokens), output: n(u.outputTokens) };
  return out;
}

/** A gap of this long between two API calls of one agent means the prompt cache (5m TTL) had expired: the next call is a "cold wake". */
export const COLD_WAKE_GAP_MS = 5 * 60_000;

/**
 * Cache-creation tokens written by calls that came at least 5 minutes after the agent's previous call in the same session
 * (the cold-wake cost; cycle 2 T-A, orchestrator cache TTL). Calls without timestamps on both sides are skipped.
 */
export function wakeTurnTokens(turns: readonly { ts: string | null; session: number; usage: Usage }[], gapMs: number = COLD_WAKE_GAP_MS): number {
  let sum = 0;
  for (let i = 1; i < turns.length; i++) {
    const t = turns[i] as (typeof turns)[number];
    const p = turns[i - 1] as (typeof turns)[number];
    if (t.session !== p.session || t.ts === null || p.ts === null) continue;
    const gap = Date.parse(t.ts) - Date.parse(p.ts);
    if (Number.isFinite(gap) && gap >= gapMs) sum += t.usage.cacheWrite;
  }
  return sum;
}

/**
 * Usage of every model other than the agent's own, from the last result of each process: the advisor's reads (cycle 2 T-A).
 * Zero when no advisor was consulted (the CLI lists the advisor in modelUsage only after a call).
 */
export function advisorUsage(results: readonly { session: number; byModel: Record<string, Usage> }[], mainModel: string): Usage {
  const lastBySession = new Map<number, Record<string, Usage>>();
  for (const r of results) lastBySession.set(r.session, r.byModel);
  let sum = zeroUsage();
  for (const byModel of lastBySession.values()) for (const [id, u] of Object.entries(byModel)) if (id !== mainModel) sum = addUsage(sum, u);
  return sum;
}

/** Parses the stream-json log of one agent (all its session files joined, in order). Lines that are not JSON are skipped. */
export function parseCliLog(text: string): ParsedLog {
  const turns: LogTurn[] = [];
  const byId = new Map<string, LogTurn>();
  const replies = new Map<string, LogReply>();
  const messages: LogMessage[] = [];
  const results: LogResult[] = [];
  let pending: LogTurn | null = null;
  let session = -1;
  let lastSession: string | undefined;
  let sessionStarted = false;

  const turnFor = (id: string, usage: Usage, exact: boolean, ts: string | null): LogTurn => {
    const known = byId.get(id);
    if (known) return known;
    const t: LogTurn = { index: turns.length, messageId: id, ts, usage, outputExact: exact, stopReason: null, toolUses: [], textChars: 0, thinking: false, session, firstOfSession: !sessionStarted };
    sessionStarted = true;
    turns.push(t);
    byId.set(id, t);
    return t;
  };

  for (const line of text.split('\n')) {
    if (line === '') continue;
    let e: Ev;
    try {
      e = JSON.parse(line) as Ev;
    } catch {
      continue;
    }
    if (typeof e.session_id === 'string' && e.session_id !== lastSession) {
      lastSession = e.session_id;
      session++;
      sessionStarted = false;
    }
    if (e.type === 'stream_event' && e.event) {
      const ev = e.event;
      if (ev.type === 'message_start' && ev.message?.id) {
        pending = turnFor(ev.message.id, fromRaw(ev.message.usage), false, null);
      } else if (ev.type === 'message_delta' && pending) {
        if (ev.usage) pending.usage = { ...pending.usage, output: n(ev.usage.output_tokens) };
        pending.outputExact = true;
        pending.stopReason = ev.delta?.stop_reason ?? pending.stopReason;
      }
    } else if (e.type === 'assistant' && e.message?.id) {
      const t = turnFor(e.message.id, fromRaw(e.message.usage), false, e.timestamp ?? null);
      if (t.ts === null) t.ts = e.timestamp ?? null;
      if (!t.outputExact) t.usage = { ...t.usage, output: Math.max(t.usage.output, n(e.message.usage?.output_tokens)) };
      if (Array.isArray(e.message.content)) {
        for (const b of e.message.content as { type?: string; id?: string; name?: string; input?: unknown; text?: string }[]) {
          if (b.type === 'tool_use' && typeof b.id === 'string' && !t.toolUses.some((u) => u.id === b.id)) t.toolUses.push({ id: b.id, name: b.name ?? '?', input: b.input });
          else if (b.type === 'text') t.textChars += (b.text ?? '').length;
          else if (b.type === 'thinking') t.thinking = true;
        }
      }
    } else if (e.type === 'user' && e.message) {
      const c = e.message.content;
      if (typeof c === 'string') {
        messages.push(message(c, turns.length));
      } else if (Array.isArray(c)) {
        const texts: string[] = [];
        for (const b of c as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean; text?: string }[]) {
          if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
            const body = contentText(b.content);
            replies.set(b.tool_use_id, { toolUseId: b.tool_use_id, chars: body.length, head: body.slice(0, 200), isError: b.is_error === true });
          } else if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
        }
        if (texts.length > 0) messages.push(message(texts.join('\n'), turns.length));
      }
    } else if (e.type === 'result') {
      results.push({ usage: fromRaw(e.usage), costUsd: typeof e.total_cost_usd === 'number' ? e.total_cost_usd : null, numTurns: typeof e.num_turns === 'number' ? e.num_turns : null, durationMs: typeof e.duration_ms === 'number' ? e.duration_ms : null, session, byModel: modelUsageOf(e.modelUsage) });
    }
  }
  return { turns, replies, messages, results, sessions: session + 1 };
}

function message(text: string, beforeTurn: number): LogMessage {
  return { kind: messageKind(text), chars: text.length, head: text.slice(0, 200), capped: /\[cut: \d+ more characters/.test(text), beforeTurn };
}

/**
 * A log without the bulk: drops every stream_event except message_start and message_delta (the per-character deltas are ~90% of the
 * file). What `parseCliLog` needs survives, kept line by line (so the usage's `cache_creation` 5m/1h breakdown stays). run.ts writes this
 * next to each transcript so a run folder is self-contained.
 */
export function slimCliLog(text: string): string {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    if (line.includes('"type":"stream_event"') && !line.includes('"type":"message_start"') && !line.includes('"type":"message_delta"')) continue;
    out.push(line);
  }
  return out.length === 0 ? '' : `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------------------- accounting

/**
 * A group of API calls with the usage and USD they CAUSED (see accountAgent): a call's reads and output plus the cache write of what it
 * added to the context. Console/tiny/work/prefix buckets of one agent therefore add up to the agent's usage and USD.
 */
export interface Bucket {
  turns: number;
  usage: Usage;
  usd: number;
}
const emptyBucket = (): Bucket => ({ turns: 0, usage: zeroUsage(), usd: 0 });
function addTurn(b: Bucket, usage: Usage, usd: number): void {
  b.turns++;
  b.usage = addUsage(b.usage, usage);
  b.usd += usd;
}
function addBucket(a: Bucket, b: Bucket): void {
  a.turns += b.turns;
  a.usage = addUsage(a.usage, b.usage);
  a.usd += b.usd;
}

/** The console tools by name. Anything else under `mcp__console__` is reported under its own name. */
export const CONSOLE_TOOL_NAMES = ['milestones', 'request', 'finish', 'spawn', 'message', 'handoff_note', 'team'] as const;

/**
 * Console tools whose calls are never waste: `team` returns one status line per worker, an orchestrator polls it with the same (empty)
 * input again and again while it waits, and every poll is a console-only call (group A "console-only" bucket) by design. Neither an
 * `error:` reply nor a repeat of the same call makes it a refused-finish / console-error / resent call.
 */
const NEVER_WASTE_TOOLS: readonly string[] = ['team'];
const neverWaste = (toolName: string): boolean => NEVER_WASTE_TOOLS.includes(consoleToolOf(toolName) ?? '');

export function consoleToolOf(name: string): string | null {
  const m = /^mcp__console__(.+)$/.exec(name);
  return m ? (m[1] as string) : null;
}

interface ConsoleToolStats {
  calls: number;
  /** API calls (turns) that contained at least one call of this tool, counted once each. */
  turns: number;
  /** ... of which every tool use in the turn was a console tool: the extra API call the console caused on its own. */
  soloTurns: number;
  /** Usage and USD of those turns (each turn once per tool; a turn with two different tools counts under both). */
  turnBucket: Bucket;
  soloBucket: Bucket;
  /** Characters of the call arguments (JSON) and of the replies. */
  inputChars: number;
  replyChars: number;
  /** Replies that were errors. */
  errors: number;
  /** Estimated reply tokens (chars / 4) times the API calls that came after the reply: cache-read tokens the reply keeps costing. */
  carriedReadTokens: number;
}
const emptyTool = (): ConsoleToolStats => ({ calls: 0, turns: 0, soloTurns: 0, turnBucket: emptyBucket(), soloBucket: emptyBucket(), inputChars: 0, replyChars: 0, errors: 0, carriedReadTokens: 0 });

interface NoticeStats {
  count: number;
  chars: number;
  maxChars: number;
  /** Messages cut by the 8,000 character cap. */
  capped: number;
  /** Estimated tokens (chars / 4) times the API calls that came after the message. */
  carriedReadTokens: number;
}
const emptyNotice = (): NoticeStats => ({ count: 0, chars: 0, maxChars: 0, capped: 0, carriedReadTokens: 0 });

type TinyKind = 'closing' | 'waiting' | 'other';
export type WasteKind = 'refusedFinish' | 'consoleError' | 'slip' | 'resent';

/** (The buckets here hold the calls' own billed usage and USD, as the API reports it: the write belongs to the call that paid it.) */
interface CacheBreakStats {
  /** Calls after the first of a session that wrote more than 2,000 tokens to the cache. */
  bigWrites: Bucket;
  /** ... by what most likely filled the write: the previous call's own output, a tool result, an injected message, or none of them. */
  bigWriteCauses: { ownOutput: number; toolResult: number; message: number; other: number };
  /** Calls whose cache read was below half of what the previous call had in the cache (the prefix did not match). */
  misses: Bucket;
}

export type AgentRole = 'orchestrator' | 'subagent' | 'peer';

export interface AgentAccount {
  agentId: string;
  name: string;
  role: AgentRole;
  model: string;
  /** 'cli-log': per API call from the stream-json log. 'transcript': totals and call counts only (turn buckets are empty). */
  source: 'cli-log' | 'transcript';
  usage: Usage;
  /** API calls. For source 'transcript' an estimate: tool calls + turn ends. */
  apiTurns: number;
  /** CLI results (user messages processed). */
  cliTurns: number;
  /** The CLI's cost for this agent, or null when not stored. */
  costUsd: number | null;
  /** The cost the numbers below are scaled to: costUsd, or the list-price estimate when none is stored. */
  usd: number;
  /** Sum of usage over the transcript's turn_end items, when given: should equal `usage`. */
  turnEndUsage: Usage | null;
  /** The first API call of the agent: its input side is the fixed prefix (system prompt, tool schemas, protocol note, first prompt). Summed in groups. */
  firstCall: Usage;
  consoleTools: Record<string, ConsoleToolStats>;
  /**
   * Where the agent's USD went, as a partition: `prefix` + `consoleTurns` + `tiny` + `work` = `usd`. The first API call of a session counts its
   * input side (the fixed prefix: system prompt, tool schemas, protocol note, first prompt) under `prefix`. The usage of every bucket is what its calls caused.
   */
  prefix: Bucket;
  /** Turns with no console call that are not tiny: the agent's own work (file tools, answers). */
  work: Bucket;
  /** Turns with at least one console call, each once. */
  consoleTurns: Bucket;
  /** Turns whose tool uses were all console calls. */
  consoleSolo: Bucket;
  notices: Record<MessageKind, NoticeStats>;
  /** Assistant calls under 150 output tokens with no tool use. */
  tiny: Record<TinyKind, Bucket>;
  /** Calls whose tool uses were all waste (error replies, refused finish, malformed input, repeated console calls). */
  waste: Bucket;
  /** Waste calls by kind (a turn can hold several). */
  wasteCalls: Record<WasteKind, number>;
  cache: CacheBreakStats;
  /** Report fields (T-F prints these): cache-creation tokens on calls after a >=5 min gap, and the advisor model's usage (zero without one). */
  wakeTurnTokens: number;
  advisor: Usage;
}

export interface AgentMeta {
  agentId: string;
  name: string;
  role: AgentRole;
  model: string;
  /** The CLI's cost for the agent (AgentSummary.status.costUsd, or the sum of turn_end costUsd). */
  costUsd?: number | null;
  /** The transcript's turn_end usages, for the reconciliation check. */
  turnEndUsage?: Usage | null;
}

const TINY_OUTPUT_TOKENS = 150;
const BIG_CACHE_WRITE = 2000;
const CHARS_PER_TOKEN = 4;

function emptyAccount(meta: AgentMeta, source: AgentAccount['source']): AgentAccount {
  return {
    agentId: meta.agentId,
    name: meta.name,
    role: meta.role,
    model: meta.model,
    source,
    usage: zeroUsage(),
    apiTurns: 0,
    cliTurns: 0,
    costUsd: meta.costUsd ?? null,
    usd: 0,
    turnEndUsage: meta.turnEndUsage ?? null,
    firstCall: zeroUsage(),
    consoleTools: {},
    prefix: emptyBucket(),
    work: emptyBucket(),
    consoleTurns: emptyBucket(),
    consoleSolo: emptyBucket(),
    notices: { console: emptyNotice(), result: emptyNotice(), message: emptyNotice(), user: emptyNotice() },
    tiny: { closing: emptyBucket(), waiting: emptyBucket(), other: emptyBucket() },
    waste: emptyBucket(),
    wasteCalls: { refusedFinish: 0, consoleError: 0, slip: 0, resent: 0 },
    cache: { bigWrites: emptyBucket(), bigWriteCauses: { ownOutput: 0, toolResult: 0, message: 0, other: 0 }, misses: emptyBucket() },
    wakeTurnTokens: 0,
    advisor: zeroUsage(),
  };
}

const tool = (acc: AgentAccount, name: string): ConsoleToolStats => (acc.consoleTools[name] ??= emptyTool());

/** Why a reply is waste, or null: `error:` from the console, `<tool_use_error>` (the call never reached the tool). */
export function replyWaste(toolName: string, reply: LogReply | undefined): WasteKind | null {
  if (!reply || neverWaste(toolName)) return null;
  const head = reply.head.trimStart();
  if (head.startsWith('<tool_use_error>')) return 'slip';
  if (head.startsWith('error:') && consoleToolOf(toolName) !== null) return toolName.endsWith('__finish') ? 'refusedFinish' : 'consoleError';
  return null;
}

const callKey = (u: LogToolUse): string => `${u.name}\u0000${JSON.stringify(u.input)}`;

/** Per-call accounting of one agent from its parsed stream-json log. */
export function accountAgent(meta: AgentMeta, log: ParsedLog): AgentAccount {
  const acc = emptyAccount(meta, 'cli-log');
  const { turns } = log;
  for (const t of turns) acc.usage = addUsage(acc.usage, t.usage);
  acc.apiTurns = turns.length;
  acc.cliTurns = log.results.length;
  acc.firstCall = turns[0]?.usage ?? zeroUsage();
  acc.wakeTurnTokens = wakeTurnTokens(turns);
  acc.advisor = advisorUsage(log.results, meta.model);
  // Cache writes are priced by their TTL: the log's 5m/1h breakdown when it has one, else the role's fallback (see `fallbackTtl`).
  const ttl = fallbackTtl(meta.role);
  const list = listUsd(meta.model, acc.usage, ttl);
  acc.usd = acc.costUsd ?? list;
  // Each call's share of the agent's cost: list price of the call, scaled so the calls add up to the CLI's total.
  const scale = acc.costUsd !== null && list > 0 ? acc.costUsd / list : 1;
  const usdOf = (u: Usage): number => listUsd(meta.model, u, ttl) * scale;
  const later = (i: number): number => turns.length - 1 - i;

  const seen = new Set<string>();
  for (const t of turns) {
    // What the call CAUSED, so that the buckets partition the agent's usage: its own reads and uncached input, its output, and the cache
    // write of what it added to the context (its output and the tool results it provoked), which the API bills on the NEXT call. The
    // first call of a session is split: its input side is the fixed prefix, only its output and the next write are its own.
    const next = turns[t.index + 1];
    const nextWrite = next && next.session === t.session ? cacheWriteOf(next.usage) : { cacheWrite: 0 };
    const body: Usage = { input: t.firstOfSession ? 0 : t.usage.input, ...nextWrite, cacheRead: t.firstOfSession ? 0 : t.usage.cacheRead, output: t.usage.output };
    const usd = usdOf(body);
    if (t.firstOfSession) {
      const prefixPart: Usage = { ...t.usage, output: 0 };
      addTurn(acc.prefix, prefixPart, usdOf(prefixPart));
    }
    const uses = t.toolUses;
    const consoleUses = uses.filter((u) => consoleToolOf(u.name) !== null);
    const solo = uses.length > 0 && consoleUses.length === uses.length;
    if (consoleUses.length > 0) {
      addTurn(acc.consoleTurns, body, usd);
      if (solo) addTurn(acc.consoleSolo, body, usd);
    }
    // per console tool
    const counted = new Set<string>();
    for (const u of consoleUses) {
      const name = consoleToolOf(u.name) as string;
      const s = tool(acc, name);
      const reply = log.replies.get(u.id);
      s.calls++;
      s.inputChars += JSON.stringify(u.input ?? {}).length;
      s.replyChars += reply?.chars ?? 0;
      if (reply && replyWaste(u.name, reply) !== null) s.errors++;
      s.carriedReadTokens += Math.ceil((reply?.chars ?? 0) / CHARS_PER_TOKEN) * later(t.index);
      if (!counted.has(name)) {
        counted.add(name);
        s.turns++;
        addTurn(s.turnBucket, body, usd);
        if (solo) {
          s.soloTurns++;
          addTurn(s.soloBucket, body, usd);
        }
      }
    }
    // tiny turns: a short reply that calls nothing
    const tiny = uses.length === 0 && t.usage.output < TINY_OUTPUT_TOKENS;
    if (consoleUses.length === 0 && !tiny) addTurn(acc.work, body, usd);
    if (tiny) {
      const prev = turns[t.index - 1];
      const prevNames = (prev?.toolUses ?? []).map((u) => u.name);
      const kind: TinyKind = prevNames.some((x) => x.endsWith('__finish')) ? 'closing' : prevNames.some((x) => x.endsWith('__spawn') || x.endsWith('__request')) ? 'waiting' : 'other';
      addTurn(acc.tiny[kind], body, usd);
    }
    // waste
    if (uses.length > 0) {
      let wasteCalls = 0;
      for (const u of uses) {
        const kind = replyWaste(u.name, log.replies.get(u.id)) ?? (consoleToolOf(u.name) !== null && !neverWaste(u.name) && seen.has(callKey(u)) ? 'resent' : null);
        if (kind !== null) {
          wasteCalls++;
          acc.wasteCalls[kind]++;
        }
      }
      if (wasteCalls === uses.length) addTurn(acc.waste, body, usd);
      // a call that failed may be sent again (the retry is not a repeat): only calls that went through count as seen
      for (const u of uses) if (consoleToolOf(u.name) !== null && replyWaste(u.name, log.replies.get(u.id)) === null) seen.add(callKey(u));
    }
    // cache: only calls after the first of their session
    const prev = turns[t.index - 1];
    if (!t.firstOfSession && prev && prev.session === t.session) {
      if (t.usage.cacheWrite > BIG_CACHE_WRITE) {
        addTurn(acc.cache.bigWrites, t.usage, usdOf(t.usage));
        const replyTokens = prev.toolUses.reduce((sum, u) => sum + (log.replies.get(u.id)?.chars ?? 0), 0) / CHARS_PER_TOKEN;
        const messageTokens = log.messages.filter((m) => m.beforeTurn === t.index).reduce((sum, m) => sum + m.chars, 0) / CHARS_PER_TOKEN;
        const candidates: [keyof CacheBreakStats['bigWriteCauses'], number][] = [['ownOutput', prev.usage.output], ['toolResult', replyTokens], ['message', messageTokens]];
        const [cause, size] = candidates.reduce((best, c) => (c[1] > best[1] ? c : best));
        acc.cache.bigWriteCauses[size >= 0.5 * t.usage.cacheWrite ? cause : 'other']++;
      }
      if (t.usage.cacheRead < 0.5 * (prev.usage.cacheRead + prev.usage.cacheWrite)) addTurn(acc.cache.misses, t.usage, usdOf(t.usage));
    }
  }
  for (const m of log.messages) {
    const s = acc.notices[m.kind];
    s.count++;
    s.chars += m.chars;
    s.maxChars = Math.max(s.maxChars, m.chars);
    if (m.capped) s.capped++;
    s.carriedReadTokens += Math.ceil(m.chars / CHARS_PER_TOKEN) * Math.max(0, turns.length - m.beforeTurn);
  }
  return acc;
}

/** The fallback when an agent has no CLI log: totals from the transcript's turn_end items, call counts from its tool calls. No turn buckets. */
export function accountFromTranscript(meta: AgentMeta, items: readonly TranscriptItem[]): AgentAccount {
  const acc = emptyAccount(meta, 'transcript');
  let cost = 0;
  const names = new Map<string, string>();
  for (const it of items) {
    if (it.kind === 'turn_end') {
      acc.usage = addUsage(acc.usage, { input: it.usage.input, cacheWrite: it.usage.cacheCreation, cacheRead: it.usage.cacheRead, output: it.usage.output });
      acc.cliTurns++;
      cost += it.costUsd;
    } else if (it.kind === 'tool_call') {
      acc.apiTurns++;
      names.set(it.toolUseId, it.name);
      const c = consoleToolOf(it.name);
      if (c !== null) {
        const s = tool(acc, c);
        s.calls++;
        s.inputChars += JSON.stringify(it.input).length;
      }
    } else if (it.kind === 'tool_result') {
      const name = names.get(it.toolUseId);
      const c = name ? consoleToolOf(name) : null;
      if (name && c !== null) {
        const s = tool(acc, c);
        s.replyChars += it.fullLength;
        if (replyWaste(name, { toolUseId: it.toolUseId, chars: it.fullLength, head: it.preview, isError: !it.ok }) !== null) s.errors++;
      }
    } else if (it.kind === 'user_message') {
      const k = messageKind(it.text);
      const s = acc.notices[k];
      s.count++;
      s.chars += it.text.length;
      s.maxChars = Math.max(s.maxChars, it.text.length);
      if (/\[cut: \d+ more characters/.test(it.text)) s.capped++;
    }
  }
  acc.apiTurns += acc.cliTurns;
  acc.costUsd = meta.costUsd ?? (cost > 0 ? cost : null);
  acc.usd = acc.costUsd ?? listUsd(meta.model, acc.usage, fallbackTtl(meta.role));
  return acc;
}

/** Adds accounts together (an AgentAccount whose name says what it is). Counters add; maxima take the maximum. */
export function sumAccounts(list: readonly AgentAccount[], name: string, role: AgentRole = 'orchestrator'): AgentAccount {
  const first = list[0];
  const out = emptyAccount({ agentId: name, name, role, model: first?.model ?? '' }, list.every((a) => a.source === 'cli-log') ? 'cli-log' : 'transcript');
  let anyCost = false;
  let cost = 0;
  let turnEnd = zeroUsage();
  let haveTurnEnd = list.length > 0;
  for (const a of list) {
    out.usage = addUsage(out.usage, a.usage);
    out.apiTurns += a.apiTurns;
    out.cliTurns += a.cliTurns;
    out.firstCall = addUsage(out.firstCall, a.firstCall);
    out.wakeTurnTokens += a.wakeTurnTokens;
    out.advisor = addUsage(out.advisor, a.advisor);
    out.usd += a.usd;
    if (a.costUsd !== null) {
      anyCost = true;
      cost += a.costUsd;
    }
    if (a.turnEndUsage) turnEnd = addUsage(turnEnd, a.turnEndUsage);
    else haveTurnEnd = false;
    for (const [k, s] of Object.entries(a.consoleTools)) {
      const o = tool(out, k);
      o.calls += s.calls;
      o.turns += s.turns;
      o.soloTurns += s.soloTurns;
      addBucket(o.turnBucket, s.turnBucket);
      addBucket(o.soloBucket, s.soloBucket);
      o.inputChars += s.inputChars;
      o.replyChars += s.replyChars;
      o.errors += s.errors;
      o.carriedReadTokens += s.carriedReadTokens;
    }
    addBucket(out.prefix, a.prefix);
    addBucket(out.work, a.work);
    addBucket(out.consoleTurns, a.consoleTurns);
    addBucket(out.consoleSolo, a.consoleSolo);
    for (const k of Object.keys(out.notices) as MessageKind[]) {
      const o = out.notices[k];
      const s = a.notices[k];
      o.count += s.count;
      o.chars += s.chars;
      o.maxChars = Math.max(o.maxChars, s.maxChars);
      o.capped += s.capped;
      o.carriedReadTokens += s.carriedReadTokens;
    }
    for (const k of Object.keys(out.tiny) as TinyKind[]) addBucket(out.tiny[k], a.tiny[k]);
    addBucket(out.waste, a.waste);
    for (const k of Object.keys(out.wasteCalls) as WasteKind[]) out.wasteCalls[k] += a.wasteCalls[k];
    addBucket(out.cache.bigWrites, a.cache.bigWrites);
    addBucket(out.cache.misses, a.cache.misses);
    for (const k of Object.keys(out.cache.bigWriteCauses) as (keyof CacheBreakStats['bigWriteCauses'])[]) out.cache.bigWriteCauses[k] += a.cache.bigWriteCauses[k];
  }
  out.costUsd = anyCost ? cost : null;
  out.turnEndUsage = haveTurnEnd ? turnEnd : null;
  return out;
}

export interface RunAccount {
  /** Folder of the run relative to the round folder, forward slashes, e.g. `cafe-late/sonnet-1`. */
  dir: string;
  scenario: string;
  /** The orchestrator model. */
  model: string;
  agents: AgentAccount[];
  /** Everything, and the three groups. `subagents` and `peers` are zero accounts when there are none. */
  total: AgentAccount;
  orchestrator: AgentAccount;
  subagents: AgentAccount;
  peers: AgentAccount;
}

export function accountRun(head: { dir: string; scenario: string; model: string }, agents: readonly AgentAccount[]): RunAccount {
  const group = (role: AgentRole): AgentAccount => sumAccounts(agents.filter((a) => a.role === role), role, role);
  return { ...head, agents: [...agents], total: sumAccounts(agents, 'all'), orchestrator: group('orchestrator'), subagents: group('subagent'), peers: group('peer') };
}

// ---------------------------------------------------------------------------------------------------------------- derived figures

/** Fractions that are safe against empty runs. */
export const share = (part: number, whole: number): number => (whole <= 0 ? 0 : part / whole);

/** Share of the model's input-side tokens that were cache reads. */
export const cacheReadShare = (u: Usage): number => share(u.cacheRead, inputSide(u));

/** All console calls of an account. */
export const consoleCalls = (a: AgentAccount): number => Object.values(a.consoleTools).reduce((s, t) => s + t.calls, 0);

/** Waste calls of all kinds. */
export const wasteCallCount = (a: AgentAccount): number => Object.values(a.wasteCalls).reduce((s, v) => s + v, 0);

export const tinyBucket = (a: AgentAccount): Bucket => {
  const b = emptyBucket();
  for (const k of Object.keys(a.tiny) as TinyKind[]) addBucket(b, a.tiny[k]);
  return b;
};
