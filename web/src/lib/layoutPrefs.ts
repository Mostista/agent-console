/**
 * Layout preferences: the sizes the user dragged in the agent panel and the inbox, the inbox column's view, and the New agent
 * dialog's last picks per role. Global (the same for every agent), kept in localStorage.
 * The clamp / snap helpers are pure; storage access is always wrapped in try/catch and falls back to the defaults.
 */
import { useSyncExternalStore } from 'react';
import type { EffortLevel } from '@console/shared';
import { EFFORT_OPTIONS, ROLE_DEFAULTS } from './models';

export const PANEL_W_DEFAULT = 520;
export const PANEL_W_MIN = 360;
/** The graph strip that must stay usable beside the slide-over and the expanded inbox: whatever they take, this much canvas is left. */
export const GRAPH_STRIP_MIN = 300;
/** Never wider than this, however large the window is. */
export const PANEL_W_CAP = 1400;

/** Height of the section above the tabs (header + context meter), in px. */
export const TOP_H_MIN = 54;
/** At or above this the section shows everything at its natural height. */
export const TOP_H_FULL = 132;
/** Header plus the context bar: the default, so the chat gets more room than the old full-height header. */
export const TOP_H_DEFAULT = 80;
/** Heights the splitter snaps to while dragging: header only, header + context bar, everything. */
const TOP_H_STOPS: readonly number[] = [TOP_H_MIN, TOP_H_DEFAULT, TOP_H_FULL];
const SNAP_PX = 8;

/** The inbox column: the mockup's --w-inbox by default. */
export const INBOX_W_DEFAULT = 340;
export const INBOX_W_MIN = 280;
export const INBOX_W_CAP = 640;
/** A floating inbox is as tall as the area allows, up to this, unless the user dragged its bottom edge. */
export const INBOX_H_DEFAULT = 620;
export const INBOX_H_MIN = 200;
export const INBOX_H_CAP = 1200;
/** Space kept between a floating inbox and the edges of the area (matches INBOX_GAP in lib/inbox.ts). */
export const INBOX_EDGE_GAP = 12;

export interface LayoutPrefs {
  /** Width the user picked for the slide-over. The width actually shown also depends on the window (see clampPanelWidth). */
  panelW: number;
  topH: number;
  /** Width the user picked for the inbox. The width shown also depends on the window and the open panel (see clampInboxWidth). */
  inboxW: number;
  /** Height the user picked for the floating inbox; null = as tall as the area allows (up to INBOX_H_DEFAULT). */
  inboxH: number | null;
}

export const DEFAULT_PREFS: LayoutPrefs = { panelW: PANEL_W_DEFAULT, topH: TOP_H_DEFAULT, inboxW: INBOX_W_DEFAULT, inboxH: null };

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/**
 * Widest the slide-over may be in a window of this width: leaves a usable strip of graph beside it and the expanded inbox
 * (`inboxW`, 0 when the inbox is collapsed). Never below the minimum, never above the cap.
 */
export function maxPanelWidth(viewportW: number, inboxW = 0): number {
  const taken = finite(inboxW) ? Math.max(0, inboxW) : 0;
  const room = finite(viewportW) ? viewportW - GRAPH_STRIP_MIN - taken : PANEL_W_DEFAULT;
  return Math.max(PANEL_W_MIN, Math.min(PANEL_W_CAP, Math.round(room)));
}

/** Clamps a slide-over width to [min, max for this window and inbox]. A non-number gives the default (clamped). */
export function clampPanelWidth(w: unknown, viewportW: number, inboxW = 0): number {
  const v = finite(w) ? w : PANEL_W_DEFAULT;
  return Math.round(Math.min(maxPanelWidth(viewportW, inboxW), Math.max(PANEL_W_MIN, v)));
}

/** Widest the inbox may be: leaves a strip of canvas free beside it and the agent panel. Never below the minimum, never above the cap. */
export function maxInboxWidth(containerW: number, panelW = 0): number {
  const room = finite(containerW) ? containerW - (finite(panelW) ? Math.max(0, panelW) : 0) - GRAPH_STRIP_MIN : INBOX_W_DEFAULT;
  return Math.max(INBOX_W_MIN, Math.min(INBOX_W_CAP, Math.round(room)));
}

