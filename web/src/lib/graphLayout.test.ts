import { describe, expect, it } from 'vitest';
import { NODE_H, NODE_W, fitTransform, gridColumns, gridPosition, layoutTree, resolvePositions, routeBetween, stackId, type LayoutAgent, type Positions } from './graphLayout';

const agent = (id: string, reportsTo: string | null = null): LayoutAgent => ({ id, reportsTo });

function overlaps(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H;
}

function expectNoOverlap(positions: Positions): void {
  const ids = Object.keys(positions);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) expect(overlaps(positions[ids[i]!]!, positions[ids[j]!]!), `${ids[i]} vs ${ids[j]}`).toBe(false);
}

describe('plain grid (nobody leads anybody)', () => {
  it('uses up to 3 columns for small groups, then a roughly square grid capped at 4', () => {
    expect([1, 2, 3, 4, 5, 9, 10, 16, 30].map(gridColumns)).toEqual([1, 2, 3, 2, 3, 3, 4, 4, 4]);
  });

  it('places cards row by row without overlap and centres a partly filled last row', () => {
    const count = 5;
    const spots = Array.from({ length: count }, (_, i) => gridPosition(i, count));
    const positions: Positions = Object.fromEntries(spots.map((s, i) => [String(i), s]));
    expectNoOverlap(positions);
    expect(spots[0]).toEqual({ x: 0, y: 0 });
    expect(spots[3]!.x).toBeGreaterThan(0);
  });

  it('lays out one agent and three agents as loose cards', () => {
    expect(layoutTree([agent('a')]).positions).toEqual({ a: { x: 0, y: 0 } });
    const three = layoutTree([agent('a'), agent('b'), agent('c')]);
    expect(three.loose).toEqual(['a', 'b', 'c']);
    expect(three.links).toEqual([]);
    expect(three.positions.a!.y).toBe(three.positions.b!.y);
    expectNoOverlap(three.positions);
  });
});

describe('tree layout', () => {
  const team = [agent('boss'), ...[1, 2, 3, 4, 5, 6].map((n) => agent(`w${n}`, 'boss'))];

  it('puts workers in one row below the orchestrator, which is centred over them', () => {
    const l = layoutTree(team);
    const ys = new Set([1, 2, 3, 4, 5, 6].map((n) => l.positions[`w${n}`]!.y));
    expect(ys.size).toBe(1);
    expect(l.positions.w1!.y).toBeGreaterThan(l.positions.boss!.y + NODE_H);
    const first = l.positions.w1!.x;
    const last = l.positions.w6!.x;
    expect(l.positions.boss!.x).toBeCloseTo((first + last) / 2, 5);
    expect(l.positions.w1!.x).toBeLessThan(l.positions.w2!.x);
    expectNoOverlap(l.positions);
    expect(l.links).toHaveLength(6);
    expect(l.leaders).toEqual(['boss']);
  });

  it('keeps unlinked agents together beside the team, from the top', () => {
    const l = layoutTree([...team, agent('x'), agent('y')]);
    const teamRight = Math.max(...[1, 2, 3, 4, 5, 6].map((n) => l.positions[`w${n}`]!.x + NODE_W));
    expect(l.positions.x!.x).toBeGreaterThan(teamRight);
    expect(l.positions.y!.x).toBe(l.positions.x!.x);
    expect(l.positions.x!.y).toBe(0);
    expect(l.loose).toEqual(['x', 'y']);
    expectNoOverlap(l.positions);
  });

  it('supports nested teams and keeps sibling subtrees apart', () => {
    const l = layoutTree([agent('top'), agent('lead', 'top'), agent('solo', 'top'), agent('a', 'lead'), agent('b', 'lead'), agent('c', 'lead')]);
    expect(l.leaders).toEqual(['top', 'lead']);
    expect(l.positions.lead!.y).toBeLessThan(l.positions.a!.y);
    expect(l.positions.a!.y).toBeGreaterThan(l.positions.solo!.y);
    expectNoOverlap(l.positions);
    // the nested leader sits over its own workers
    expect(l.positions.lead!.x).toBeCloseTo((l.positions.a!.x + l.positions.c!.x) / 2, 5);
  });

  it('lays several teams side by side', () => {
    const l = layoutTree([agent('p'), agent('q'), agent('p1', 'p'), agent('p2', 'p'), agent('q1', 'q')]);
    expect(l.positions.p!.y).toBe(l.positions.q!.y);
    expect(l.positions.q!.x).toBeGreaterThan(l.positions.p2!.x);
    expectNoOverlap(l.positions);
  });

  it('treats a leader that is not on the graph (finished or deleted) as no leader', () => {
    const l = layoutTree([agent('w', 'gone')]);
    expect(l.loose).toEqual(['w']);
    expect(l.links).toEqual([]);
  });

  it('survives reporting cycles and self-reports', () => {
    const l = layoutTree([agent('a', 'b'), agent('b', 'a'), agent('c', 'c')]);
    expect(Object.keys(l.positions).sort()).toEqual(['a', 'b', 'c']);
    expectNoOverlap(l.positions);
  });
});

