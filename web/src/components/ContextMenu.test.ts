import { describe, expect, it } from 'vitest';
import { placePanel } from './ContextMenu';

const rect = (left: number, top: number, w = 200, h = 28) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

describe('placePanel', () => {
  it('opens at the pointer when there is room', () => {
    expect(placePanel({ kind: 'point', x: 100, y: 120 }, 200, 300, 1280, 800)).toEqual({ left: 100, top: 120 });
  });

  it('flips to the left of the pointer at the right edge and slides up at the bottom edge', () => {
    const p = placePanel({ kind: 'point', x: 1200, y: 700 }, 220, 400, 1280, 800);
    expect(p.left).toBe(980);
    expect(p.top).toBe(392); // 800 - 400 - 8
  });

  it('never leaves the viewport, even for a panel taller than it', () => {
    const p = placePanel({ kind: 'point', x: 5, y: 5 }, 300, 2000, 1280, 800);
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.top).toBe(8);
  });

  it('opens a submenu beside its item, overlapping the edge by 4px, aligned with the item', () => {
    expect(placePanel({ kind: 'item', rect: rect(300, 200) }, 220, 150, 1280, 800)).toEqual({ left: 496, top: 195 });
  });

  it('flips a submenu to the left of its item when the right side is full', () => {
    const p = placePanel({ kind: 'item', rect: rect(1000, 200) }, 340, 150, 1280, 800);
    expect(p.left).toBe(1000 - 340 + 4);
  });
});
