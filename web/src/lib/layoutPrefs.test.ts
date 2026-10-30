import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS,
  GRAPH_STRIP_MIN,
  PANEL_W_CAP,
  PANEL_W_DEFAULT,
  PANEL_W_MIN,
  TOP_H_DEFAULT,
  TOP_H_FULL,
  TOP_H_MIN,
  clampPanelWidth,
  clampTopHeight,
  isCompactTop,
  loadLayoutPrefs,
  maxPanelWidth,
  saveLayoutPrefs,
  snapTopHeight,
  stepTopHeight,
  type StorageLike,
} from './layoutPrefs';

function fakeStorage(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set('console.layout.v1', initial);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('panel width', () => {
  it('keeps a graph strip free, never below the minimum', () => {
    expect(maxPanelWidth(1600)).toBe(1600 - GRAPH_STRIP_MIN);
    expect(maxPanelWidth(1280)).toBe(980);
    expect(maxPanelWidth(500)).toBe(PANEL_W_MIN);
    expect(maxPanelWidth(10_000)).toBe(PANEL_W_CAP);
  });

  it('clamps to [min, max for the window]', () => {
    expect(clampPanelWidth(100, 1600)).toBe(PANEL_W_MIN);
    expect(clampPanelWidth(5000, 1600)).toBe(1300);
    expect(clampPanelWidth(600.4, 1600)).toBe(600);
    expect(clampPanelWidth(700, 900)).toBe(600); // 900 - 300
  });

  it('turns non-numbers into the default', () => {
    for (const bad of [undefined, null, 'wide', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      expect(clampPanelWidth(bad, 1600)).toBe(PANEL_W_DEFAULT);
    }
  });
});

describe('top section height', () => {
  it('clamps to [min, full]', () => {
    expect(clampTopHeight(0)).toBe(TOP_H_MIN);
    expect(clampTopHeight(9999)).toBe(TOP_H_FULL);
    expect(clampTopHeight(90.6)).toBe(91);
    expect(clampTopHeight('x')).toBe(TOP_H_DEFAULT);
  });

  it('snaps to the nearest stop only when close', () => {
    expect(snapTopHeight(TOP_H_MIN + 5)).toBe(TOP_H_MIN);
    expect(snapTopHeight(TOP_H_DEFAULT - 6)).toBe(TOP_H_DEFAULT);
    expect(snapTopHeight(TOP_H_FULL - 3)).toBe(TOP_H_FULL);
    expect(snapTopHeight(TOP_H_DEFAULT + 20)).toBe(TOP_H_DEFAULT + 20);
    expect(snapTopHeight(10)).toBe(TOP_H_MIN);
  });

  it('is compact unless fully open', () => {
    expect(isCompactTop(TOP_H_MIN)).toBe(true);
    expect(isCompactTop(TOP_H_DEFAULT)).toBe(true);
    expect(isCompactTop(TOP_H_FULL)).toBe(false);
  });

  it('steps between stops for the keyboard', () => {
    expect(stepTopHeight(TOP_H_MIN, 1)).toBe(TOP_H_DEFAULT);
    expect(stepTopHeight(TOP_H_DEFAULT, 1)).toBe(TOP_H_FULL);
    expect(stepTopHeight(TOP_H_FULL, 1)).toBe(TOP_H_FULL);
    expect(stepTopHeight(TOP_H_FULL, -1)).toBe(TOP_H_DEFAULT);
    expect(stepTopHeight(TOP_H_MIN, -1)).toBe(TOP_H_MIN);
    expect(stepTopHeight(100, -1)).toBe(TOP_H_DEFAULT);
  });
});

describe('storage', () => {
  it('round-trips', () => {
    const s = fakeStorage();
    saveLayoutPrefs({ panelW: 640, topH: 100 }, s);
    expect(loadLayoutPrefs(s)).toEqual({ panelW: 640, topH: 100 });
  });

  it('falls back to defaults when nothing is stored, or storage is missing', () => {
    expect(loadLayoutPrefs(fakeStorage())).toEqual(DEFAULT_PREFS);
    expect(loadLayoutPrefs(null)).toEqual(DEFAULT_PREFS);
  });

  it('falls back on corrupt JSON and wrong shapes', () => {
    for (const raw of ['{nope', 'null', '[1,2]', '"str"', '42']) {
      expect(loadLayoutPrefs(fakeStorage(raw))).toEqual(DEFAULT_PREFS);
    }
  });

  it('clamps out-of-range and invalid fields independently', () => {
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 10, topH: 5000 })))).toEqual({ panelW: PANEL_W_MIN, topH: TOP_H_FULL });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 'x', topH: 90 })))).toEqual({ panelW: PANEL_W_DEFAULT, topH: 90 });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 99999 })))).toEqual({ panelW: PANEL_W_CAP, topH: TOP_H_DEFAULT });
  });

  it('survives storage that throws on read or write', () => {
    const boom: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('full');
      },
    };
    expect(loadLayoutPrefs(boom)).toEqual(DEFAULT_PREFS);
    expect(() => saveLayoutPrefs(DEFAULT_PREFS, boom)).not.toThrow();
  });
});
