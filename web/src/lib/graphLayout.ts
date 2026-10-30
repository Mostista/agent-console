/**
 * Node layout for the Graph tab. Pure helpers only:
 * - `layoutTree`: the automatic tree (orchestrators on top, their workers in a row below, nested teams, a loose group beside the teams)
 * - `resolvePositions`: saved positions (dragged by the user) win over the automatic ones
 * - `fitTransform`: the view that fits a set of boxes into a free rectangle
 */

export interface XY {
  x: number;
  y: number;
}

export type Positions = Record<string, XY>;

export const NODE_W = 176;
export const NODE_H = 114;
/** Space between siblings in a row. */
const GAP_X = 32;
/** Space between a card and the row of its workers (room for the curve and the collapse chevron). */
const LEVEL_GAP = 92;
/** Space between two separate teams. */
const TEAM_GAP = 72;
/** Space between the last team and the loose group. */
const LOOSE_GAP = 112;
const LOOSE_GAP_Y = 44;

/** Id prefix of the stacked card that stands in for a collapsed team. */
export const STACK_PREFIX = 'stack:';
export const stackId = (leaderId: string): string => `${STACK_PREFIX}${leaderId}`;
export const isStackId = (id: string): boolean => id.startsWith(STACK_PREFIX);
export const leaderOfStack = (id: string): string => id.slice(STACK_PREFIX.length);

export interface LayoutAgent {
  id: string;
  reportsTo: string | null;
}

export interface TreeLayout {
  /** Automatic top-left position of every visible node: agent ids, and stack ids for collapsed teams. */
  positions: Positions;
  /** Reports-to links between visible nodes: leader (agent) to worker (agent) or to the stack that holds its team. */
  links: { from: string; to: string }[];
  /** Collapsed teams: stack id to every agent hidden inside it (all descendants), in order. */
  stacks: Record<string, string[]>;
  /** Agents that lead someone (they get the collapse chevron). */
  leaders: string[];
  /** Agent id to the id of the node that shows it: itself, or the stack it is folded into. */
  shownBy: Record<string, string>;
  /** Agents that report to nobody and lead nobody. */
  loose: string[];
}

/** Columns of the plain grid used when nobody leads anybody: 1 per column up to 3, then roughly square, never more than 4 wide. */
export function gridColumns(count: number): number {
  if (count <= 3) return Math.max(1, count);
  return Math.min(4, Math.ceil(Math.sqrt(count)));
}

/** Top-left position of the `index`-th card in a tidy grid of `count` cards, centred on the origin horizontally. */
export function gridPosition(index: number, count: number): XY {
  const cols = gridColumns(count);
  const row = Math.floor(index / cols);
  const col = index % cols;
  const inThisRow = Math.min(cols, count - row * cols);
  // The last row is centred when it is not full.
  const offset = ((cols - inThisRow) * (NODE_W + GAP_X)) / 2;
  return { x: col * (NODE_W + GAP_X) + offset, y: row * (NODE_H + 40) };
}

/**
 * The automatic layout. Agents are given in display order; `collapsed` holds the ids of leaders whose team is folded.
 * A `reportsTo` that names nobody on the graph (finished, deleted) counts as "reports to nobody"; cycles are cut.
 */