/** Clamps an inbox width to [min, max for this window and panel]. A non-number gives the default (clamped). */
export function clampInboxWidth(w: unknown, containerW: number, panelW = 0): number {
  const v = finite(w) ? w : INBOX_W_DEFAULT;
  return Math.round(Math.min(maxInboxWidth(containerW, panelW), Math.max(INBOX_W_MIN, v)));
}

export interface FitInput {
  /** Window width. */
  vw: number;
  /** The widths the user picked (what is stored). */
  panelW: number;
  inboxW: number;
  /** An agent panel is open (it takes room beside the inbox). */
  panelOpen: boolean;
  /** The inbox is docked or floating and expanded (it takes room beside the panel); a collapsed one is just a header. */
  inboxExpanded: boolean;
}

/**
 * The widths to show, so that the panel and the expanded inbox together always leave GRAPH_STRIP_MIN of canvas.
 * The picked sizes are wishes: they are kept as they are, and give way here when the window is small (the panel first, down to its
 * minimum, then the inbox down to its minimum) and come back when there is room again. When even both minimums do not fit, the
 * minimums win (the window is simply too small).
 */
export function fitWidths(f: FitInput): { panel: number; inbox: number } {
  const budget = (finite(f.vw) ? f.vw : PANEL_W_CAP + GRAPH_STRIP_MIN) - GRAPH_STRIP_MIN;
  const wantInbox = clampInboxWidth(f.inboxW, INBOX_W_CAP + GRAPH_STRIP_MIN);
  const wantPanel = clampPanelWidth(f.panelW, PANEL_W_CAP + GRAPH_STRIP_MIN);
  const panel = Math.max(PANEL_W_MIN, Math.min(wantPanel, Math.round(budget - inboxFootprint(wantInbox, f.inboxExpanded))));
  const inbox = Math.max(INBOX_W_MIN, Math.min(wantInbox, Math.round(budget - (f.panelOpen ? panel : 0) - (f.inboxExpanded ? INBOX_EDGE_GAP : 0))));
  return { panel, inbox };
}

/** The room an inbox takes beside the panel: its width plus the gap a floating one keeps from the edge (docked, it just has a little to spare). 0 when collapsed. */
export function inboxFootprint(width: number, expanded: boolean): number {
  return expanded ? width + INBOX_EDGE_GAP : 0;
}

/** Tallest a floating inbox may be inside an area of this height. Never below the minimum. */
export function maxInboxHeight(containerH: number): number {
  const room = finite(containerH) ? containerH - 2 * INBOX_EDGE_GAP : INBOX_H_DEFAULT;
  return Math.max(INBOX_H_MIN, Math.min(INBOX_H_CAP, Math.round(room)));
}

/** Clamps a floating inbox's height. `null` / non-numbers mean "default": as tall as the area allows, up to INBOX_H_DEFAULT. */
export function clampInboxHeight(h: unknown, containerH: number): number {
  const max = maxInboxHeight(containerH);
  if (!finite(h)) return Math.min(INBOX_H_DEFAULT, max);
  return Math.round(Math.min(max, Math.max(INBOX_H_MIN, h)));
}

/** Which edge of the inbox is the resize handle: the one facing the middle of the screen. */
export function inboxResizeEdge(side: 'left' | 'right'): 'left' | 'right' {
  return side === 'left' ? 'right' : 'left';
}

/** Width after dragging the inner edge by `dx` px (positive = pointer moved right). Snapped left grows to the right, snapped right grows to the left. */
export function dragInboxWidth(start: number, dx: number, side: 'left' | 'right'): number {
  return side === 'left' ? start + dx : start - dx;
}

/** Arrow-key nudge of the width handle: the arrow pointing away from the inbox grows it. Null for other keys. */
export function nudgeInboxWidth(width: number, key: string, side: 'left' | 'right', step: number): number | null {
  const growKey = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
  const shrinkKey = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
  if (key === growKey) return width + step;
  if (key === shrinkKey) return width - step;
  return null;
}

