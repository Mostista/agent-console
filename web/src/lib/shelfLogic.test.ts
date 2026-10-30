import { describe, expect, it } from 'vitest';
import type { AgentSummary, FinishedInfo } from '@console/shared';
import {
  activeAgents,
  clampLeft,
  finishClock,
  finishedAgents,
  finishNeedsConfirm,
  formatSpan,
  removeAllText,
  reportMeta,
  shelfMeta,
  shelfTitle,
} from './shelfLogic';

const info = (at: string, over: Partial<FinishedInfo> = {}): FinishedInfo => ({
  at,
  durationMs: 42 * 60_000,
  tokens: 180_000,
  report: { outcome: 'Did it', workedWith: [], decisions: [], source: 'agent' },
  ...over,
});
function agent(id: string, state = 'waiting', finished?: FinishedInfo | null): AgentSummary {
  return {
    config: { id, name: id } as AgentSummary['config'],
    status: { state } as AgentSummary['status'],
    finished,
  };
}

describe('shelf lists', () => {
  const agents = {
    a: agent('a'),
    b: agent('b', 'stopped', info('2026-10-31T10:00:00Z')),
    c: agent('c', 'stopped', info('2026-10-31T12:00:00Z')),
    d: agent('d', 'working', null),
  };
  const order = ['a', 'b', 'c', 'd', 'gone'];
  it('keeps finished agents off the graph list, in order, and skips unknown ids', () => {
    expect(activeAgents(agents, order).map((x) => x.config.id)).toEqual(['a', 'd']);
  });
  it('lists finished agents newest first', () => {
    expect(finishedAgents(agents, order).map((x) => x.config.id)).toEqual(['c', 'b']);
  });
  it('a cleared finished (null) means active again', () => {
    expect(finishedAgents({ d: agent('d', 'working', null) }, ['d'])).toEqual([]);
  });
});

describe('formatting', () => {
  it('spans', () => {
    expect(formatSpan(10_000)).toBe('<1 min');
    expect(formatSpan(42 * 60_000)).toBe('42 min');
    expect(formatSpan(60 * 60_000)).toBe('1 h');
    expect(formatSpan(65 * 60_000)).toBe('1 h 05 min');
    expect(formatSpan(-1)).toBe('');
  });
  it('shows only the time for today and the date for another day', () => {
    const iso = new Date(2026, 9, 31, 14, 32).toISOString();
    expect(finishClock(iso, new Date(2026, 9, 31, 20, 0))).toBe('14:32');
    expect(finishClock(iso, new Date(2026, 10, 2, 9, 0))).toBe('31 Oct 14:32');
    expect(finishClock('nonsense')).toBe('');
  });
  it('meta lines', () => {
    const now = new Date(2026, 9, 31, 20, 0);
    const i = info(new Date(2026, 9, 31, 14, 32).toISOString());
    expect(shelfMeta(i, now)).toBe('14:32 · 180k tok');
    expect(reportMeta(i, now)).toBe('finished 14:32 · 42 min · 180k tok');
    expect(shelfMeta(i, new Date(2026, 10, 2, 9, 0))).toBe('31 Oct · 180k tok');
    expect(reportMeta(i, new Date(2026, 10, 2, 9, 0))).toBe('finished 31 Oct 14:32 · 42 min · 180k tok');
    expect(reportMeta({ ...i, at: 'bad', tokens: 0 }, now)).toBe('finished · 42 min · 0 tok');
  });
  it('titles and confirm text', () => {
    expect(shelfTitle(3)).toBe('Completed · 3');
    expect(removeAllText(1)).toBe('Remove 1 finished agent? Their history stays saved.');
    expect(removeAllText(3)).toBe('Remove 3 finished agents? Their history stays saved.');
  });
});

describe('finishing', () => {
  it('only a working or starting agent needs the confirm', () => {
    expect(finishNeedsConfirm(agent('a', 'working'))).toBe(true);
    expect(finishNeedsConfirm(agent('a', 'starting'))).toBe(true);
    for (const s of ['waiting', 'idle', 'stopped', 'error']) expect(finishNeedsConfirm(agent('a', s))).toBe(false);
  });
  it('clampLeft keeps a popover in range', () => {
    expect(clampLeft(500, 300, 12, 700)).toBe(400);
    expect(clampLeft(-20, 300, 12, 700)).toBe(12);
    expect(clampLeft(100, 300, 12, 700)).toBe(100);
  });
});