export function layoutTree(agents: readonly LayoutAgent[], collapsed: ReadonlySet<string> = new Set()): TreeLayout {
  const known = new Set(agents.map((a) => a.id));
  const parentOf: Record<string, string | null> = {};
  for (const a of agents) parentOf[a.id] = a.reportsTo && a.reportsTo !== a.id && known.has(a.reportsTo) ? a.reportsTo : null;
  // Cut cycles: walking up from any agent must end at a root.
  for (const a of agents) {
    const seen = new Set<string>();
    let cur: string | null = a.id;
    while (cur !== null && parentOf[cur] !== null) {
      if (seen.has(cur)) {
        parentOf[cur] = null;
        break;
      }
      seen.add(cur);
      cur = parentOf[cur]!;
    }
  }
  const children: Record<string, string[]> = {};
  for (const a of agents) children[a.id] = [];
  for (const a of agents) {
    const p = parentOf[a.id];
    if (p) children[p]!.push(a.id);
  }

  const positions: Positions = {};
  const links: TreeLayout['links'] = [];
  const stacks: TreeLayout['stacks'] = {};
  const shownBy: Record<string, string> = {};
  const leaders = agents.filter((a) => children[a.id]!.length > 0).map((a) => a.id);

  const descendants = (id: string): string[] => children[id]!.flatMap((c) => [c, ...descendants(c)]);
  /** What hangs below a node on screen: its workers, or the one stack that stands for them. */
  const below = (id: string): string[] => (collapsed.has(id) && children[id]!.length > 0 ? [stackId(id)] : (children[id] ?? []));

  const widths: Record<string, number> = {};
  const measure = (id: string): number => {
    const kids = below(id);
    const w = kids.length === 0 ? NODE_W : Math.max(NODE_W, kids.reduce((sum, k) => sum + (isStackId(k) ? NODE_W : measure(k)), 0) + GAP_X * (kids.length - 1));
    widths[id] = w;
    return w;
  };

  const place = (id: string, left: number, depth: number): void => {
    shownBy[id] = id;
    const w = widths[id]!;
    const y = depth * (NODE_H + LEVEL_GAP);
    const kids = below(id);
    if (kids.length === 0) {
      positions[id] = { x: left + (w - NODE_W) / 2, y };
      return;
    }
    let cursor = left;
    const centres: number[] = [];
    for (const k of kids) {
      links.push({ from: id, to: k });
      if (isStackId(k)) {
        positions[k] = { x: cursor, y: y + NODE_H + LEVEL_GAP };
        stacks[k] = descendants(id);
        for (const m of stacks[k]!) shownBy[m] = k;
        centres.push(cursor + NODE_W / 2);
        cursor += NODE_W + GAP_X;
      } else {
        place(k, cursor, depth + 1);
        centres.push(positions[k]!.x + NODE_W / 2);
        cursor += widths[k]! + GAP_X;
      }
    }
    positions[id] = { x: (centres[0]! + centres[centres.length - 1]!) / 2 - NODE_W / 2, y };
  };

  const roots = agents.filter((a) => parentOf[a.id] === null).map((a) => a.id);
  const teams = roots.filter((id) => children[id]!.length > 0);
  const loose = roots.filter((id) => children[id]!.length === 0);

  let cursor = 0;
  for (const id of teams) {
    measure(id);
    place(id, cursor, 0);
    cursor += widths[id]! + TEAM_GAP;
  }

  if (teams.length === 0) {
    loose.forEach((id, i) => {
      positions[id] = gridPosition(i, loose.length);
      shownBy[id] = id;
    });
  } else if (loose.length > 0) {
    // Beside the teams, from the top: one column for a few, two for more, three for many.
    const cols = loose.length <= 3 ? 1 : loose.length <= 8 ? 2 : 3;
    const x0 = cursor - TEAM_GAP + LOOSE_GAP;
    loose.forEach((id, i) => {
      positions[id] = { x: x0 + (i % cols) * (NODE_W + GAP_X), y: Math.floor(i / cols) * (NODE_H + LOOSE_GAP_Y) };
      shownBy[id] = id;
    });
  }
  return { positions, links, stacks, leaders, shownBy, loose };
}

/** Where each visible node sits: the position the user saved, else the automatic one. A stack follows its leader. */
export function resolvePositions(layout: TreeLayout, saved: Readonly<Record<string, XY | null | undefined>>): Positions {
  const out: Positions = {};
  for (const [id, auto] of Object.entries(layout.positions)) {
    if (isStackId(id)) continue;
    out[id] = saved[id] ?? auto;
  }
  for (const id of Object.keys(layout.stacks)) {
    const leader = leaderOfStack(id);
    const autoStack = layout.positions[id]!;
    const autoLeader = layout.positions[leader]!;
    const at = out[leader] ?? autoLeader;
    out[id] = { x: at.x + (autoStack.x - autoLeader.x), y: at.y + (autoStack.y - autoLeader.y) };
  }
  return out;
}

/**
 * A free spot right of `origin`, moving right (then down) until it overlaps nothing; `taken` holds the top-left of every other node.
 * The graph no longer places copies by hand (the tree layout gives them a slot); kept for callers that still want a free spot.
 */
export function freeSpotNextTo(origin: XY, taken: readonly XY[], gap = 24): XY {
  const overlaps = (p: XY) => taken.some((t) => Math.abs(t.x - p.x) < NODE_W + 8 && Math.abs(t.y - p.y) < NODE_H + 8);
  for (let row = 0; row < 12; row++) {
    for (let col = 1; col <= 12; col++) {
      const p = { x: origin.x + col * (NODE_W + gap), y: origin.y + row * (NODE_H + gap) };
      if (!overlaps(p)) return p;
    }
  }
  return { x: origin.x + NODE_W + gap, y: origin.y };
}

export type Side = 't' | 'b' | 'l' | 'r';

