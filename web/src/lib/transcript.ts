/**
 * Pure transcript logic: merging server items, optimistic user messages, streamed deltas, and turning the
 * result into a flat timeline for the chat view. No React, no I/O, so it is easy to test.
 */
import { RESULT_PREFIX, parseConsoleText } from '@console/shared';
import type {
  AssistantTextItem,
  ThinkingItem,
  ToolCallItem,
  ToolResultItem,
  TranscriptDelta,
  TranscriptItem,
} from '@console/shared';
import { formatDuration, formatTokens } from './format';

// ---- images ----

/** An image attached to a message: bytes the server sent inline, or a file on this machine that the server can serve (`/api/file`). */
export type ImageSource = { kind: 'data'; mediaType: string; data: string } | { kind: 'file'; path: string };

const NO_IMAGES: readonly ImageSource[] = Object.freeze([]);
const RASTER_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const cache = new WeakMap<object, readonly ImageSource[]>();

/** One content block `{type:'image', source:{type:'base64', media_type, data}}` or `{type:'image', source:{type:'file', path}}`. */
export function imageFromBlock(block: unknown): ImageSource | null {
  if (typeof block !== 'object' || block === null) return null;
  const b = block as { type?: unknown; source?: unknown };
  if (b.type !== 'image' || typeof b.source !== 'object' || b.source === null) return null;
  const src = b.source as { type?: unknown; media_type?: unknown; data?: unknown; path?: unknown };
  if (src.type === 'base64' && typeof src.media_type === 'string' && typeof src.data === 'string') {
    if (!RASTER_TYPES.has(src.media_type) || !BASE64_RE.test(src.data)) return null;
    return { kind: 'data', mediaType: src.media_type, data: src.data };
  }
  if (src.type === 'file' && typeof src.path === 'string' && src.path !== '') return { kind: 'file', path: src.path };
  return null;
}

/**
 * Images carried by a transcript item. The server may put them in `images` or inside a `content` array of blocks (text and image
 * blocks mixed, like the API's own message content); both are read, anything unrecognised is ignored. Cached per item object so
 * the timeline can hand the same array to memoized components on every rebuild.
 */
export function imagesOf(item: unknown): readonly ImageSource[] {
  if (typeof item !== 'object' || item === null) return NO_IMAGES;
  const hit = cache.get(item);
  if (hit) return hit;
  const o = item as { images?: unknown; content?: unknown };
  const out: ImageSource[] = [];
  for (const list of [o.images, o.content]) {
    if (!Array.isArray(list)) continue;
    for (const block of list) {
      const img = imageFromBlock(block);
      if (img) out.push(img);
    }
  }
  const result = out.length === 0 ? NO_IMAGES : out;
  cache.set(item, result);
  return result;
}

/** A user message that was sent from this browser and has not been echoed back by the CLI yet. */
export interface PendingUser {
  localId: string;
  text: string;
  /** Images pasted with the message, shown while it waits. */
  images?: readonly ImageSource[];
  /** Epoch ms when the user pressed send. */
  sentAt: number;
  /** The server (or a busy agent) will deliver it later. */
  queued: boolean;
  /** Set when the POST failed. */
  failed: string | null;
}

export interface StreamBuffer {
  messageId: string;
  blockIndex: number;
  kind: 'text' | 'thinking';
  text: string;
}

export interface TranscriptState {
  /** Confirmed items from the server: ascending seq, unique. */
  items: TranscriptItem[];
  pending: PendingUser[];
  /** In-flight streamed blocks, keyed by `messageId:blockIndex:kind`. Insertion order is stream order. */
  streams: Record<string, StreamBuffer>;
  /** Initial load state. */
  load: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** True while older items may exist below the oldest loaded seq. */
  hasMore: boolean;
  loadingMore: boolean;
}

export function emptyTranscript(): TranscriptState {
  return { items: [], pending: [], streams: {}, load: 'idle', error: null, hasMore: false, loadingMore: false };
}

/** Clock skew allowed between the browser and the CLI's timestamp on the echoed message. */
const SKEW_MS = 5000;

function sameText(a: string, b: string): boolean {
  return a.trim() === b.trim();
}

const streamKey = (messageId: string, blockIndex: number, kind: StreamBuffer['kind']) => `${messageId}:${blockIndex}:${kind}`;