/** Clamps the top section's height to [TOP_H_MIN, TOP_H_FULL]. A non-number gives the default. */
export function clampTopHeight(h: unknown): number {
  const v = finite(h) ? h : TOP_H_DEFAULT;
  return Math.round(Math.min(TOP_H_FULL, Math.max(TOP_H_MIN, v)));
}

/** Pulls a dragged height onto the nearest stop when it is within a few px of one. */
export function snapTopHeight(h: number, stops: readonly number[] = TOP_H_STOPS, tolerance = SNAP_PX): number {
  const v = clampTopHeight(h);
  let best = v;
  let bestDist = tolerance + 1;
  for (const s of stops) {
    const d = Math.abs(s - v);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

/** The compact header (tighter padding, no "reports to" line) is used whenever the section is not at full height. */
export function isCompactTop(h: number): boolean {
  return clampTopHeight(h) < TOP_H_FULL;
}

/** Next stop above (dir 1) or below (dir -1) the current height, for keyboard resizing. */
export function stepTopHeight(h: number, dir: 1 | -1, stops: readonly number[] = TOP_H_STOPS): number {
  const v = clampTopHeight(h);
  if (dir > 0) return stops.find((s) => s > v) ?? stops[stops.length - 1]!;
  return [...stops].reverse().find((s) => s < v) ?? stops[0]!;
}

// ---- storage ----

const KEY = 'console.layout.v1';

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

/** Reads and validates the saved sizes. Missing, corrupt or blocked storage gives the defaults; bad fields are clamped. */
export function loadLayoutPrefs(storage: StorageLike | null = defaultStorage(), viewportW = Number.POSITIVE_INFINITY): LayoutPrefs {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ...DEFAULT_PREFS };
    const o = parsed as Record<string, unknown>;
    return {
      // The stored width is the user's wish, so clamp it only against the hard limits here; the window decides at render time.
      panelW: clampPanelWidth(o.panelW, Number.isFinite(viewportW) ? viewportW : PANEL_W_CAP + GRAPH_STRIP_MIN),
      topH: clampTopHeight(o.topH),
      inboxW: clampInboxWidth(o.inboxW, INBOX_W_CAP + GRAPH_STRIP_MIN),
      inboxH: finite(o.inboxH) ? Math.round(Math.min(INBOX_H_CAP, Math.max(INBOX_H_MIN, o.inboxH))) : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveLayoutPrefs(prefs: LayoutPrefs, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ panelW: prefs.panelW, topH: prefs.topH, inboxW: prefs.inboxW, inboxH: prefs.inboxH }));
  } catch {
    // Blocked or full storage: the sizes just do not survive a reload.
  }
}

/** Reads a JSON object stored under `key`; null when missing, corrupt, not an object, or the storage throws. */
function readObject(storage: StorageLike | null, key: string): Record<string, unknown> | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function writeValue(storage: StorageLike | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Blocked or full storage: the choice just does not survive a reload.
  }
}

// ---- New agent dialog: the model and effort last chosen for each role ----

const ROLE_PICKS_KEY = 'console.layout.rolePicks';
type PickRole = keyof typeof ROLE_DEFAULTS;
export interface RolePick {
  model: string;
  effort: EffortLevel;
}

const isEffort = (v: unknown): v is EffortLevel => EFFORT_OPTIONS.some((o) => o.id === v);

/** The model and effort the New agent dialog starts from for a role: the last ones chosen for it, else the role's default model and medium. */
export function loadRolePick(role: PickRole, storage: StorageLike | null = defaultStorage()): RolePick {
  const fallback: RolePick = { model: ROLE_DEFAULTS[role].model, effort: 'medium' };
  const entry = readObject(storage, ROLE_PICKS_KEY)?.[role];
  if (typeof entry !== 'object' || entry === null) return fallback;
  const o = entry as Record<string, unknown>;
  return {
    model: typeof o.model === 'string' && o.model.trim() !== '' ? o.model : fallback.model,
    effort: isEffort(o.effort) ? o.effort : fallback.effort,
  };
}

