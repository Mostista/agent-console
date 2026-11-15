import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS,
  GRAPH_STRIP_MIN,
  INBOX_H_CAP,
  INBOX_H_DEFAULT,
  INBOX_H_MIN,
  INBOX_W_CAP,
  INBOX_W_DEFAULT,
  INBOX_W_MIN,
  PANEL_W_CAP,
  PANEL_W_DEFAULT,
  PANEL_W_MIN,
  TOP_H_DEFAULT,
  TOP_H_FULL,
  TOP_H_MIN,
  clampInboxHeight,
  clampInboxWidth,
  clampPanelWidth,
  clampTopHeight,
  dragInboxWidth,
  INBOX_EDGE_GAP,
  fitWidths,
  inboxFootprint,
  inboxResizeEdge,
  isCompactTop,
  loadActivitySeen,
  loadInboxView,
  newSinceSplit,
  saveActivitySeen,
  loadLayoutPrefs,
  loadRolePick,
  saveInboxView,
  saveRolePick,
  maxInboxHeight,
  maxInboxWidth,
  maxPanelWidth,
  nudgeInboxWidth,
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

  it('leaves the strip free beside an expanded inbox too', () => {
    expect(maxPanelWidth(1280, 340)).toBe(1280 - GRAPH_STRIP_MIN - 340);
    expect(clampPanelWidth(900, 1280, 340)).toBe(640);
    expect(clampPanelWidth(900, 1280, inboxFootprint(340, true))).toBe(628);
    expect(clampPanelWidth(900, 1280, 0)).toBe(900);
    expect(clampPanelWidth(900, 800, 340)).toBe(PANEL_W_MIN); // the minimum wins in a tiny window
    expect(maxPanelWidth(1280, Number.NaN)).toBe(980);
  });
});

describe('fitWidths: panel and inbox share the window', () => {
  // the canvas left beside the panel and the inbox (a floating inbox also keeps its gap from the edge)
  const strip = (vw: number, w: { panel: number; inbox: number }, panelOpen = true, inboxExpanded = true) => vw - (panelOpen ? w.panel : 0) - inboxFootprint(w.inbox, inboxExpanded);
  const fit = (vw: number, panelW: number, inboxW: number, panelOpen = true, inboxExpanded = true) => fitWidths({ vw, panelW, inboxW, panelOpen, inboxExpanded });

  it('shows the picked sizes when there is room', () => {
    expect(fit(1920, 900, 340)).toEqual({ panel: 900, inbox: 340 });
    expect(fit(1920, 360, 280)).toEqual({ panel: 360, inbox: 280 });
  });

  it('the panel gives way first: 900 + 340 in a 1280 window', () => {
    const w = fit(1280, 900, 340);
    expect(w).toEqual({ panel: 1280 - GRAPH_STRIP_MIN - 340 - INBOX_EDGE_GAP, inbox: 340 });
    expect(strip(1280, w)).toBe(GRAPH_STRIP_MIN);
  });

  it('keeps >= GRAPH_STRIP_MIN across window sizes, picked sizes and inbox states whenever both minimums fit', () => {
    for (const vw of [900, 1000, 1280, 1440, 1920, 2560]) {
      for (const panelW of [PANEL_W_MIN, 520, 900, PANEL_W_CAP]) {
        for (const inboxW of [INBOX_W_MIN, INBOX_W_DEFAULT, 500, INBOX_W_CAP]) {
          for (const panelOpen of [true, false]) {
            for (const inboxExpanded of [true, false]) {
              const w = fit(vw, panelW, inboxW, panelOpen, inboxExpanded);
              expect(w.panel).toBeGreaterThanOrEqual(PANEL_W_MIN);
              expect(w.inbox).toBeGreaterThanOrEqual(INBOX_W_MIN);
              expect(w.panel).toBeLessThanOrEqual(PANEL_W_CAP);
              expect(w.inbox).toBeLessThanOrEqual(INBOX_W_CAP);
              if (vw - GRAPH_STRIP_MIN >= PANEL_W_MIN + INBOX_W_MIN) expect(strip(vw, w, panelOpen, inboxExpanded)).toBeGreaterThanOrEqual(GRAPH_STRIP_MIN);
            }
          }
        }
      }
    }
  });

  it('the inbox shrinks only after the panel is at its minimum', () => {
    expect(fit(1000, 900, 500)).toEqual({ panel: PANEL_W_MIN, inbox: 1000 - GRAPH_STRIP_MIN - PANEL_W_MIN - INBOX_EDGE_GAP });
    expect(fit(1000, 400, 500)).toEqual({ panel: PANEL_W_MIN, inbox: 1000 - GRAPH_STRIP_MIN - PANEL_W_MIN - INBOX_EDGE_GAP });
  });

  it('a collapsed inbox takes no room from the panel, a closed panel none from the inbox', () => {
    expect(fit(1280, 900, 340, true, false).panel).toBe(900);
    expect(fit(1280, 900, 340, false, true).inbox).toBe(340);
    expect(fit(1280, 900, 640, false, true).inbox).toBe(640);
    expect(inboxFootprint(340, false)).toBe(0);
    expect(inboxFootprint(340, true)).toBe(340 + INBOX_EDGE_GAP);
  });

  it('the picked sizes are wishes: the same picks give the full size back in a big window', () => {
    expect(fit(1280, 900, 340).panel).toBeLessThan(900);
    expect(fit(1920, 900, 340).panel).toBe(900);
  });

  it('does not throw on odd input', () => {
    const w = fit(Number.NaN, Number.NaN, Number.NaN);
    expect(w.panel).toBeGreaterThanOrEqual(PANEL_W_MIN);
    expect(w.inbox).toBeGreaterThanOrEqual(INBOX_W_MIN);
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
    saveLayoutPrefs({ panelW: 640, topH: 100, inboxW: 420, inboxH: 500 }, s);
    expect(loadLayoutPrefs(s)).toEqual({ panelW: 640, topH: 100, inboxW: 420, inboxH: 500 });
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
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 10, topH: 5000 })))).toEqual({ ...DEFAULT_PREFS, panelW: PANEL_W_MIN, topH: TOP_H_FULL });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 'x', topH: 90 })))).toEqual({ ...DEFAULT_PREFS, panelW: PANEL_W_DEFAULT, topH: 90 });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 99999 })))).toEqual({ ...DEFAULT_PREFS, panelW: PANEL_W_CAP });
  });

  it('reads files saved before the inbox sizes existed', () => {
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ panelW: 600, topH: 90 })))).toEqual({ panelW: 600, topH: 90, inboxW: INBOX_W_DEFAULT, inboxH: null });
  });

  it('clamps the saved inbox sizes on read', () => {
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ inboxW: 10, inboxH: 5 })))).toMatchObject({ inboxW: INBOX_W_MIN, inboxH: INBOX_H_MIN });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ inboxW: 99999, inboxH: 99999 })))).toMatchObject({ inboxW: INBOX_W_CAP, inboxH: INBOX_H_CAP });
    expect(loadLayoutPrefs(fakeStorage(JSON.stringify({ inboxW: 'x', inboxH: 'y' })))).toMatchObject({ inboxW: INBOX_W_DEFAULT, inboxH: null });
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

