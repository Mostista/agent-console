/** Pure inbox helpers: ordering, counts, wording and relative times. No React, no I/O. */
import { MAX_REQUEST_OPTIONS, type InboxDecision, type InboxItem, type InboxStatus } from '@console/shared';

/** Newest first. Ties (same millisecond) keep a stable order by id. */
export function sortNewestFirst(items: Iterable<InboxItem>): InboxItem[] {
  return [...items].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
}

const isPending = (i: InboxItem): boolean => i.status === 'pending';

/** Still needs the user: unanswered, or answered but the answer never reached the agent (the card offers a retry). */
export const needsUser = (i: InboxItem): boolean => i.status === 'pending' || i.deliveryFailed;

/** What still needs the user: pending items, newest first. */
export function pendingItems(items: Iterable<InboxItem>): InboxItem[] {
  return sortNewestFirst(items).filter(needsUser);
}

/** Handled items (answered, expired, system notes), most recently handled first. */
export function handledItems(items: Iterable<InboxItem>): InboxItem[] {
  return [...items]
    .filter((i) => !needsUser(i))
    .sort((a, b) => {
      const ta = a.resolvedAt ?? a.createdAt;
      const tb = b.resolvedAt ?? b.createdAt;
      return ta === tb ? (a.id < b.id ? 1 : -1) : ta < tb ? 1 : -1;
    });
}

/** Pending items per agent. */
export function pendingCounts(items: Iterable<InboxItem>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) if (needsUser(i)) out[i.agentId] = (out[i.agentId] ?? 0) + 1;
  return out;
}

/** True when the agent has a permission prompt open: its tool call is waiting on the user. */
export function hasBlockingPending(items: Iterable<InboxItem>, agentId: string): boolean {
  for (const i of items) if (i.agentId === agentId && i.blocking && isPending(i)) return true;
  return false;
}

/** The verb on a card head: "<agent> requests / asks / suggests / needs approval". */
export function kindVerb(item: Pick<InboxItem, 'kind' | 'blocking'>): string {
  if (item.blocking) return 'needs approval';
  switch (item.kind) {
    case 'suggestion':
      return 'suggests';
    case 'question':
      return 'asks';
    case 'system':
      return 'noted';
    default:
      return 'requests';
  }
}

/** The label on a card in the agent's Requests tab (the agent is already known there). */
export function kindNoun(item: Pick<InboxItem, 'kind' | 'blocking'>): string {
  if (item.blocking) return 'Approval';
  switch (item.kind) {
    case 'suggestion':
      return 'Suggestion';
    case 'question':
      return 'Question';
    case 'system':
      return 'Note';
    default:
      return 'Request';
  }
}

/** The two buttons: [primary, secondary]. Permission prompts say Approve / Deny, everything else Accept / Veto. */
export function decisionButtons(item: Pick<InboxItem, 'blocking'>): [{ decision: InboxDecision; label: string }, { decision: InboxDecision; label: string }] {
  return item.blocking
    ? [
        { decision: 'approve', label: 'Approve' },
        { decision: 'deny', label: 'Deny' },
      ]
    : [
        { decision: 'accept', label: 'Accept' },
        { decision: 'veto', label: 'Veto' },
      ];
}

const STATUS_LABEL: Record<InboxStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  vetoed: 'Vetoed',
  approved: 'Approved',
  denied: 'Denied',
  expired: 'Expired',
};

const ANSWER_STATUS: Record<InboxDecision, InboxStatus> = { accept: 'accepted', veto: 'vetoed', approve: 'approved', deny: 'denied' };

/** The status an answer will have once the server confirms it. Lets a card show the answer before the server replies. */
export function answeredStatus(decision: InboxDecision): InboxStatus {
  return ANSWER_STATUS[decision];
}

/** A question the user answers with an option or words (not a permission prompt, not a tool call). Everything else keeps Accept / Veto. */
export function isQuestionCard(item: Pick<InboxItem, 'kind' | 'blocking' | 'tool'>): boolean {
  return item.kind === 'question' && !item.blocking && item.tool === null;
}

/** The choices to show: trimmed, empty and repeated ones dropped, at most MAX_REQUEST_OPTIONS. Empty when the question is free text only. */
export function questionOptions(item: Pick<InboxItem, 'options'>): string[] {
  const out: string[] = [];
  for (const raw of item.options ?? []) {
    const o = typeof raw === 'string' ? raw.trim() : '';
    if (o !== '' && !out.includes(o)) out.push(o);
    if (out.length === MAX_REQUEST_OPTIONS) break;
  }
  return out;
}

/** The option a number key picks ("1" is the first), or null for any other key, a key past the last option, or a key pressed with a modifier. */
export function optionForKey(key: string, options: readonly string[], mods: { ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean } = {}): string | null {
  if (mods.ctrlKey || mods.altKey || mods.metaKey) return null;
  if (!/^[1-9]$/.test(key)) return null;
  return options[Number(key) - 1] ?? null;
}

