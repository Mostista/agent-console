/**
 * Pure transcript logic: merging server items, optimistic user messages, streamed deltas, and turning the
 * result into a flat timeline for the chat view. No React, no I/O, so it is easy to test.
 */
import { RESULT_PREFIX, parseConsoleText } from '@console/shared';
import type {
  AssistantTextItem,
  FinishedInfo,
  MessageSource,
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
  /** Why the server holds it ("held until you resume"); null or missing when it is only queued. */
  held?: string | null;
  /** Set when the POST failed. */
  failed: string | null;
}

interface StreamBuffer {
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
  /** The user paged back through older items: the memory cap no longer trims the front (they asked for the history). */
  paged: boolean;
}

export function emptyTranscript(): TranscriptState {
  return { items: [], pending: [], streams: {}, load: 'idle', error: null, hasMore: false, loadingMore: false, paged: false };
}

/** Most items kept in memory per agent while the user has not paged back. The first page is 200, older pages add 100 each. */
export const MAX_ITEMS = 600;
/** A trim drops the front down to this many, so the next trim is ~100 appends away (a trim restarts the incremental timeline). */
const TRIM_TO = 500;

/** Clock skew allowed between the browser and the CLI's timestamp on the echoed message. */
const SKEW_MS = 5000;

function sameText(a: string, b: string): boolean {
  return a.trim() === b.trim();
}

const streamKey = (messageId: string, blockIndex: number, kind: StreamBuffer['kind']) => `${messageId}:${blockIndex}:${kind}`;

/** True when `list` is strictly ascending by seq and starts after `after`: the common case of live items arriving in order. */
function ascendingAfter(list: readonly TranscriptItem[], after: number): boolean {
  let prev = after;
  for (const i of list) {
    if (i.seq <= prev) return false;
    prev = i.seq;
  }
  return true;
}

/**
 * Merges server items (by seq, deduped). Newer merges also reconcile optimistic user messages: each replayed
 * user_message consumes the oldest pending message with the same text, and a final text/thinking item drops the
 * streamed buffer it replaces. A turn_end clears all buffers. `older` merges (paging upward) skip reconciliation.
 * In-order appends (the common case) cost O(incoming); anything else falls back to a dedupe and sort. Live merges keep at
 * most MAX_ITEMS in memory (the oldest are dropped and `hasMore` is set so scrolling up loads them again) until the user pages back.
 */