/**
 * Merges server items (by seq, deduped). Newer merges also reconcile optimistic user messages: each replayed
 * user_message consumes the oldest pending message with the same text, and a final text/thinking item drops the
 * streamed buffer it replaces. A turn_end clears all buffers. `older` merges (paging upward) skip reconciliation.
 */
export function mergeItems(state: TranscriptState, incoming: readonly TranscriptItem[], opts: { older?: boolean } = {}): TranscriptState {
  if (incoming.length === 0) return state;
  const known = new Set(state.items.map((i) => i.seq));
  const fresh = incoming.filter((i) => !known.has(i.seq));
  if (fresh.length === 0) return state;

  const items = [...state.items, ...fresh].sort((a, b) => a.seq - b.seq);
  let pending = state.pending;
  let streams = state.streams;

  if (!opts.older) {
    for (const item of fresh) {
      if (item.parentToolUseId) continue;
      if (item.kind === 'user_message') {
        const at = Date.parse(item.ts);
        const idx = pending.findIndex((p) => sameText(p.text, item.text) && (Number.isNaN(at) || at >= p.sentAt - SKEW_MS));
        if (idx >= 0) pending = pending.filter((_, i) => i !== idx);
      } else if (item.kind === 'assistant_text' || item.kind === 'thinking') {
        const key = streamKey(item.messageId, item.blockIndex, item.kind === 'thinking' ? 'thinking' : 'text');
        if (key in streams) {
          streams = { ...streams };
          delete streams[key];
        }
      } else if (item.kind === 'turn_end' && Object.keys(streams).length > 0) {
        streams = {};
      }
    }
  }
  return { ...state, items, pending, streams };
}

/** Appends streamed chunks, ignoring chunks for blocks whose final item already arrived (late deltas). */
export function applyDeltas(state: TranscriptState, deltas: readonly TranscriptDelta[]): TranscriptState {
  if (deltas.length === 0) return state;
  const finals = new Set<string>();
  for (const i of state.items) {
    if (i.kind === 'assistant_text') finals.add(streamKey(i.messageId, i.blockIndex, 'text'));
    else if (i.kind === 'thinking') finals.add(streamKey(i.messageId, i.blockIndex, 'thinking'));
  }
  let streams = state.streams;
  for (const d of deltas) {
    const key = streamKey(d.messageId, d.blockIndex, d.kind);
    if (finals.has(key)) continue;
    const prev = streams[key];
    streams = {
      ...streams,
      [key]: prev ? { ...prev, text: prev.text + d.text } : { messageId: d.messageId, blockIndex: d.blockIndex, kind: d.kind, text: d.text },
    };
  }
  return streams === state.streams ? state : { ...state, streams };
}

export function addPending(state: TranscriptState, p: PendingUser): TranscriptState {
  return { ...state, pending: [...state.pending, p] };
}

export function updatePending(state: TranscriptState, localId: string, patch: Partial<Pick<PendingUser, 'queued' | 'failed'>>): TranscriptState {
  return { ...state, pending: state.pending.map((p) => (p.localId === localId ? { ...p, ...patch } : p)) };
}

export function removePending(state: TranscriptState, localId: string): TranscriptState {
  return { ...state, pending: state.pending.filter((p) => p.localId !== localId) };
}

// ---- timeline ----

export type Block =
  | { type: 'text'; key: string; item: AssistantTextItem | null; text: string; streaming: boolean }
  | { type: 'thinking'; key: string; item: ThinkingItem | null; text: string; streaming: boolean }
  | { type: 'tool'; key: string; call: ToolCallItem; result: ToolResultItem | null; images: readonly ImageSource[] }
  | { type: 'error'; key: string; message: string };

export type AgentEntry = { type: 'agent'; key: string; ts: string | null; blocks: Block[] };

export type TimelineEntry =
  | { type: 'user'; key: string; text: string; ts: string | null; pending: PendingUser | null; images: readonly ImageSource[] }
  | AgentEntry
  /** A message the console put into the stream: from another agent (`from` is its name) or a console note such as the answer to a request (`from` is null). */
  | { type: 'note'; key: string; from: string | null; body: string; ts: string | null }
  /** A subagent's result, delivered to its parent as `[result from <name>]` (docs/subagents-spec.md). `failed`: its turn ended in an error and `body` is the short reason. */
  | { type: 'result'; key: string; from: string; failed: boolean; body: string; ts: string | null }
  | { type: 'divider'; key: string; label: string; tone: 'muted' | 'danger' };