describe('collapsed teams', () => {
  const agents = [agent('boss'), agent('w1', 'boss'), agent('w2', 'boss'), agent('sub', 'boss'), agent('s1', 'sub'), agent('other')];

  it('folds the whole team (nested too) into one stack below its leader', () => {
    const l = layoutTree(agents, new Set(['boss']));
    const sid = stackId('boss');
    expect(l.stacks[sid]).toEqual(['w1', 'w2', 'sub', 's1']);
    expect(l.positions.w1).toBeUndefined();
    expect(l.positions[sid]!.y).toBeGreaterThan(l.positions.boss!.y);
    expect(l.positions[sid]!.x).toBe(l.positions.boss!.x);
    expect(l.links).toEqual([{ from: 'boss', to: sid }]);
    expect(l.shownBy.s1).toBe(sid);
    expect(l.shownBy.boss).toBe('boss');
    expectNoOverlap(l.positions);
  });

  it('folds only the nested team when only it is collapsed', () => {
    const l = layoutTree(agents, new Set(['sub']));
    expect(l.stacks[stackId('sub')]).toEqual(['s1']);
    expect(l.positions.w1).toBeDefined();
    expect(l.positions.s1).toBeUndefined();
  });

  it('ignores a collapsed flag on an agent that leads nobody', () => {
    const l = layoutTree(agents, new Set(['other']));
    expect(l.stacks).toEqual({});
  });
});

describe('saved positions', () => {
  const l = layoutTree([agent('boss'), agent('w1', 'boss'), agent('w2', 'boss')], new Set());

  it('override the automatic ones, only for the agents that have one', () => {
    const out = resolvePositions(l, { w1: { x: 500, y: 600 }, w2: null });
    expect(out.w1).toEqual({ x: 500, y: 600 });
    expect(out.w2).toEqual(l.positions.w2);
    expect(out.boss).toEqual(l.positions.boss);
  });

  it('move a stack along with its leader', () => {
    const c = layoutTree([agent('boss'), agent('w1', 'boss')], new Set(['boss']));
    const sid = stackId('boss');
    const out = resolvePositions(c, { boss: { x: c.positions.boss!.x + 300, y: c.positions.boss!.y + 50 } });
    expect(out[sid]!.x - c.positions[sid]!.x).toBe(300);
    expect(out[sid]!.y - c.positions[sid]!.y).toBe(50);
  });
});

