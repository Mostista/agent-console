import { describe, expect, it } from 'vitest';
import type { GenerationInfo } from '@console/shared';
import { genRows, withLiveCurrent } from './generations';
import { formatClock } from './format';

const t = (h: number, m: number) => new Date(2026, 10, 4, h, m).toISOString();
const g = (gen: number, extra: Partial<GenerationInfo>): GenerationInfo => ({
  gen,
  sessionId: `s${gen}`,
  startedAt: t(11, 40),
  endedAt: null,
  reason: null,
  contextTokens: 42_100,
  tokensUsed: 318_000,
  ...extra,
});

describe('genRows', () => {
  it('words a handed-off, a cleared and the current generation like the mockup', () => {
    const rows = genRows([
      g(1, { endedAt: t(12, 55), reason: 'handoff', contextTokens: 201_000 }),
      g(2, { startedAt: t(12, 55), endedAt: t(14, 2), reason: 'fresh', contextTokens: 50_000 }),
      g(3, { startedAt: t(14, 2) }),
    ]);
    expect(rows).toEqual([
      { gen: 1, main: `${formatClock(t(11, 40))} → ${formatClock(t(12, 55))}`, sub: 'handed off at 201k ctx', current: false },
      { gen: 2, main: `${formatClock(t(12, 55))} → ${formatClock(t(14, 2))}`, sub: 'memory cleared', current: false },
      { gen: 3, main: `since ${formatClock(t(14, 2))}`, sub: 'current · 42.1k ctx now', current: true },
    ]);
  });
});

describe('withLiveCurrent', () => {
  it('replaces the current generation’s numbers with the live status and leaves ended ones alone', () => {
    const list = [g(1, { endedAt: t(12, 55), reason: 'handoff', contextTokens: 201_000 }), g(2, { startedAt: t(12, 55), contextTokens: 10 })];
    const out = withLiveCurrent(list, { generation: 2, contextTokens: 77_000, tokensThisGen: 5 });
    expect(out[0]!.contextTokens).toBe(201_000);
    expect(out[1]).toMatchObject({ contextTokens: 77_000, tokensUsed: 5 });
    // a chain fetched before a handoff finished: the stale "current" row of an older gen is not touched
    expect(withLiveCurrent(list, { generation: 3, contextTokens: 1, tokensThisGen: 1 })[1]!.contextTokens).toBe(10);
  });
});