/** Flattens confirmed items, streamed buffers and optimistic messages into what the chat view renders. */
export function buildTimeline(state: TranscriptState): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const results = new Map<string, ToolResultItem>();
  for (const i of state.items) if (i.kind === 'tool_result' && !i.parentToolUseId) results.set(i.toolUseId, i);

  let cur: AgentEntry | null = null;
  const group = (key: string, ts: string | null): AgentEntry => {
    if (cur === null) {
      cur = { type: 'agent', key, ts, blocks: [] };
      entries.push(cur);
    }
    return cur;
  };

  for (const item of state.items) {
    if (item.parentToolUseId) continue; // subagent output is not shown
    const key = `i${item.seq}`;
    switch (item.kind) {
      case 'user_message':
        cur = null;
        entries.push(userEntry(key, item.text, item.ts, imagesOf(item)));
        break;
      case 'assistant_text':
        if (item.text.trim() === '') break;
        group(key, item.ts).blocks.push({ type: 'text', key, item, text: item.text, streaming: false });
        break;
      case 'thinking':
        group(key, item.ts).blocks.push({ type: 'thinking', key, item, text: item.text, streaming: false });
        break;
      case 'tool_call':
        group(key, item.ts).blocks.push(toolBlock(key, item, results.get(item.toolUseId) ?? null));
        break;
      case 'error':
        group(key, item.ts).blocks.push({ type: 'error', key, message: item.message });
        break;
      case 'tool_result':
        break; // shown inside its tool_call card
      case 'turn_end': {
        cur = null;
        if (item.localCommand) break;
        const dur = formatDuration(item.durationMs);
        entries.push({
          type: 'divider',
          key,
          label: item.isError ? `turn failed · ${item.subtype}` : dur ? `done · ${dur}` : 'done',
          tone: item.isError ? 'danger' : 'muted',
        });
        break;
      }
      case 'status': {
        cur = null;
        const label = statusLabel(item.status, item.detail);
        if (label) entries.push({ type: 'divider', key, label, tone: 'muted' });
        break;
      }
      case 'compaction':
        cur = null;
        entries.push({
          type: 'divider',
          key,
          label: `compacted · ${formatTokens(item.preTokens)} to ${formatTokens(item.postTokens)} tok`,
          tone: 'muted',
        });
        break;
    }
  }

  for (const buf of Object.values(state.streams)) {
    if (buf.text === '') continue;
    const key = `s:${buf.messageId}:${buf.blockIndex}:${buf.kind}`;
    group(key, null).blocks.push(
      buf.kind === 'thinking'
        ? { type: 'thinking', key, item: null, text: buf.text, streaming: true }
        : { type: 'text', key, item: null, text: buf.text, streaming: true },
    );
  }

  for (const p of state.pending) {
    entries.push({ type: 'user', key: `p:${p.localId}`, text: p.text, ts: new Date(p.sentAt).toISOString(), pending: p, images: p.images ?? NO_IMAGES });
  }
  return entries;
}

function toolBlock(key: string, call: ToolCallItem, result: ToolResultItem | null): Block {
  return { type: 'tool', key, call, result, images: result ? imagesOf(result) : NO_IMAGES };
}

/** The plain text of an agent turn (its text blocks), for the copy button. */
export function agentText(blocks: readonly Block[]): string {
  return blocks
    .filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text.trim())
    .filter((t) => t !== '')
    .join('\n\n');
}

/** A replayed user message is either something the user typed or text the console wrote (agent message, request answer). */
function userEntry(key: string, text: string, ts: string, images: readonly ImageSource[]): TimelineEntry {
  const res = parseResultMessage(text);
  if (res) return { type: 'result', key, from: res.from, failed: res.failed, body: res.body, ts };
  const parsed = parseConsoleText(text);
  if (parsed === null) return { type: 'user', key, text, ts, pending: null, images };
  return { type: 'note', key, from: parsed.kind === 'agent' ? parsed.from : null, body: parsed.body, ts };
}

function statusLabel(status: string, detail: string | undefined): string {
  switch (status) {
    case 'started':
      return detail ? `session started · ${detail}` : 'session started';
    case 'resumed':
      return detail ? `session resumed · ${detail}` : 'session resumed';
    case 'stopped':
      return 'stopped';
    case 'held':
      return 'queued while paused';
    case 'fresh session':
      return 'fresh session · memory cleared';
    case 'handoff':
      return detail ? `handoff · ${detail}` : 'handoff';
    case 'compacting':
      return 'compacting context';
    case 'compacted':
      return 'context compacted';
    default:
      return status;
  }
}

