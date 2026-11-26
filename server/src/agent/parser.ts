import type {
  NewTranscriptItem,
  OutageKind,
  TranscriptDelta,
  TurnUsage,
  UsageWindow,
  UserImageBlock,
} from '@console/shared';
import { computedCostUsd } from './pricing.js';

/**
 * Event accounting over raw `claude -p --output-format stream-json --verbose` lines.
 *
 * `EventParser` is deterministic: it reads no clock (callers pass `nowMs`) and does no I/O. It keeps only
 * per-turn bookkeeping (cleared at each `result`) plus a few counters, so memory stays bounded. Event shapes:
 * docs/research/mcp-overhead.md. Rules implemented here:
 *
 * - Lines that are not JSON, or have an unknown `type`, are logged and skipped. `feed` never throws.
 * - One API response arrives as one `assistant` event PER CONTENT BLOCK, all sharing `message.id` and the same
 *   `usage`. Transcript items are made per block (deduped by event uuid); tokens and context are counted once per
 *   `message.id`.
 * - Events with a non-null `parent_tool_use_id` (subagents) never touch context, nor the turn's output true-up.
 * - context = input + cache_creation + cache_read of the latest main-loop assistant message.
 * - `assistant.message.usage.output_tokens` is a placeholder. The final count comes from the streamed
 *   `message_delta` (partial messages on) or, at the latest, is trued up against `result.usage.output_tokens`.
 * - `result.modelUsage` / `total_cost_usd` are cumulative per process. See `computeCumulativeDelta`.
 */

export const PREVIEW_CHARS = 4000;

export interface Cumulative {
  costUsd: number;
  /** input + output + cache read + cache creation, summed over every model in modelUsage. */
  tokens: number;
}

export interface TokenRecord {
  messageId: string;
  /** Epoch ms. */
  ts: number;
  model: string;
  input: number;
  cacheCreation: number;
  cacheRead: number;
  output: number;
  /** input + cacheCreation + cacheRead */
  inputSide: number;
  /** False for subagent requests. */
  mainLoop: boolean;
}

export interface TurnSummary {
  /** Per-turn usage from `result.usage` (over-counts context; for accounting only). */
  usage: TurnUsage;
  durationMs: number | null;
  isError: boolean;
  /** The result event's subtype ("success", "error_max_turns", ...); '' when absent. */
  subtype: string;
  /** The result event's terminal_reason; null when absent. */
  terminalReason: string | null;
  /** The result event's `result` string: the turn's final assistant text, or the error message when `isError`. Empty when absent. */
  resultText: string;
  /** Cumulative figures as reported by this process. */
  cumulative: Cumulative;
  /** Spend attributable to this turn (and any compaction it triggered). */
  costDeltaUsd: number;
  tokensDelta: number;
  /** True when the first result of a resumed process was judged to include the previous process's totals. */
  cumulativeIncludesPrior: boolean;
}

/** What the CLI's result text says when the plan refused a request ("You've hit your session limit · resets 10:50am ..."). */
const USAGE_LIMIT_TEXT = /hit your (session |weekly |usage )?limit|usage limit reached|error type rate_limit|HTTP 429/i;

/**
 * The kind of plan limit an error turn reports, or null when its text is not a usage limit. A rate_limit_event status alone
 * (`allowed`, `allowed_warning`) never is one: only a refused request.
 */
export function usageLimitKind(resultText: string): 'five_hour' | 'weekly' | null {
  if (!USAGE_LIMIT_TEXT.test(resultText)) return null;
  return /weekly/i.test(resultText) ? 'weekly' : 'five_hour';
}