describe('routeBetween (temporary lines)', () => {
  const at = (col: number, row = 0) => ({ x: col * (NODE_W + 40), y: row * (NODE_H + 90) });

  it('joins cards side by side right to left', () => {
    expect(routeBetween(at(0), at(1), [])).toEqual({ swap: false, from: 'r', to: 'l' });
    expect(routeBetween(at(1), at(0), [])).toEqual({ swap: true, from: 'r', to: 'l' });
  });

  it('joins a card above another bottom to top', () => {
    expect(routeBetween(at(0, 0), at(0, 1), [])).toEqual({ swap: false, from: 'b', to: 't' });
    expect(routeBetween(at(0, 1), at(0, 0), [])).toEqual({ swap: true, from: 'b', to: 't' });
  });

  it('arcs under both cards when another card sits between them', () => {
    const r = routeBetween(at(0), at(2), [at(1)]);
    expect(r.from).toBe('b');
    expect(r.to).toBe('b');
  });

  it('arcs over them when the space under is taken too', () => {
    const r = routeBetween(at(0), at(2), [at(1), { x: at(1).x, y: NODE_H + 20 }]);
    expect(r.from).toBe('t');
    expect(r.to).toBe('t');
  });

  it('goes around a card that blocks a vertical line', () => {
    const r = routeBetween(at(0, 0), at(0, 2), [at(0, 1)]);
    expect(`${r.from}${r.to}`).not.toBe('bt');
  });
});

describe('fitTransform', () => {
  const opts = { minZoom: 0.25, maxZoom: 1, pad: 20 };

  it('never zooms in past the maximum and centres a small graph in the free area', () => {
    const t = fitTransform([{ x: 0, y: 0, w: NODE_W, h: NODE_H }], { x: 100, y: 0, w: 1000, h: 600 }, opts)!;
    expect(t.zoom).toBe(1);
    expect(t.x + NODE_W / 2).toBeCloseTo(600, 5);
    expect(t.y + NODE_H / 2).toBeCloseTo(300, 5);
  });

  it('zooms out until everything fits inside the free area', () => {
    const boxes = [
      { x: 0, y: 0, w: NODE_W, h: NODE_H },
      { x: 2000, y: 0, w: NODE_W, h: NODE_H },
    ];
    const free = { x: 0, y: 0, w: 800, h: 500 };
    const t = fitTransform(boxes, free, opts)!;
    expect(t.zoom).toBeLessThan(0.4);
    const left = t.x;
    const right = (2000 + NODE_W) * t.zoom + t.x;
    expect(left).toBeGreaterThanOrEqual(free.x + opts.pad - 0.001);
    expect(right).toBeLessThanOrEqual(free.x + free.w - opts.pad + 0.001);
  });

  it('keeps the focus card centred when everything cannot fit at the minimum zoom', () => {
    const boxes = [
      { x: 0, y: 0, w: NODE_W, h: NODE_H },
      { x: 3000, y: 0, w: NODE_W, h: NODE_H },
    ];
    const free = { x: 100, y: 0, w: 600, h: 500 };
    const focus = { x: 3000, y: 0, w: NODE_W, h: NODE_H };
    const t = fitTransform(boxes, free, { minZoom: 0.4, maxZoom: 1, pad: 20, focus })!;
    expect(t.clamped).toBe(true);
    expect(t.zoom).toBe(0.4);
    expect((3000 + NODE_W / 2) * t.zoom + t.x).toBeCloseTo(400, 5);
    // without a focus, or when it fits, the whole graph is centred
    expect(fitTransform(boxes, free, { minZoom: 0.4, maxZoom: 1, pad: 20 })!.clamped).toBe(true);
    expect(fitTransform([boxes[0]!], free, { minZoom: 0.4, maxZoom: 1, pad: 20, focus })!.clamped).toBe(false);
  });

  it('stops at the minimum zoom and returns null without boxes or space', () => {
    const wide = [
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 100000, y: 0, w: 10, h: 10 },
    ];
    expect(fitTransform(wide, { x: 0, y: 0, w: 500, h: 500 }, opts)!.zoom).toBe(0.25);
    expect(fitTransform([], { x: 0, y: 0, w: 500, h: 500 }, opts)).toBeNull();
    expect(fitTransform(wide, { x: 0, y: 0, w: 0, h: 500 }, opts)).toBeNull();
  });
});