/** Characters of tool output shown before "show all". */
export const OUTPUT_COLLAPSED_CHARS = 1200;

/** Splits tool output into the part shown by default and whether more can be revealed. */
export function clipOutput(text: string, expanded: boolean, limit = OUTPUT_COLLAPSED_CHARS): { shown: string; clipped: boolean } {
  if (expanded || text.length <= limit) return { shown: text, clipped: false };
  return { shown: text.slice(0, limit), clipped: true };
}

// ---- long messages from other agents ----

/** Lines of a message from another agent shown before "Expand". */
export const NOTE_CLAMP_LINES = 6;

/** Only messages relayed from another agent are clamped; the user's, the agent's own and console notes stay full. */
export function isClampedNote(from: string | null): boolean {
  return from !== null;
}

/**
 * True when text laid out at `lineHeightPx` needs more than `maxLines` lines, given its full (unclamped) height.
 * A pixel of slack for sub-pixel rounding keeps a message of exactly `maxLines` lines from getting a pointless button.
 */
export function overflowsLines(contentHeightPx: number, lineHeightPx: number, maxLines = NOTE_CLAMP_LINES): boolean {
  if (!Number.isFinite(contentHeightPx) || !Number.isFinite(lineHeightPx) || lineHeightPx <= 0) return false;
  return contentHeightPx > lineHeightPx * maxLines + 1;
}

// ---- subagents (docs/subagents-spec.md) ----

/** The console tool a parent calls to start a subagent. */
export const SPAWN_TOOL = 'mcp__console__spawn';

export interface ResultMessage {
  /** The subagent's name. */
  from: string;
  /** True for `[result from <name>] failed: <reason>`; `body` is then the reason. */
  failed: boolean;
  body: string;
}

/**
 * Recognises the message that carries a subagent's result to its parent: `[result from <name>]\n<text>` or
 * `[result from <name>] failed: <reason>`. Anything else (for example a sentence that merely starts like it) is not a result.
 */
export function parseResultMessage(text: string): ResultMessage | null {
  if (!text.startsWith(RESULT_PREFIX)) return null;
  const m = /^\[result from ([^\]\r\n]+)\]([\s\S]*)$/.exec(text);
  if (!m) return null;
  const from = m[1]!.trim();
  const rest = m[2]!;
  if (from === '') return null;
  const failed = /^[ \t]+failed:/.exec(rest);
  if (failed) return { from, failed: true, body: rest.slice(failed[0].length).trim() };
  if (rest === '' || rest.startsWith('\n') || rest.startsWith('\r\n')) return { from, failed: false, body: rest.trim() };
  return null;
}

export interface SpawnInfo {
  /** The name the subagent really got: the server may add a suffix (-2), which its answer ("Started <name>.") reports. */
  name: string;
  /** First non-empty line of the task. */
  taskLine: string;
  /** `haiku` or `sonnet`; the tool's default is haiku. */
  model: string;
  /** The spawn was refused (for example a 7th running subagent): the tool's one-line answer. */
  refused: string | null;
}

const SPAWN_ANSWER = /^Started (.+?)\. Its result will arrive/;

/** What a `spawn` tool call says, for its compact card. Null when the input has no usable name. */
export function spawnInfo(input: Record<string, unknown>, result: ToolResultItem | null): SpawnInfo | null {
  const asked = typeof input.name === 'string' ? input.name.trim() : '';
  if (asked === '') return null;
  const task = typeof input.task === 'string' ? input.task : '';
  const taskLine = task.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
  const model = input.model === 'sonnet' ? 'sonnet' : 'haiku';
  const refused = result && !result.ok ? (result.preview.split(/\r?\n/).find((l) => l.trim() !== '') ?? 'not started').trim() : null;
  const answered = result?.ok ? SPAWN_ANSWER.exec(result.preview.trim())?.[1] : undefined;
  return { name: answered ?? asked, taskLine, model, refused };
}

/** The agent a subagent name refers to in this parent's chat: one of the parent's own subagents. */
export function findSubagent<T extends { config: { id: string; name: string; spawnedBy?: string | null } }>(agents: Record<string, T>, parentId: string, name: string): T | undefined {
  return Object.values(agents).find((a) => a.config.spawnedBy === parentId && a.config.name === name);
}