/** The CLI is not signed in (an expired OAuth session or token, no login, a bad key). */
const SIGNED_OUT_TEXT = /failed to authenticate|oauth\b.*\bexpired|re-authenticate|not logged in|please run \/login|invalid api key|authentication_error|API Error: 401\b/i;
/** The API could not be reached (no internet, DNS, a refused or dropped connection). */
const OFFLINE_TEXT = /can['’]t reach the API server|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network error|connection error/i;

/**
 * The outage an error text reports, or null: 'signed_out' when the CLI is not signed in, 'offline' when the API could not be
 * reached. A usage-limit text is never an outage, and an ordinary API error (a 500, overloaded) is null.
 */
export function outageKind(text: string): OutageKind | null {
  if (usageLimitKind(text) !== null) return null;
  if (SIGNED_OUT_TEXT.test(text)) return 'signed_out';
  if (OFFLINE_TEXT.test(text)) return 'offline';
  return null;
}

export interface RateLimitWindows {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
}

export interface ParseOutput {
  items: NewTranscriptItem[];
  deltas: TranscriptDelta[];
  /** Upserts keyed by messageId (a record can be re-emitted with a corrected `output`). */
  tokenRecords: TokenRecord[];
  context?: number;
  contextWindow?: number;
  rateLimit?: RateLimitWindows;
  turnEnded?: TurnSummary;
  init?: { sessionId: string; model: string };
  /** Fast mode as the CLI reports it in `system/init` and `result` (`fast_mode_state`, `fast_mode_disabled_reason`). */
  fastMode?: { state: string; reason: string | null };
  /** True when the line was dropped (not JSON, no type, unknown type, or malformed). */
  skipped?: boolean;
}

export interface ParserOptions {
  /**
   * Cumulative totals last reported for this session by a previous process, if this process resumes it.
   * Used to decide whether this process's cumulative figures include the earlier ones.
   */
  baseline?: Cumulative | null;
  log?: (message: string) => void;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** `fast_mode_state` / `fast_mode_disabled_reason` as found on init and result events, if present. */
export function fastModeOf(ev: Json): { state: string; reason: string | null } | null {
  if (typeof ev.fast_mode_state !== 'string') return null;
  return { state: ev.fast_mode_state, reason: typeof ev.fast_mode_disabled_reason === 'string' ? ev.fast_mode_disabled_reason : null };
}

export function sumUsage(u: TurnUsage): number {
  return u.input + u.cacheCreation + u.cacheRead + u.output;
}

function readUsage(u: unknown): TurnUsage {
  const o = isObject(u) ? u : {};
  return {
    input: num(o.input_tokens),
    cacheCreation: num(o.cache_creation_input_tokens),
    cacheRead: num(o.cache_read_input_tokens),
    output: num(o.output_tokens),
  };
}

/** Sum of the four token kinds over every model in `modelUsage`. */
export function sumModelUsageTokens(modelUsage: unknown): number {
  if (!isObject(modelUsage)) return 0;
  let total = 0;
  for (const entry of Object.values(modelUsage)) {
    if (!isObject(entry)) continue;
    total += num(entry.inputTokens) + num(entry.outputTokens) + num(entry.cacheReadInputTokens) + num(entry.cacheCreationInputTokens);
  }
  return total;
}

export interface CumulativeDelta {
  costDeltaUsd: number;
  tokensDelta: number;
  includesPrior: boolean;
}

/**
 * Turns the process-cumulative figures of one `result` into deltas.
 *
 * Within one process, `modelUsage` and `total_cost_usd` only grow, so delta = current - previous. A RESUMED
 * process may start its counters from the earlier process's totals (observed for cost: docs/research/mcp-overhead.md
 * 2.5; unverified for tokens). On the first result of a process we therefore decide between two readings:
 *   - not included: this turn's tokens are the full cumulative figure (previous = 0)
 *   - included:     this turn's tokens are cumulative - baseline (previous = baseline)
 * and pick the one whose token delta is closer to the turn's own `result.usage` total (`turnTokens`), which is
 * per-turn and therefore reliable. Cost deltas then use the same reading.
 *
 * @param previous cumulative of the previous result in this process, or null for the first result
 */
export function computeCumulativeDelta(
  current: Cumulative,
  previous: Cumulative | null,
  baseline: Cumulative | null,
  turnTokens: number,
): CumulativeDelta {
  let prev = previous;
  let includesPrior = false;
  if (prev === null) {
    if (baseline && baseline.tokens > 0) {
      const asIncluded = Math.abs(current.tokens - baseline.tokens - turnTokens);
      const asFresh = Math.abs(current.tokens - turnTokens);
      includesPrior = asIncluded < asFresh;
    }
    prev = includesPrior && baseline ? baseline : { costUsd: 0, tokens: 0 };
  }
  return {
    costDeltaUsd: Math.max(0, current.costUsd - prev.costUsd),
    tokensDelta: Math.max(0, current.tokens - prev.tokens),
    includesPrior,
  };
}

/** Flattens a tool_result `content` (string, or blocks) into plain text. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      if (!isObject(b)) return '';
      if (b.type === 'text') return str(b.text);
      if (b.type === 'tool_reference') return `[tool_reference ${str(b.tool_name)}]`;
      return `[${str(b.type) || 'block'}]`;
    })
    .join('\n');
}

export function truncatePreview(text: string, max = PREVIEW_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** Epoch seconds, epoch ms or an ISO string to an ISO string. */
export function normalizeResetsAt(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString();
  return null;
}

function readWindow(w: unknown): UsageWindow | null {
  if (!isObject(w) || typeof w.utilization !== 'number') return null;
  const resetsAt = normalizeResetsAt(w.resetsAt);
  return resetsAt ? { utilization: w.utilization, resetsAt } : null;
}

export class EventParser {
  private readonly log: (message: string) => void;
  private readonly baseline: Cumulative | null;

  // ---- long-lived state ----
  private ctx = 0;
  private window: number | null = null;
  private modelId: string | null = null;
  private session: string | null = null;
  private windows: RateLimitWindows = { fiveHour: null, sevenDay: null };
  private previousCumulative: Cumulative | null = null;
  private lastCumulative: Cumulative | null = null;
  private compactionCount = 0;
  private skipped = 0;
  private readonly unknownTypes = new Set<string>();

  // ---- per-turn state, cleared at each result ----
  private seenMessageIds = new Set<string>();
  private seenUuids = new Set<string>();
  private records = new Map<string, TokenRecord>();
  private turnMainMessageIds: string[] = [];
  private streamOutputs = new Map<string, number>();
  private blockCounter = new Map<string, number>();
  private thinkingStarts = new Map<string, number>();
  private streamMessageId: string | null = null;
  private toolStarts = new Map<string, number>();

  constructor(options: ParserOptions = {}) {
    this.log = options.log ?? (() => undefined);
    this.baseline = options.baseline ?? null;
  }

  get contextTokens(): number {
    return this.ctx;
  }
  get contextWindow(): number | null {
    return this.window;
  }
  get model(): string | null {
    return this.modelId;
  }
  get sessionId(): string | null {
    return this.session;
  }
  get rateLimit(): RateLimitWindows {
    return this.windows;
  }
  /** Cumulative totals as last reported by this process, or null before the first result. */
  get cumulative(): Cumulative | null {
    return this.lastCumulative;
  }
  get compactions(): number {
    return this.compactionCount;
  }
  get skippedLines(): number {
    return this.skipped;
  }

  feed(line: string, nowMs: number): ParseOutput {
    const out: ParseOutput = { items: [], deltas: [], tokenRecords: [] };
    const trimmed = line.trim();
    if (!trimmed) return out;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return this.skip(out, `non-JSON line: ${trimmed.slice(0, 120)}`);
    }
    if (!isObject(parsed) || typeof parsed.type !== 'string') {
      return this.skip(out, `JSON line without a type: ${trimmed.slice(0, 120)}`);
    }
    try {
      switch (parsed.type) {
        case 'system':
          this.onSystem(parsed, nowMs, out);
          break;
        case 'assistant':
          this.onAssistant(parsed, nowMs, out);
          break;
        case 'user':
          this.onUser(parsed, nowMs, out);
          break;
        case 'result':
          this.onResult(parsed, nowMs, out);
          break;
        case 'rate_limit_event':
          this.onRateLimit(parsed, out);
          break;
        case 'stream_event':
          this.onStream(parsed, nowMs, out);
          break;
        default:
          if (!this.unknownTypes.has(parsed.type)) {
            this.unknownTypes.add(parsed.type);
            this.log(`unknown event type "${parsed.type}" (skipping; further ones are silent)`);
          }
          out.skipped = true;
          this.skipped++;
      }
    } catch (err) {
      return this.skip(out, `failed to handle ${parsed.type} event: ${err instanceof Error ? err.message : String(err)}`);
    }
    return out;
  }

  private skip(_out: ParseOutput, why: string): ParseOutput {
    this.skipped++;
    this.log(why);
    return { items: [], deltas: [], tokenRecords: [], skipped: true };
  }

  // ---- system ----

  private onSystem(ev: Json, nowMs: number, out: ParseOutput): void {
    const ts = eventIso(ev, nowMs);
    switch (ev.subtype) {
      case 'init': {
        this.session = str(ev.session_id) || this.session;
        this.modelId = str(ev.model) || this.modelId;
        if (this.session && this.modelId) out.init = { sessionId: this.session, model: this.modelId };
        const fast = fastModeOf(ev);
        if (fast) out.fastMode = fast;
        return;
      }
      case 'status': {
        if (ev.status === 'compacting') out.items.push({ kind: 'status', ts, status: 'compacting' });
        else if (ev.status === null && typeof ev.compact_result === 'string') {
          out.items.push({ kind: 'status', ts, status: 'compacted', detail: ev.compact_result });
        }
        return;
      }
      case 'compact_boundary': {
        const meta = isObject(ev.compact_metadata) ? ev.compact_metadata : {};
        const post = num(meta.post_tokens);
        this.compactionCount++;
        this.ctx = post;
        out.context = post;
        out.items.push({
          kind: 'compaction',
          ts,
          trigger: str(meta.trigger) || 'unknown',
          preTokens: num(meta.pre_tokens),
          postTokens: post,
          durationMs: typeof meta.duration_ms === 'number' ? meta.duration_ms : null,
        });
        return;
      }
      default:
        return; // thinking_tokens, commands_changed, ...: ignorable
    }
  }

  // ---- assistant ----

  private onAssistant(ev: Json, nowMs: number, out: ParseOutput): void {
    const msg = ev.message;
    if (!isObject(msg) || !Array.isArray(msg.content)) {
      this.skipped++;
      this.log('assistant event without message.content');
      out.skipped = true;
      return;
    }
    const uuid = str(ev.uuid);
    if (uuid) {
      if (this.seenUuids.has(uuid)) return;
      this.seenUuids.add(uuid);
    }
    const messageId = str(msg.id);
    const parent = parentOf(ev);
    const ts = eventIso(ev, nowMs);
    const synthetic = msg.model === '<synthetic>';

    for (const block of msg.content) {
      if (!isObject(block)) continue;
      const blockIndex = this.blockCounter.get(messageId) ?? 0;
      this.blockCounter.set(messageId, blockIndex + 1);
      const base = parent ? { parentToolUseId: parent } : {};
      if (block.type === 'text') {
        if (synthetic) out.items.push({ kind: 'error', ts, message: str(block.text), ...base });
        else out.items.push({ kind: 'assistant_text', ts, messageId, blockIndex, text: str(block.text), ...base });
      } else if (block.type === 'thinking') {
        const startedAt = this.thinkingStarts.get(`${messageId}:${blockIndex}`);
        out.items.push({
          kind: 'thinking',
          ts,
          messageId,
          blockIndex,
          text: str(block.thinking),
          durationMs: startedAt === undefined ? null : Math.max(0, nowMs - startedAt),
          ...base,
        });
      } else if (block.type === 'tool_use') {
        const id = str(block.id);
        this.toolStarts.set(id, eventMs(ev, nowMs));
        out.items.push({
          kind: 'tool_call',
          ts,
          toolUseId: id,
          name: str(block.name),
          input: isObject(block.input) ? block.input : {},
          startedAt: ts,
          ...base,
        });
      }
    }

    if (synthetic || !messageId || this.seenMessageIds.has(messageId)) return;
    this.seenMessageIds.add(messageId);
    const usage = readUsage(msg.usage);
    const inputSide = usage.input + usage.cacheCreation + usage.cacheRead;
    if (inputSide === 0 && usage.output === 0) return;
    const record: TokenRecord = {
      messageId,
      ts: eventMs(ev, nowMs),
      model: str(msg.model),
      input: usage.input,
      cacheCreation: usage.cacheCreation,
      cacheRead: usage.cacheRead,
      output: this.streamOutputs.get(messageId) ?? usage.output,
      inputSide,
      mainLoop: !parent,
    };
    this.records.set(messageId, record);
    out.tokenRecords.push(record);
    if (!parent) {
      this.turnMainMessageIds.push(messageId);
      this.ctx = inputSide;
      out.context = inputSide;
    }
  }

  // ---- user ----

  private onUser(ev: Json, nowMs: number, out: ParseOutput): void {
    const msg = ev.message;
    if (!isObject(msg)) return;
    const ts = eventIso(ev, nowMs);
    const parent = parentOf(ev);
    const base = parent ? { parentToolUseId: parent } : {};
    const content = msg.content;

    if (typeof content === 'string') {
      // Only replayed stdin messages are real user messages. Other strings are CLI-injected
      // (compaction summary) or local command output.
      if (ev.isReplay === true && !content.startsWith('<local-command-')) {
        out.items.push({ kind: 'user_message', ts, text: content });
      }
      return;
    }
    if (!Array.isArray(content)) return;

    const texts: string[] = [];
    const images: UserImageBlock[] = [];
    for (const block of content) {
      if (!isObject(block)) continue;
      if (block.type === 'tool_result') {
        const id = str(block.tool_use_id);
        const text = toolResultText(block.content);
        const started = this.toolStarts.get(id);
        this.toolStarts.delete(id);
        out.items.push({
          kind: 'tool_result',
          ts,
          toolUseId: id,
          ok: block.is_error !== true,
          preview: truncatePreview(text),
          fullLength: text.length,
          durationMs: started === undefined ? null : Math.max(0, eventMs(ev, nowMs) - started),
          ...base,
        });
      } else if (block.type === 'text') {
        texts.push(str(block.text));
      } else if (block.type === 'image' && isObject(block.source) && block.source.type === 'base64' && typeof block.source.data === 'string') {
        images.push({ type: 'image', source: { type: 'base64', media_type: str(block.source.media_type), data: block.source.data } });
      }
    }
    if (ev.isReplay === true && (texts.length > 0 || images.length > 0)) {
      const text = texts.join('\n');
      if (!text.startsWith('<local-command-')) out.items.push({ kind: 'user_message', ts, text, ...(images.length > 0 ? { images } : {}) });
    }
  }

  // ---- result ----

  private onResult(ev: Json, nowMs: number, out: ParseOutput): void {
    const ts = eventIso(ev, nowMs);
    const usage = readUsage(ev.usage);
    const fast = fastModeOf(ev);
    if (fast) out.fastMode = fast;

    // True up the placeholder output_tokens of this turn's main-loop requests against the turn total.
    const lastId = this.turnMainMessageIds[this.turnMainMessageIds.length - 1];
    if (lastId !== undefined) {
      const recorded = this.turnMainMessageIds.reduce((s, id) => s + (this.records.get(id)?.output ?? 0), 0);
      const last = this.records.get(lastId);
      if (last && recorded !== usage.output) {
        last.output = Math.max(0, last.output + (usage.output - recorded));
        out.tokenRecords.push(last);
      }
    }

    const modelUsage = isObject(ev.modelUsage) ? ev.modelUsage : {};
    const window = this.pickContextWindow(modelUsage);
    if (window !== null) {
      this.window = window;
      out.contextWindow = window;
    }

    const cumulative: Cumulative = {
      costUsd: cumulativeCostUsd(ev.total_cost_usd, modelUsage),
      tokens: sumModelUsageTokens(modelUsage),
    };
    const delta = computeCumulativeDelta(cumulative, this.previousCumulative, this.baseline, sumUsage(usage));
    this.previousCumulative = cumulative;
    this.lastCumulative = cumulative;

    const localCommand = typeof ev.local_command === 'string' ? ev.local_command : undefined;
    const isError = ev.is_error === true;
    const resultText = str(ev.result);
    out.turnEnded = {
      usage,
      durationMs: typeof ev.duration_ms === 'number' ? ev.duration_ms : null,
      isError,
      subtype: str(ev.subtype),
      terminalReason: typeof ev.terminal_reason === 'string' ? ev.terminal_reason : null,
      resultText,
      cumulative,
      costDeltaUsd: delta.costDeltaUsd,
      tokensDelta: delta.tokensDelta,
      cumulativeIncludesPrior: delta.includesPrior,
    };
    out.items.push({
      kind: 'turn_end',
      ts,
      usage,
      durationMs: out.turnEnded.durationMs,
      isError,
      subtype: str(ev.subtype) || 'unknown',
      resultText,
      costUsd: delta.costDeltaUsd,
      ...(localCommand ? { localCommand } : {}),
    });
    if (isError) {
      out.items.push({ kind: 'error', ts, message: resultText || `turn failed (${str(ev.subtype) || 'unknown'})` });
    }
    this.clearTurnState();
  }

  /** The init model's window if present, else the first entry that reports one. */
  private pickContextWindow(modelUsage: Json): number | null {
    const own = this.modelId ? modelUsage[this.modelId] : undefined;
    const candidates = [own, ...Object.values(modelUsage)];
    for (const c of candidates) {
      if (isObject(c) && typeof c.contextWindow === 'number' && c.contextWindow > 0) return c.contextWindow;
    }
    return null;
  }

  private clearTurnState(): void {
    this.seenMessageIds = new Set();
    this.seenUuids = new Set();
    this.records = new Map();
    this.turnMainMessageIds = [];
    this.streamOutputs = new Map();
    this.blockCounter = new Map();
    this.thinkingStarts = new Map();
    this.streamMessageId = null;
    this.toolStarts = new Map();
  }

  // ---- rate limits ----

  private onRateLimit(ev: Json, out: ParseOutput): void {
    const info = isObject(ev.rate_limit_info) ? ev.rate_limit_info : null;
    const unified = info && isObject(info.unifiedWindows) ? info.unifiedWindows : null;
    if (!unified) return;
    const fiveHour = readWindow(unified.five_hour) ?? this.windows.fiveHour;
    const sevenDay = readWindow(unified.seven_day) ?? this.windows.sevenDay;
    this.windows = { fiveHour, sevenDay };
    out.rateLimit = this.windows;
  }

  // ---- partial messages ----

  private onStream(ev: Json, nowMs: number, out: ParseOutput): void {
    if (parentOf(ev)) return; // subagent streams are not shown
    const e = ev.event;
    if (!isObject(e)) return;
    switch (e.type) {
      case 'message_start': {
        const m = isObject(e.message) ? e.message : {};
        this.streamMessageId = str(m.id) || null;
        return;
      }
      case 'content_block_start': {
        const block = isObject(e.content_block) ? e.content_block : {};
        if (block.type === 'thinking' && this.streamMessageId) {
          this.thinkingStarts.set(`${this.streamMessageId}:${num(e.index)}`, nowMs);
        }
        return;
      }
      case 'content_block_delta': {
        const d = isObject(e.delta) ? e.delta : {};
        if (!this.streamMessageId) return;
        if (d.type === 'text_delta') {
          out.deltas.push({ messageId: this.streamMessageId, blockIndex: num(e.index), kind: 'text', text: str(d.text) });
        } else if (d.type === 'thinking_delta') {
          out.deltas.push({ messageId: this.streamMessageId, blockIndex: num(e.index), kind: 'thinking', text: str(d.thinking) });
        }
        return;
      }
      case 'message_delta': {
        const id = this.streamMessageId;
        const u = isObject(e.usage) ? e.usage : null;
        if (!id || !u || typeof u.output_tokens !== 'number') return;
        this.streamOutputs.set(id, u.output_tokens);
        const record = this.records.get(id);
        if (record && record.output !== u.output_tokens) {
          record.output = u.output_tokens;
          out.tokenRecords.push(record);
        }
        return;
      }
      default:
        return;
    }
  }
}

function parentOf(ev: Json): string | null {
  return typeof ev.parent_tool_use_id === 'string' && ev.parent_tool_use_id ? ev.parent_tool_use_id : null;
}

function eventMs(ev: Json, nowMs: number): number {
  const t = typeof ev.timestamp === 'string' ? Date.parse(ev.timestamp) : NaN;
  return Number.isNaN(t) ? nowMs : t;
}

function eventIso(ev: Json, nowMs: number): string {
  return new Date(eventMs(ev, nowMs)).toISOString();
}

function sumCost(modelUsage: Json): number {
  let total = 0;
  for (const entry of Object.values(modelUsage)) if (isObject(entry)) total += num(entry.costUSD);
  return total;
}

/**
 * The process-cumulative cost of a `result`: the CLI's `total_cost_usd` (or the sum of the per-model `costUSD`), except that the CLI
 * misprices claude-haiku-5-5, so that model's share is swapped for a figure computed from its token counts (see pricing.ts).
 */
export function cumulativeCostUsd(totalCostUsd: unknown, modelUsage: unknown): number {
  const usage: Json = isObject(modelUsage) ? modelUsage : {};
  let cost = typeof totalCostUsd === 'number' ? totalCostUsd : sumCost(usage);
  for (const [model, entry] of Object.entries(usage)) {
    if (!isObject(entry)) continue;
    const computed = computedCostUsd(model, {
      inputTokens: num(entry.inputTokens),
      outputTokens: num(entry.outputTokens),
      cacheReadInputTokens: num(entry.cacheReadInputTokens),
      cacheCreationInputTokens: num(entry.cacheCreationInputTokens),
    });
    if (computed !== null) cost += computed - num(entry.costUSD);
  }
  return Math.max(0, cost);
}
