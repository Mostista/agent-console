/**
 * The graph's own small store (kept apart from the main store): which teams are folded, and which agent pairs are talking right now.
 * The pure parts (`recordMessage`, `sweepTalk`, `loadCollapsed`) are tested on their own.
 */
import { create } from 'zustand';

/** How long a line stays amber after the last message. */
export const TALK_LIVE_MS = 10_000;
/** The fade-out after that, before the entry is dropped. */
export const TALK_FADE_MS = 900;
/** Travelling dots drawn at once per pair; a burst of messages does not pile up. */
const MAX_PULSES = 5;
const COLLAPSED_KEY = 'console.graph.collapsed';

export interface Pulse {
  id: string;
  from: string;
}

export interface Talk {
  /** Sorted pair key. */
  key: string;
  a: string;
  b: string;
  /** Direction of the last message. */
  from: string;
  to: string;
  lastAt: number;
  /** Amber and flowing. False during the fade-out. */
  live: boolean;
  lastMessageId: string;
  /** Messages whose dot is travelling now (oldest first), with who sent each. */
  pulses: Pulse[];
}

export type TalkMap = Record<string, Talk>;

export const pairKey = (x: string, y: string): string => (x < y ? `${x}|${y}` : `${y}|${x}`);

export function recordMessage(talk: TalkMap, msg: { id: string; from: string; to: string }, now: number): TalkMap {
  if (msg.from === msg.to) return talk;
  const key = pairKey(msg.from, msg.to);
  const prev = talk[key];
  const pulses = [...(prev?.pulses ?? []).filter((p) => p.id !== msg.id), { id: msg.id, from: msg.from }].slice(-MAX_PULSES);
  const [a, b] = msg.from < msg.to ? [msg.from, msg.to] : [msg.to, msg.from];
  return { ...talk, [key]: { key, a, b, from: msg.from, to: msg.to, lastAt: now, live: true, lastMessageId: msg.id, pulses } };
}

/** Marks pairs that went quiet as fading and drops the ones that finished fading. Returns the same object when nothing changed. */
export function sweepTalk(talk: TalkMap, now: number): TalkMap {
  let changed = false;
  const out: TalkMap = {};
  for (const [key, t] of Object.entries(talk)) {
    const age = now - t.lastAt;
    if (age >= TALK_LIVE_MS + TALK_FADE_MS) {
      changed = true;
      continue;
    }
    if (age >= TALK_LIVE_MS && t.live) {
      changed = true;
      out[key] = { ...t, live: false };
    } else out[key] = t;
  }
  return changed ? out : talk;
}

/** What one drawn line shows: the talk of every agent pair that maps onto it (a folded team's members share one stack card). */
export interface EdgeTalk {
  live: boolean;
  lastAt: number;
  /** The node (agent or stack) the last message came from. */
  from: string;
  pulses: { id: string; from: string; talkKey: string }[];
}

/**
 * Maps agent-pair talk onto the nodes that are on screen. `shownBy` gives the node that shows an agent (itself, or the stack it is
 * folded into); agents that are not on the graph, and pairs that fold into one node, are left out. Keyed by the pair key of the two nodes.
 */
export function displayTalk(talk: TalkMap, shownBy: Readonly<Record<string, string>>): Record<string, EdgeTalk> {
  const out: Record<string, EdgeTalk> = {};
  for (const t of Object.values(talk)) {
    const a = shownBy[t.a];
    const b = shownBy[t.b];
    if (!a || !b || a === b) continue;
    const key = pairKey(a, b);
    const pulses = t.pulses.map((p) => ({ id: p.id, from: shownBy[p.from] ?? p.from, talkKey: t.key }));
    const prev = out[key];
    if (!prev) {
      out[key] = { live: t.live, lastAt: t.lastAt, from: shownBy[t.from] ?? t.from, pulses };
    } else {
      const newer = t.lastAt > prev.lastAt;
      out[key] = { live: prev.live || t.live, lastAt: Math.max(prev.lastAt, t.lastAt), from: newer ? (shownBy[t.from] ?? t.from) : prev.from, pulses: [...prev.pulses, ...pulses] };
    }
  }
  return out;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadCollapsed(storage: StorageLike | null = defaultStorage()): string[] {
  try {
    const raw = storage?.getItem(COLLAPSED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function saveCollapsed(ids: readonly string[], storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(COLLAPSED_KEY, JSON.stringify(ids));
  } catch {
    /* blocked or full: the folds just are not remembered */
  }
}

interface GraphState {
  /** Leaders whose team is folded into one stacked card. */
  collapsed: string[];
  talk: TalkMap;
  toggleCollapsed(id: string): void;
  /** Forget folds for leaders that no longer exist. */
  prune(existing: ReadonlySet<string>): void;
  message(msg: { id: string; from: string; to: string }, now?: number): void;
  sweep(now?: number): void;
  pulseDone(key: string, messageId: string): void;
}

export const useGraph = create<GraphState>((set, get) => ({
  collapsed: loadCollapsed(),
  talk: {},
  toggleCollapsed: (id) => {
    const cur = get().collapsed;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    saveCollapsed(next);
    set({ collapsed: next });
  },
  prune: (existing) => {
    const cur = get().collapsed;
    const next = cur.filter((id) => existing.has(id));
    if (next.length !== cur.length) {
      saveCollapsed(next);
      set({ collapsed: next });
    }
  },
  message: (msg, now = Date.now()) => set((s) => ({ talk: recordMessage(s.talk, msg, now) })),
  sweep: (now = Date.now()) => {
    const cur = get().talk;
    const next = sweepTalk(cur, now);
    if (next !== cur) set({ talk: next });
  },
  pulseDone: (key, messageId) =>
    set((s) => {
      const t = s.talk[key];
      if (!t || !t.pulses.some((p) => p.id === messageId)) return s;
      return { talk: { ...s.talk, [key]: { ...t, pulses: t.pulses.filter((p) => p.id !== messageId) } } };
    }),
}));