/** The typed answer ready to send: trimmed, or null when there is nothing but white space. */
export function typedAnswer(text: string): string | null {
  const t = text.trim();
  return t === '' ? null : t;
}

/** Enter sends the typed answer; Shift+Enter is a new line, and Enter while an input method is composing belongs to the method. */
export function sendsOnEnter(e: { key: string; shiftKey: boolean; isComposing?: boolean }): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.isComposing;
}

/** What the user did with a question, from the status the card will have. */
export function questionOutcome(status: InboxStatus): 'answered' | 'skipped' | null {
  if (status === 'accepted') return 'answered';
  if (status === 'vetoed') return 'skipped';
  return null;
}

/** What History quotes under a question the user answered: the answer text. Skipped and unanswered questions quote nothing. */
export function answerQuote(item: Pick<InboxItem, 'kind' | 'status' | 'answer'>): string | null {
  return item.kind === 'question' && item.status === 'accepted' && item.answer ? item.answer : null;
}

/** Tag on a handled item. System notes read "Note" (they are stored as expired because nothing can be answered). Questions read "Answered" / "Skipped". */
export function statusTag(item: Pick<InboxItem, 'status' | 'kind'> & { deliveryFailed?: boolean }): { label: string; tone: 'ok' | 'no' | 'muted' } {
  if (item.kind === 'system') return { label: 'Note', tone: 'muted' };
  if (item.deliveryFailed) return { label: 'Delivery failed', tone: 'no' };
  if (item.kind === 'question') {
    const outcome = questionOutcome(item.status);
    if (outcome === 'answered') return { label: 'Answered', tone: 'ok' };
    if (outcome === 'skipped') return { label: 'Skipped', tone: 'muted' };
  }
  const tone = item.status === 'vetoed' || item.status === 'denied' ? 'no' : item.status === 'expired' ? 'muted' : 'ok';
  return { label: STATUS_LABEL[item.status], tone };
}

// ---------- plain-language summary of a tool call ----------

const SUMMARY_MAX = 80;

function oneLine(text: string, max = SUMMARY_MAX): string {
  const first = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const flat = first.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A field of the tool input as the server shows it in `detail`: JSON when there are several fields, the bare string when there is one. Cut-off JSON is read with a pattern. */
function inputField(detail: string | null, keys: readonly string[]): string | null {
  if (detail === null) return null;
  const text = detail.trim();
  if (text === '') return null;
  if (!text.startsWith('{')) return text;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    for (const k of keys) {
      const v = parsed[k];
      if (typeof v === 'string' && v.trim() !== '') return v;
    }
  } catch {
    /* cut in the middle (long input): use the pattern below */
  }
  for (const k of keys) {
    const m = new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
    if (m?.[1]) return m[1].replace(/\\(.)/g, '$1');
  }
  return null;
}