/** Remembers the model and effort used for a role; the other roles keep theirs. */
export function saveRolePick(role: PickRole, pick: RolePick, storage: StorageLike | null = defaultStorage()): void {
  const all = readObject(storage, ROLE_PICKS_KEY) ?? {};
  writeValue(storage, ROLE_PICKS_KEY, { ...all, [role]: { model: pick.model, effort: pick.effort } });
}

// ---- inbox column: Inbox or Activity ----

const INBOX_VIEW_KEY = 'console.layout.inboxView';
export type InboxView = 'inbox' | 'activity';

export function loadInboxView(storage: StorageLike | null = defaultStorage()): InboxView {
  try {
    return storage?.getItem(INBOX_VIEW_KEY) === 'activity' ? 'activity' : 'inbox';
  } catch {
    return 'inbox';
  }
}

export function saveInboxView(view: InboxView, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(INBOX_VIEW_KEY, view);
  } catch {
    // Blocked storage: the view just does not survive a reload.
  }
}

// ---- Activity view: when it was last visible ----

const ACTIVITY_SEEN_KEY = 'console.layout.activitySeen';

/** Epoch ms when the Activity view was last visible; null when never (or unreadable). */
export function loadActivitySeen(storage: StorageLike | null = defaultStorage()): number | null {
  try {
    const n = Number(storage?.getItem(ACTIVITY_SEEN_KEY) ?? Number.NaN);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveActivitySeen(at: number, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(ACTIVITY_SEEN_KEY, String(Math.round(at)));
  } catch {
    // Blocked storage: the "new since" line just does not survive a reload.
  }
}

/**
 * Where the "New since you last looked" line goes in a newest-first feed: the id of the first event at or before `seenAt`, when
 * at least one event above it is newer. Null when there is nothing new, nothing old, or the view was never seen.
 */
export function newSinceSplit(events: readonly { id: string; at: string }[], seenAt: number | null): string | null {
  if (seenAt === null) return null;
  let sawNew = false;
  for (const e of events) {
    const t = Date.parse(e.at);
    if (Number.isFinite(t) && t > seenAt) sawNew = true;
    else return sawNew ? e.id : null;
  }
  return null;
}

// ---- shared in-memory copy (every panel instance and the graph read the same sizes) ----

let current: LayoutPrefs | null = null;
const listeners = new Set<() => void>();

function getLayoutPrefs(): LayoutPrefs {
  if (current === null) current = loadLayoutPrefs();
  return current;
}

/** Updates the shared sizes (clamped) and tells subscribers; `persist: false` is for the live frames of a drag. */
export function setLayoutPrefs(patch: Partial<LayoutPrefs>, opts: { persist?: boolean } = {}): void {
  const prev = getLayoutPrefs();
  const next: LayoutPrefs = {
    panelW: patch.panelW === undefined ? prev.panelW : clampPanelWidth(patch.panelW, PANEL_W_CAP + GRAPH_STRIP_MIN),
    topH: patch.topH === undefined ? prev.topH : clampTopHeight(patch.topH),
    inboxW: patch.inboxW === undefined ? prev.inboxW : clampInboxWidth(patch.inboxW, INBOX_W_CAP + GRAPH_STRIP_MIN),
    inboxH:
      patch.inboxH === undefined
        ? prev.inboxH
        : patch.inboxH === null || !finite(patch.inboxH)
          ? null
          : Math.round(Math.min(INBOX_H_CAP, Math.max(INBOX_H_MIN, patch.inboxH))),
  };
  if (next.panelW !== prev.panelW || next.topH !== prev.topH || next.inboxW !== prev.inboxW || next.inboxH !== prev.inboxH) {
    current = next;
    for (const l of listeners) l();
  }
  if (opts.persist !== false) saveLayoutPrefs(getLayoutPrefs());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLayoutPrefs(): LayoutPrefs {
  return useSyncExternalStore(subscribe, getLayoutPrefs, () => DEFAULT_PREFS);
}

function subscribeViewport(l: () => void): () => void {
  window.addEventListener('resize', l);
  return () => window.removeEventListener('resize', l);
}

/** The window width, shared by every component that lays itself out against it, so they all re-fit in the same render. */
export function useViewportWidth(): number {
  return useSyncExternalStore(subscribeViewport, () => window.innerWidth, () => 1280);
}