export interface Route {
  /** True when the line starts at the second card (`b`) instead of the first (`a`). */
  swap: boolean;
  /** Side of the starting card the line leaves from, and side of the other card it arrives at. */
  from: Side;
  to: Side;
}

const anchor = (p: XY, side: Side): XY => (side === 't' ? { x: p.x + NODE_W / 2, y: p.y } : side === 'b' ? { x: p.x + NODE_W / 2, y: p.y + NODE_H } : side === 'l' ? { x: p.x, y: p.y + NODE_H / 2 } : { x: p.x + NODE_W, y: p.y + NODE_H / 2 });

/** Does the segment p-q cross the rectangle (grown by `pad`)? */
function segmentHitsBox(p: XY, q: XY, box: Box, pad = 4): boolean {
  const x0 = box.x - pad;
  const y0 = box.y - pad;
  const x1 = box.x + box.w + pad;
  const y1 = box.y + box.h + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [pp, qq] of [
    [-dx, p.x - x0],
    [dx, x1 - p.x],
    [-dy, p.y - y0],
    [dy, y1 - p.y],
  ] as const) {
    if (pp === 0) {
      if (qq < 0) return false;
    } else {
      const r = qq / pp;
      if (pp < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return true;
}

const boxesOverlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * How a temporary line between two unlinked cards leaves and arrives, so it does not run through other cards:
 * bottom to top when one card is clearly above the other, else right to left; when a card is in the way, an arc
 * under (or over) both cards.
 */
export function routeBetween(pa: XY, pb: XY, others: readonly XY[]): Route {
  const boxes: Box[] = others.map((o) => ({ x: o.x, y: o.y, w: NODE_W, h: NODE_H }));
  const aUpper = pa.y <= pb.y;
  const aLeft = pa.x <= pb.x;
  const upper = aUpper ? pa : pb;
  const lower = aUpper ? pb : pa;
  const left = aLeft ? pa : pb;
  const right = aLeft ? pb : pa;
  const free = (p: XY, q: XY) => !boxes.some((b) => segmentHitsBox(p, q, b));
  const options: Route[] = [];
  if (Math.abs(pa.y - pb.y) > NODE_H + 24) options.push({ swap: !aUpper, from: 'b', to: 't' });
  options.push({ swap: !aLeft, from: 'r', to: 'l' });
  for (const o of options) {
    const a = o.from === 'b' ? anchor(upper, 'b') : anchor(left, 'r');
    const b = o.from === 'b' ? anchor(lower, 't') : anchor(right, 'l');
    if (free(a, b)) return o;
  }
  // Something is in the way: arc under both cards, else over them.
  const x0 = Math.min(pa.x, pb.x);
  const x1 = Math.max(pa.x, pb.x) + NODE_W;
  const below: Box = { x: x0, y: Math.max(pa.y, pb.y) + NODE_H, w: x1 - x0, h: 56 };
  const above: Box = { x: x0, y: Math.min(pa.y, pb.y) - 56, w: x1 - x0, h: 56 };
  const clear = (zone: Box) => !boxes.some((b) => boxesOverlap(zone, b));
  if (clear(below)) return { swap: !aLeft, from: 'b', to: 'b' };
  if (clear(above)) return { swap: !aLeft, from: 't', to: 't' };
  return options[0]!;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The viewport (flow-to-screen transform) that shows every box inside `free` (screen pixels, relative to the canvas),
 * centred, never zoomed in past `maxZoom` nor out past `minZoom`. `pad` is breathing room around the boxes in screen pixels.
 */
export function fitTransform(
  boxes: readonly Box[],
  free: Box,
  opts: { minZoom: number; maxZoom: number; pad: number; focus?: Box },
): { x: number; y: number; zoom: number; clamped: boolean } | null {
  if (boxes.length === 0 || free.w <= 0 || free.h <= 0) return null;
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  const bw = maxX - minX;
  const bh = maxY - minY;
  const availW = Math.max(40, free.w - opts.pad * 2);
  const availH = Math.max(40, free.h - opts.pad * 2);
  const wanted = Math.min(availW / bw, availH / bh);
  const zoom = Math.min(opts.maxZoom, Math.max(opts.minZoom, wanted));
  const clamped = wanted < opts.minZoom;
  const y = free.y + (free.h - bh * zoom) / 2 - minY * zoom;
  // Everything cannot fit at a readable size: keep the focus card (the open agent) in the middle of the free area instead.
  if (clamped && opts.focus) return { zoom, clamped, x: free.x + free.w / 2 - (opts.focus.x + opts.focus.w / 2) * zoom, y };
  return { zoom, clamped, x: free.x + (free.w - bw * zoom) / 2 - minX * zoom, y };
}
