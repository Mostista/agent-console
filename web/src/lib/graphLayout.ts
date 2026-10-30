/** Node layout for the Graph tab (pure helpers + localStorage persistence of manually dragged positions). */

export interface XY {
  x: number;
  y: number;
}

export const NODE_W = 176;
export const NODE_H = 114;
const GAP_X = 40;
const GAP_Y = 40;
const STORAGE_KEY = 'console.graph.positions';

/** Columns of the tidy grid: 1 agent per column up to 3, then roughly square, never more than 4 wide. */
export function gridColumns(count: number): number {
  if (count <= 3) return Math.max(1, count);
  return Math.min(4, Math.ceil(Math.sqrt(count)));
}

/** Top-left position of the `index`-th card in a tidy grid of `count` cards, centred on the origin horizontally. */
export function gridPosition(index: number, count: number): XY {
  const cols = gridColumns(count);
  const row = Math.floor(index / cols);
  const col = index % cols;
  const rowsInThisRow = Math.min(cols, count - row * cols);
  // The last row is centred when it is not full.
  const offset = ((cols - rowsInThisRow) * (NODE_W + GAP_X)) / 2;
  return { x: col * (NODE_W + GAP_X) + offset, y: row * (NODE_H + GAP_Y) };
}

const isXY = (v: unknown): v is XY =>
  typeof v === 'object' && v !== null && Number.isFinite((v as XY).x) && Number.isFinite((v as XY).y);

export type Positions = Record<string, XY>;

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

/** Manually placed positions per agent id. Missing, corrupt or blocked storage gives {}. */
export function loadPositions(storage: StorageLike | null = defaultStorage()): Positions {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Positions = {};
    for (const [id, pos] of Object.entries(parsed)) if (isXY(pos)) out[id] = { x: pos.x, y: pos.y };
    return out;
  } catch {
    return {};
  }
}

export function savePositions(positions: Positions, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(positions));
  } catch {
    /* storage full or blocked: positions just won't be remembered */
  }
}

/** Position of each agent: the remembered manual one, else its tidy-grid slot. */
export function layoutPositions(ids: readonly string[], manual: Positions): Positions {
  const out: Positions = {};
  ids.forEach((id, i) => {
    out[id] = manual[id] ?? gridPosition(i, ids.length);
  });
  return out;
}