const FILE_VERBS: Record<string, string> = { Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', Read: 'Read', NotebookEdit: 'Edit notebook' };

/**
 * A short one-line "what is this for" for when the agent gave no description of its own: derived from the tool and its input,
 * for example "Edit web/src/App.tsx" or "Run: mkdir data/bats". About 80 characters at most. It says what will run;
 * it is not the agent's claim, so the card labels it differently.
 */
export function summarizeToolUse(tool: string | null, detail: string | null): string {
  const name = tool ?? 'tool';
  if (name === 'Bash') {
    const cmd = oneLine(detail ?? '');
    return cmd === '' ? 'Run a command' : oneLine(`Run: ${cmd}`);
  }
  const verb = FILE_VERBS[name];
  if (verb) {
    const file = inputField(detail, ['file_path', 'notebook_path', 'path']);
    return file ? oneLine(`${verb} ${file}`) : `${verb} a file`;
  }
  if (name === 'Glob' || name === 'Grep') {
    const q = inputField(detail, ['pattern']);
    return q ? oneLine(`Search files: ${q}`) : 'Search files';
  }
  if (name === 'WebFetch') {
    const url = inputField(detail, ['url']);
    return url ? oneLine(`Fetch ${url}`) : 'Fetch a web page';
  }
  if (name === 'WebSearch') {
    const q = inputField(detail, ['query']);
    return q ? oneLine(`Search the web: ${q}`) : 'Search the web';
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return oneLine(`Use ${mcp[2]} (${mcp[1]})`);
  const first = detail === null ? '' : oneLine(detail, 60);
  return first === '' ? `Use ${name}` : oneLine(`Use ${name}: ${first}`);
}

/** The main line of a permission card. `byAgent` is true when it is the agent's own description; otherwise it is the console's summary of the call. */
export function requestPurpose(item: Pick<InboxItem, 'tool' | 'detail' | 'agentSays'>): { text: string; byAgent: boolean } {
  const says = item.agentSays?.trim();
  if (says) return { text: says, byAgent: true };
  return { text: summarizeToolUse(item.tool, item.detail), byAgent: false };
}

// ---------- the inbox's place on screen ----------

export type InboxSide = 'left' | 'right';
export interface InboxPos {
  side: InboxSide;
  /** Pixels from the top of the canvas area. `null` = the default spot: docked full height against the side. */
  top: number | null;
}
export const DEFAULT_INBOX_POS: InboxPos = { side: 'right', top: null };
/** Space between a floating inbox and the edges (and the agent panel). */
const INBOX_GAP = 12;

/** The side whose edge is nearest to the middle of the dragged inbox. */
export function snapSide(centerX: number, containerWidth: number): InboxSide {
  return centerX < containerWidth / 2 ? 'left' : 'right';
}

/** Keeps the inbox inside the container vertically. If it does not fit at all, it sits at the top gap. */
export function clampTop(top: number, containerHeight: number, height: number, gap = INBOX_GAP): number {
  return Math.max(gap, Math.min(top, containerHeight - height - gap));
}

/** A floating inbox is as tall as the area allows, up to this (matches the CSS in inbox.css). */
const INBOX_FLOAT_MAX = 620;
/** Dropped (or nudged) this close to the top, the inbox docks again: full height against its side. */
const INBOX_DOCK_SNAP = 20;
/** One arrow-key nudge of the drag handle. */
export const INBOX_NUDGE = 32;

/** Height of a floating, expanded inbox in a container of this height. */
export function floatHeight(containerHeight: number, gap = INBOX_GAP): number {
  return Math.max(0, Math.min(containerHeight - 2 * gap, INBOX_FLOAT_MAX));
}

/** Where to leave the inbox after a drop or nudge: `null` (docked) near the top edge, otherwise clamped inside the container. */
export function settleTop(top: number, containerHeight: number, height: number, gap = INBOX_GAP): number | null {
  return top <= INBOX_DOCK_SNAP ? null : clampTop(top, containerHeight, height, gap);
}

/** Reads a stored position. Anything unexpected gives the default. */
export function parseInboxPos(raw: string | null): InboxPos {
  if (raw === null) return DEFAULT_INBOX_POS;
  try {
    const v = JSON.parse(raw) as { side?: unknown; top?: unknown } | null;
    if (v?.side !== 'left' && v?.side !== 'right') return DEFAULT_INBOX_POS;
    const top = typeof v.top === 'number' && Number.isFinite(v.top) && v.top >= 0 ? Math.round(v.top) : null;
    return { side: v.side, top };
  } catch {
    return DEFAULT_INBOX_POS;
  }
}

/** "just now", "5m ago", "3h ago", "2d ago". Future or unparsable times read "just now" / empty. */
export function relativeTime(iso: string | null | undefined, now: number): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// ---- derived inbox state (kept in the store, computed once per change) ----

/** Handled items kept in memory: the same number the server puts in its snapshot (HELLO_RESOLVED_ITEMS in server/src/console/service.ts). */
export const INBOX_RESOLVED_CAP = 50;

/** Drops the oldest handled items beyond `cap`. Everything that still needs the user is always kept. Returns the same object when nothing goes. */
export function pruneInbox(inbox: Record<string, InboxItem>, cap = INBOX_RESOLVED_CAP): Record<string, InboxItem> {
  const handled = handledItems(Object.values(inbox));
  if (handled.length <= cap) return inbox;
  const out = { ...inbox };
  for (const i of handled.slice(cap)) delete out[i.id];
  return out;
}

export interface InboxDerived {
  /** Every item, newest first: a stable list for the inbox column and the Requests tab. */
  inboxList: InboxItem[];
  /** Items with status 'pending' per agent (a card badge counts these). Agents with none are absent. */
  pendingByAgent: Record<string, number>;
  /** Agents whose tool call waits on a permission prompt. Only true entries are present. */
  blockingByAgent: Record<string, boolean>;
  /** Items that still need the user (pending, or answered but not delivered). */
  pendingCount: number;
}

export function deriveInbox(inbox: Record<string, InboxItem>): InboxDerived {
  const inboxList = sortNewestFirst(Object.values(inbox));
  const pendingByAgent: Record<string, number> = {};
  const blockingByAgent: Record<string, boolean> = {};
  let pendingCount = 0;
  for (const i of inboxList) {
    if (needsUser(i)) pendingCount++;
    if (!isPending(i)) continue;
    pendingByAgent[i.agentId] = (pendingByAgent[i.agentId] ?? 0) + 1;
    if (i.blocking) blockingByAgent[i.agentId] = true;
  }
  return { inboxList, pendingByAgent, blockingByAgent, pendingCount };
}
