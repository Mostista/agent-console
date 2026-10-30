import { describe, expect, it } from 'vitest';
import { NODE_H, NODE_W, gridColumns, gridPosition, layoutPositions, loadPositions, savePositions, type StorageLike } from './graphLayout';

function memory(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe('grid layout', () => {
  it('uses up to 3 columns for small teams, then a roughly square grid capped at 4', () => {
    expect([1, 2, 3, 4, 5, 9, 10, 16, 30].map(gridColumns)).toEqual([1, 2, 3, 2, 3, 3, 4, 4, 4]);
  });

  it('places cards row by row without overlap', () => {
    const count = 6;
    const cols = gridColumns(count);
    const spots = Array.from({ length: count }, (_, i) => gridPosition(i, count));
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const a = spots[i]!;
        const b = spots[j]!;
        const overlap = Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H;
        expect(overlap, `${i} vs ${j}`).toBe(false);
      }
    }
    expect(spots[0]).toEqual({ x: 0, y: 0 });
    expect(spots[cols]?.x).toBe(0);
    expect(spots[cols]?.y).toBeGreaterThan(NODE_H);
  });

  it('centres a partly filled last row', () => {
    const full = gridPosition(0, 5); // 3 columns: row 0 is full
    const lone = gridPosition(3, 4); // 2 columns, last row full: second column, no offset
    expect(full.x).toBe(0);
    expect(lone.x).toBe(NODE_W + 40);
    const two = gridPosition(3, 5); // 3 columns, last row holds 2 cards: shifted by half a slot
    expect(two.x).toBeGreaterThan(0);
  });
});

describe('remembered positions', () => {
  it('round-trips through storage and ignores junk', () => {
    const store = memory();
    savePositions({ a: { x: 10, y: 20 } }, store);
    expect(loadPositions(store)).toEqual({ a: { x: 10, y: 20 } });
    expect(loadPositions(memory({ 'console.graph.positions': '{oops' }))).toEqual({});
    expect(loadPositions(memory({ 'console.graph.positions': '[1]' }))).toEqual({});
    expect(loadPositions(memory({ 'console.graph.positions': JSON.stringify({ a: { x: 1, y: 2 }, b: { x: 'no' }, c: null }) }))).toEqual({ a: { x: 1, y: 2 } });
  });

  it('survives storage that throws or does not exist', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadPositions(broken)).toEqual({});
    expect(() => savePositions({ a: { x: 1, y: 1 } }, broken)).not.toThrow();
    expect(loadPositions(null)).toEqual({});
    expect(() => savePositions({}, null)).not.toThrow();
  });

  it('prefers a manual position over the grid slot', () => {
    const laid = layoutPositions(['a', 'b'], { b: { x: 500, y: 400 } });
    expect(laid.a).toEqual(gridPosition(0, 2));
    expect(laid.b).toEqual({ x: 500, y: 400 });
  });
});