describe('New agent dialog: last pick per role', () => {
  it('falls back to the role default model and medium when nothing is stored', () => {
    expect(loadRolePick('orchestrator', fakeStorage())).toEqual({ model: 'claude-opus-5-5', effort: 'medium' });
    expect(loadRolePick('worker', fakeStorage())).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(loadRolePick('reviewer', null)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
  });

  it('round-trips per role, and saving one role keeps the others', () => {
    const s = fakeStorage();
    saveRolePick('worker', { model: 'claude-haiku-5-5', effort: 'low' }, s);
    saveRolePick('orchestrator', { model: 'claude-sonnet-5-5', effort: 'high' }, s);
    expect(loadRolePick('worker', s)).toEqual({ model: 'claude-haiku-5-5', effort: 'low' });
    expect(loadRolePick('orchestrator', s)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' });
    expect(loadRolePick('none', s)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
  });

  it('replaces bad fields with the defaults, one by one', () => {
    const s = fakeStorage();
    s.data.set('console.layout.rolePicks', JSON.stringify({ worker: { model: '', effort: 'turbo' }, reviewer: { model: 'my-model', effort: 7 } }));
    expect(loadRolePick('worker', s)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(loadRolePick('reviewer', s)).toEqual({ model: 'my-model', effort: 'medium' });
    s.data.set('console.layout.rolePicks', '{nope');
    expect(loadRolePick('worker', s)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
  });

  it('survives storage that throws', () => {
    const boom: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('full');
      },
    };
    expect(loadRolePick('worker', boom)).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(() => saveRolePick('worker', { model: 'x', effort: 'low' }, boom)).not.toThrow();
  });
});

describe('inbox column view', () => {
  it('defaults to Inbox and remembers Activity', () => {
    const s = fakeStorage();
    expect(loadInboxView(s)).toBe('inbox');
    saveInboxView('activity', s);
    expect(loadInboxView(s)).toBe('activity');
    saveInboxView('inbox', s);
    expect(loadInboxView(s)).toBe('inbox');
    s.data.set('console.layout.inboxView', 'nonsense');
    expect(loadInboxView(s)).toBe('inbox');
    expect(loadInboxView(null)).toBe('inbox');
  });
});

describe('Activity: new since you last looked', () => {
  const T = Date.parse('2026-11-16T10:00:00.000Z');
  const ev = (id: string, offsetS: number) => ({ id, at: new Date(T + offsetS * 1000).toISOString() });
  it('remembers when the view was last visible', () => {
    const s = fakeStorage();
    expect(loadActivitySeen(s)).toBeNull();
    saveActivitySeen(T, s);
    expect(loadActivitySeen(s)).toBe(T);
    s.data.set('console.layout.activitySeen', 'nonsense');
    expect(loadActivitySeen(s)).toBeNull();
    expect(loadActivitySeen(null)).toBeNull();
  });
  it('puts the line above the first event that is not newer, only when something new sits above it', () => {
    const feed = [ev('c', 30), ev('b', 10), ev('a', -5), ev('z', -60)];
    expect(newSinceSplit(feed, T)).toBe('a');
    expect(newSinceSplit(feed, T + 20_000)).toBe('b');
    expect(newSinceSplit(feed, T + 60_000)).toBeNull(); // nothing new
    expect(newSinceSplit(feed, T - 120_000)).toBeNull(); // nothing older
    expect(newSinceSplit(feed, null)).toBeNull(); // never looked
    expect(newSinceSplit([], T)).toBeNull();
    expect(newSinceSplit([ev('b', 0)], T)).toBeNull(); // at the time counts as seen
  });
});

describe('inbox width', () => {
  it('keeps canvas free beside the inbox and the panel, within [min, cap]', () => {
    expect(maxInboxWidth(1600)).toBe(INBOX_W_CAP);
    expect(maxInboxWidth(800)).toBe(800 - GRAPH_STRIP_MIN);
    expect(maxInboxWidth(1280, 520)).toBe(1280 - 520 - GRAPH_STRIP_MIN);
    expect(maxInboxWidth(900, 900)).toBe(INBOX_W_MIN);
    expect(maxInboxWidth(1280, 640)).toBe(340); // 1280 - 640 - 300
    expect(maxInboxWidth(Number.NaN)).toBe(INBOX_W_DEFAULT);
  });

  it('clamps to [min, max for the window]', () => {
    expect(clampInboxWidth(100, 1600)).toBe(INBOX_W_MIN);
    expect(clampInboxWidth(5000, 1600)).toBe(INBOX_W_CAP);
    expect(clampInboxWidth(500, 1000)).toBe(500);
    expect(clampInboxWidth(600, 800)).toBe(800 - GRAPH_STRIP_MIN);
    expect(clampInboxWidth(400.4, 1600)).toBe(400);
    for (const bad of [undefined, null, 'wide', Number.NaN, {}]) expect(clampInboxWidth(bad, 1600)).toBe(INBOX_W_DEFAULT);
  });

  it('puts the handle on the edge facing the middle, and grows away from the side', () => {
    expect(inboxResizeEdge('left')).toBe('right');
    expect(inboxResizeEdge('right')).toBe('left');
    expect(dragInboxWidth(340, 50, 'left')).toBe(390);
    expect(dragInboxWidth(340, 50, 'right')).toBe(290);
    expect(dragInboxWidth(340, -50, 'right')).toBe(390);
  });

  it('nudges with the arrow pointing away from the inbox', () => {
    expect(nudgeInboxWidth(340, 'ArrowRight', 'left', 20)).toBe(360);
    expect(nudgeInboxWidth(340, 'ArrowLeft', 'left', 20)).toBe(320);
    expect(nudgeInboxWidth(340, 'ArrowLeft', 'right', 20)).toBe(360);
    expect(nudgeInboxWidth(340, 'ArrowRight', 'right', 20)).toBe(320);
    expect(nudgeInboxWidth(340, 'ArrowUp', 'right', 20)).toBeNull();
  });
});

describe('inbox height', () => {
  it('leaves a gap above and below, within [min, cap]', () => {
    expect(maxInboxHeight(800)).toBe(776);
    expect(maxInboxHeight(100)).toBe(INBOX_H_MIN);
    expect(maxInboxHeight(5000)).toBe(INBOX_H_CAP);
  });

  it('clamps; no preference gives the default height, limited by the area', () => {
    expect(clampInboxHeight(null, 1000)).toBe(INBOX_H_DEFAULT);
    expect(clampInboxHeight(null, 500)).toBe(476);
    expect(clampInboxHeight(50, 1000)).toBe(INBOX_H_MIN);
    expect(clampInboxHeight(900, 700)).toBe(676);
    expect(clampInboxHeight(450.6, 1000)).toBe(451);
  });
});