export function mergeItems(state: TranscriptState, incoming: readonly TranscriptItem[], opts: { older?: boolean } = {}): TranscriptState {
  if (incoming.length === 0) return state;
  const lastSeq = state.items.length > 0 ? state.items[state.items.length - 1]!.seq : -Infinity;
  let items: TranscriptItem[];
  let fresh: readonly TranscriptItem[];
  if (ascendingAfter(incoming, lastSeq)) {
    fresh = incoming;
    items = state.items.length === 0 ? incoming.slice() : state.items.concat(incoming);
  } else {
    const known = new Set(state.items.map((i) => i.seq));
    fresh = incoming.filter((i) => {
      if (known.has(i.seq)) return false;
      known.add(i.seq);
      return true;
    });
    if (fresh.length === 0) return state;
    items = [...state.items, ...fresh].sort((a, b) => a.seq - b.seq);
  }
  let pending = state.pending;
  let streams = state.streams;
  let hasMore = state.hasMore;

  if (!opts.older) {
    for (const item of fresh) {
      if (item.parentToolUseId) continue;
      if (item.kind === 'user_message') {
        // Only the user's own message echoes an optimistic one; a parent's or the console's never does, whatever its text.
        if (item.from !== undefined && item.from.origin !== 'user') continue;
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
    if (!state.paged && items.length > MAX_ITEMS) {
      items = items.slice(items.length - TRIM_TO);
      hasMore = true;
    }
  }
  return { ...state, items, pending, streams, hasMore };
}

/** Keys of the blocks whose final item is in `items`. Cached per items array (arrays are never mutated), so a frame of deltas does not rescan them. */
const finalsCache = new WeakMap<readonly TranscriptItem[], Set<string>>();
function finalKeys(items: readonly TranscriptItem[]): Set<string> {
  let finals = finalsCache.get(items);
  if (finals) return finals;
  finals = new Set();
  for (const i of items) {
    if (i.kind === 'assistant_text') finals.add(streamKey(i.messageId, i.blockIndex, 'text'));
    else if (i.kind === 'thinking') finals.add(streamKey(i.messageId, i.blockIndex, 'thinking'));
  }
  finalsCache.set(items, finals);
  return finals;
}

/** Appends streamed chunks, ignoring chunks for blocks whose final item already arrived (late deltas). O(deltas) per call. */
export function applyDeltas(state: TranscriptState, deltas: readonly TranscriptDelta[]): TranscriptState {
  if (deltas.length === 0) return state;
  const finals = finalKeys(state.items);
  let streams: Record<string, StreamBuffer> | null = null;
  for (const d of deltas) {
    const key = streamKey(d.messageId, d.blockIndex, d.kind);
    if (finals.has(key)) continue;
    streams ??= { ...state.streams };
    const prev = streams[key];
    streams[key] = prev ? { ...prev, text: prev.text + d.text } : { messageId: d.messageId, blockIndex: d.blockIndex, kind: d.kind, text: d.text };
  }
  return streams === null ? state : { ...state, streams };
}

export function addPending(state: TranscriptState, p: PendingUser): TranscriptState {
  return { ...state, pending: [...state.pending, p] };
}

export function updatePending(state: TranscriptState, localId: string, patch: Partial<Pick<PendingUser, 'queued' | 'held' | 'failed'>>): TranscriptState {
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

/** What a note is: a message from the agent's parent, from another agent, or from the console itself. */
export type NoteRole = 'parent' | 'agent' | 'console';

export interface DeliveryContinues {
  round: number;
  of: number;
  step: string;
}

export type TimelineEntry =
  | { type: 'user'; key: string; text: string; ts: string | null; pending: PendingUser | null; images: readonly ImageSource[] }
  | AgentEntry
  /**
   * A message the agent received that is not the user's: from its parent (`role` 'parent', a task or a follow-up), from another agent
   * (`role` 'agent'; `from` is the sender's name), or a console note such as the answer to a request (`role` 'console', `from` null).
   */
  | { type: 'note'; key: string; from: string | null; role: NoteRole; body: string; ts: string | null }
  /** An accepted `deliver`: the report of the round. `continues`: the console sent the agent on with its own next step. */
  | { type: 'delivery'; key: string; info: FinishedInfo; continues: DeliveryContinues | null }
  /** A worker's result, delivered to its parent as `[result from <name>]`. `failed`: its turn ended in an error and `body` is the short reason. */
  | { type: 'result'; key: string; from: string; failed: boolean; body: string; ts: string | null }
  | { type: 'divider'; key: string; label: string; tone: 'muted' | 'danger' };

/**
 * What buildTimeline keeps between calls so only new items are processed. Finished entries are built once and keep their object
 * identity, so memoized components skip them. It is only valid for the items array it saw: buildTimeline resets it when the new
 * items are not an append to the old ones (older page prepended, front trimmed, another agent).
 */
export interface TimelineMemo {
  used: number;
  first: TranscriptItem | null;
  last: TranscriptItem | null;
  /** Confirmed entries. The open agent group is sealed into here at the end of each call that changed it. */
  entries: TimelineEntry[];
  /** Index in `entries` of the agent group still being written (always the last entry), or -1. */
  curIdx: number;
  curBlocks: Block[] | null;
  curKey: string;
  curTs: string | null;
  curDirty: boolean;
  results: Map<string, ToolResultItem>;
  /** Tool calls still waiting for a result: where their block lives, so a late result replaces just that block. */
  openCalls: Map<string, { entry: number; block: number }>;
}

export function createTimelineMemo(): TimelineMemo {
  return { used: 0, first: null, last: null, entries: [], curIdx: -1, curBlocks: null, curKey: '', curTs: null, curDirty: false, results: new Map(), openCalls: new Map() };
}

function sealCur(m: TimelineMemo): void {
  if (m.curIdx >= 0 && m.curDirty && m.curBlocks) m.entries[m.curIdx] = { type: 'agent', key: m.curKey, ts: m.curTs, blocks: m.curBlocks.slice() };
  m.curDirty = false;
}

function closeGroup(m: TimelineMemo): void {
  sealCur(m);
  m.curIdx = -1;
  m.curBlocks = null;
}

function pushBlock(m: TimelineMemo, key: string, ts: string, block: Block): { entry: number; block: number } {
  if (m.curIdx < 0 || m.curBlocks === null) {
    m.entries.push({ type: 'agent', key, ts, blocks: [] });
    m.curIdx = m.entries.length - 1;
    m.curBlocks = [];
    m.curKey = key;
    m.curTs = ts;
  }
  m.curBlocks.push(block);
  m.curDirty = true;
  return { entry: m.curIdx, block: m.curBlocks.length - 1 };
}

function processItem(m: TimelineMemo, item: TranscriptItem): void {
  if (item.parentToolUseId) return; // output of the CLI's own Task subagents is not shown
  const key = `i${item.seq}`;
  switch (item.kind) {
    case 'user_message':
      closeGroup(m);
      m.entries.push(userEntry(key, item.text, item.ts, imagesOf(item), item.from));
      break;
    case 'delivery':
      closeGroup(m);
      m.entries.push({ type: 'delivery', key, info: item.info, continues: item.continues ?? null });
      break;
    case 'assistant_text':
      if (item.text.trim() === '') break;
      pushBlock(m, key, item.ts, { type: 'text', key, item, text: item.text, streaming: false });
      break;
    case 'thinking':
      pushBlock(m, key, item.ts, { type: 'thinking', key, item, text: item.text, streaming: false });
      break;
    case 'tool_call': {
      const result = m.results.get(item.toolUseId) ?? null;
      const at = pushBlock(m, key, item.ts, toolBlock(key, item, result));
      if (!result) m.openCalls.set(item.toolUseId, at);
      break;
    }
    case 'error':
      pushBlock(m, key, item.ts, { type: 'error', key, message: item.message });
      break;
    case 'tool_result': {
      m.results.set(item.toolUseId, item); // shown inside its tool_call card
      const open = m.openCalls.get(item.toolUseId);
      if (!open) break;
      m.openCalls.delete(item.toolUseId);
      if (open.entry === m.curIdx && m.curBlocks) {
        const b = m.curBlocks[open.block]!;
        if (b.type === 'tool') m.curBlocks[open.block] = toolBlock(b.key, b.call, item);
        m.curDirty = true;
      } else {
        const e = m.entries[open.entry];
        if (e?.type === 'agent') {
          const b = e.blocks[open.block]!;
          if (b.type === 'tool') {
            const blocks = e.blocks.slice();
            blocks[open.block] = toolBlock(b.key, b.call, item);
            m.entries[open.entry] = { ...e, blocks };
          }
        }
      }
      break;
    }
    case 'turn_end': {
      closeGroup(m);
      if (item.localCommand) break;
      const dur = formatDuration(item.durationMs);
      m.entries.push({
        type: 'divider',
        key,
        label: item.isError ? `turn failed · ${item.subtype}` : dur ? `done · ${dur}` : 'done',
        tone: item.isError ? 'danger' : 'muted',
      });
      break;
    }
    case 'status': {
      closeGroup(m);
      const label = statusLabel(item.status, item.detail);
      if (label) m.entries.push({ type: 'divider', key, label, tone: 'muted' });
      break;
    }
    case 'compaction':
      closeGroup(m);
      m.entries.push({
        type: 'divider',
        key,
        label: `compacted · ${formatTokens(item.preTokens)} to ${formatTokens(item.postTokens)} tok`,
        tone: 'muted',
      });
      break;
  }
}

/**
 * Flattens confirmed items, streamed buffers and optimistic messages into what the chat view renders.
 * Pass the same `memo` on every call for one agent: only items appended since the last call are processed, finished entries keep
 * their identity, and a frame that only changed a streamed buffer rebuilds just the tail. Without a memo it builds from scratch.
 */
export function buildTimeline(state: TranscriptState, memo: TimelineMemo = createTimelineMemo()): TimelineEntry[] {
  const items = state.items;
  const continues = memo.used === 0 || (items.length >= memo.used && items[0] === memo.first && items[memo.used - 1] === memo.last);
  if (!continues) Object.assign(memo, createTimelineMemo());
  if (memo.used < items.length) {
    for (let i = memo.used; i < items.length; i++) processItem(memo, items[i]!);
    sealCur(memo);
    memo.used = items.length;
    memo.first = items[0] ?? null;
    memo.last = items[items.length - 1] ?? null;
  }

  const out = memo.entries.slice();
  const live: Block[] = [];
  for (const buf of Object.values(state.streams)) {
    if (buf.text === '') continue;
    const key = `s:${buf.messageId}:${buf.blockIndex}:${buf.kind}`;
    live.push(
      buf.kind === 'thinking'
        ? { type: 'thinking', key, item: null, text: buf.text, streaming: true }
        : { type: 'text', key, item: null, text: buf.text, streaming: true },
    );
  }
  if (live.length > 0) {
    const cur = memo.curIdx >= 0 ? out[memo.curIdx] : undefined;
    if (cur?.type === 'agent') out[memo.curIdx] = { ...cur, blocks: [...cur.blocks, ...live] };
    else out.push({ type: 'agent', key: live[0]!.key, ts: null, blocks: live });
  }

  for (const p of state.pending) {
    out.push({ type: 'user', key: `p:${p.localId}`, text: p.text, ts: new Date(p.sentAt).toISOString(), pending: p, images: p.images ?? NO_IMAGES });
  }
  return out;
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

/**
 * A message the agent received. `from` (stamped by the server) says who wrote it: the user, its parent, another agent or the console.
 * Items stored before senders were recorded have no `from`: then the text's prefix decides (a message without one is the user's).
 */
export function userEntry(key: string, text: string, ts: string, images: readonly ImageSource[], from?: MessageSource): TimelineEntry {
  if (from === undefined) {
    const res = parseResultMessage(text);
    if (res) return { type: 'result', key, from: res.from, failed: res.failed, body: res.body, ts };
    const parsed = parseConsoleText(text);
    if (parsed === null) return { type: 'user', key, text, ts, pending: null, images };
    return parsed.kind === 'agent'
      ? { type: 'note', key, from: parsed.from, role: 'agent', body: parsed.body, ts }
      : { type: 'note', key, from: null, role: 'console', body: parsed.body, ts };
  }
  switch (from.origin) {
    case 'user':
      return { type: 'user', key, text, ts, pending: null, images };
    case 'parent':
    case 'agent': {
      const parsed = parseConsoleText(text);
      const body = parsed?.kind === 'agent' ? parsed.body : text;
      return { type: 'note', key, from: from.name || 'another agent', role: from.origin, body, ts };
    }
    case 'console': {
      const res = parseResultMessage(text);
      if (res) return { type: 'result', key, from: res.from, failed: res.failed, body: res.body, ts };
      const parsed = parseConsoleText(text);
      return { type: 'note', key, from: null, role: 'console', body: parsed?.kind === 'console' ? parsed.body : text, ts };
    }
  }
}

/**
 * Whether the delivery entry at `index` is the one whose next steps the user can pick: the last delivery in the chat, with no message
 * from the user after it (a pending one counts too). Whether the agent is busy is the caller's to add.
 */
export function isOpenDelivery(entries: readonly TimelineEntry[], index: number): boolean {
  if (entries[index]?.type !== 'delivery') return false;
  for (let i = index + 1; i < entries.length; i++) {
    const t = entries[i]!.type;
    if (t === 'delivery' || t === 'user') return false;
  }
  return true;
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
const OUTPUT_COLLAPSED_CHARS = 1200;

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

// ---- workers ----

/** The console tool a parent calls to start a worker. */
export const SPAWN_TOOL = 'mcp__console__spawn';

export interface ResultMessage {
  /** The worker's name. */
  from: string;
  /** True for `[result from <name>] failed: <reason>`; `body` is then the reason. */
  failed: boolean;
  body: string;
}

/**
 * Recognises the message that carries a worker's result to its parent: `[result from <name>]\n<text>` or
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

/** Tools of the console's own MCP server. */
const CONSOLE_TOOL_PREFIX = 'mcp__console__';

/**
 * The word on a tool card. The console's own tools answer a refusal in plain text ("error: ...", "not started: ...") and a wait as
 * "waiting: ...", so the call itself succeeded: "ok" there would say the wrong thing.
 */
export function toolStatus(name: string, result: Pick<ToolResultItem, 'ok' | 'preview'> | null): { label: string; tone: 'ok' | 'running' | 'error' } {
  if (result === null) return { label: 'running', tone: 'running' };
  if (!result.ok) return { label: 'error', tone: 'error' };
  if (name.startsWith(CONSOLE_TOOL_PREFIX)) {
    const reply = result.preview.trimStart();
    if (reply.startsWith('error:') || reply.startsWith('not started:')) return { label: 'refused', tone: 'error' };
    if (reply.startsWith('waiting:')) return { label: 'waiting', tone: 'running' };
  }
  return { label: 'ok', tone: 'ok' };
}

export interface SpawnInfo {
  /** The name the worker really got: the server may add a suffix (-2), which its answer ("Started <name>.") reports. */
  name: string;
  /** First non-empty line of the task. */
  taskLine: string;
  /** The spawn started nobody (a refusal, an error, the pointer at idle team members): the tool's first line. */
  refused: string | null;
}

/** The two answers of a spawn that created a worker: started now, or stored until a slot or the usage limit frees. */
const SPAWN_ANSWER = /^(?:Started (.+?)\.|Queued (.+?):)/;

/** What a `spawn` tool call says, for its compact card. Null when the input has no usable name. */
export function spawnInfo(input: Record<string, unknown>, result: ToolResultItem | null): SpawnInfo | null {
  const asked = typeof input.name === 'string' ? input.name.trim() : '';
  if (asked === '') return null;
  const task = typeof input.task === 'string' ? input.task : '';
  const taskLine = task.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
  // The console answers a spawn it did not carry out in plain text ("error: ...", "not started: ..."): anything but the two answers above.
  const m = result?.ok ? SPAWN_ANSWER.exec(result.preview.trim()) : null;
  const refused = result && !m ? (result.preview.split(/\r?\n/).find((l) => l.trim() !== '') ?? 'not started').trim() : null;
  return { name: m?.[1] ?? m?.[2] ?? asked, taskLine, refused };
}

/** The agent a worker name refers to in this parent's chat: one of the parent's own workers. */
export function findWorker<T extends { config: { id: string; name: string; spawnedBy?: string | null } }>(agents: Record<string, T>, parentId: string, name: string): T | undefined {
  return Object.values(agents).find((a) => a.config.spawnedBy === parentId && a.config.name === name);
}
