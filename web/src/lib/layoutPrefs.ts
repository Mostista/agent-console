/**
 * Layout sizes the user dragged in the agent panel. Global (the same for every agent), kept in localStorage.
 * The clamp / snap helpers are pure; storage access is always wrapped in try/catch and falls back to the defaults.
 */
import { useSyncExternalStore } from 'react';

export const PANEL_W_DEFAULT = 520;
export const PANEL_W_MIN = 360;
/** The graph strip that must stay usable to the left of the slide-over. */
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
export const TOP_H_STOPS: readonly number[] = [TOP_H_MIN, TOP_H_DEFAULT, TOP_H_FULL];
const SNAP_PX = 8;

export interface LayoutPrefs {
  /** Width the user picked for the slide-over. The width actually shown also depends on the window (see clampPanelWidth). */
  panelW: number;
  topH: number;
}

export const DEFAULT_PREFS: LayoutPrefs = { panelW: PANEL_W_DEFAULT, topH: TOP_H_DEFAULT };

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Widest the slide-over may be in a window of this width: leaves a usable strip of graph. Never below the minimum. */
export function maxPanelWidth(viewportW: number): number {
  const room = finite(viewportW) ? viewportW - GRAPH_STRIP_MIN : PANEL_W_DEFAULT;
  return Math.max(PANEL_W_MIN, Math.min(PANEL_W_CAP, Math.round(room)));
}

/** Clamps a slide-over width to [min, max for this window]. A non-number gives the default (clamped). */
export function clampPanelWidth(w: unknown, viewportW: number): number {
  const v = finite(w) ? w : PANEL_W_DEFAULT;
  return Math.round(Math.min(maxPanelWidth(viewportW), Math.max(PANEL_W_MIN, v)));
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
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveLayoutPrefs(prefs: LayoutPrefs, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ panelW: prefs.panelW, topH: prefs.topH }));
  } catch {
    // Blocked or full storage: the sizes just do not survive a reload.
  }
}

// ---- shared in-memory copy (every panel instance and the graph read the same sizes) ----

let current: LayoutPrefs | null = null;
const listeners = new Set<() => void>();

export function getLayoutPrefs(): LayoutPrefs {
  if (current === null) current = loadLayoutPrefs();
  return current;
}

/** Updates the shared sizes (clamped) and tells subscribers; `persist: false` is for the live frames of a drag. */
export function setLayoutPrefs(patch: Partial<LayoutPrefs>, opts: { persist?: boolean } = {}): void {
  const prev = getLayoutPrefs();
  const next: LayoutPrefs = {
    panelW: patch.panelW === undefined ? prev.panelW : clampPanelWidth(patch.panelW, PANEL_W_CAP + GRAPH_STRIP_MIN),
    topH: patch.topH === undefined ? prev.topH : clampTopHeight(patch.topH),
  };
  if (next.panelW !== prev.panelW || next.topH !== prev.topH) {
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

/** The slide-over width actually shown in this window. */
export function effectivePanelWidth(viewportW = typeof window === 'undefined' ? 1280 : window.innerWidth): number {
  return clampPanelWidth(getLayoutPrefs().panelW, viewportW);
}
