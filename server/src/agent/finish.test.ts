import { describe, expect, it } from 'vitest';
import type { Board } from '@console/shared';
import { SUMMARY_LAST_TEXT, buildSummaryReport, workedWith } from './finish.js';

/** A board from titles: `done` indexes are done, `doing` is the one in progress, the rest todo. */
function board(titles: string[], o: { done?: number[]; doing?: number } = {}): Board {
  return { items: titles.map((title, i) => ({ id: `b${i + 1}`, title, status: o.done?.includes(i) ? 'done' : o.doing === i ? 'doing' : 'todo' })), next: titles.length + 1 };
}

describe('workedWith', () => {
  it('keeps the first-seen order, drops duplicates and agents that no longer exist', () => {
    const names: Record<string, string> = { a: 'alpha', b: 'beta' };
    expect(workedWith(['b', 'a', 'b', 'gone', 'a'], (id) => names[id] ?? null)).toEqual([
      { agentId: 'b', name: 'beta' },
      { agentId: 'a', name: 'alpha' },
    ]);
    expect(workedWith([], () => null)).toEqual([]);
  });
});

describe('buildSummaryReport', () => {
  const partners = [
    { agentId: 'a', name: 'alpha' },
    { agentId: 'b', name: 'beta' },
  ];

  it('lists milestones (done of total with names), who it messaged and its last message', () => {
    const r = buildSummaryReport({
      board: board(['Plan', 'Build', 'Test', 'Ship'], { done: [1, 0], doing: 2 }),
      workedWith: partners,
      lastText: 'All set,\n  the parser works.',
    });
    expect(r.source).toBe('summary');
    expect(r.decisions).toEqual([]);
    expect(r.workedWith).toEqual(partners);
    expect(r.outcome).toBe('Milestones: 2 of 4 done (Plan, Build); not done: Test, Ship. Messaged: alpha, beta. Last message: All set, the parser works.');
  });

  it('trims the last message to about 400 characters', () => {
    const r = buildSummaryReport({ board: null, workedWith: [], lastText: 'x'.repeat(1000) });
    const last = r.outcome.replace('Last message: ', '');
    expect(last.length).toBeLessThanOrEqual(SUMMARY_LAST_TEXT);
    expect(last.endsWith('…')).toBe(true);
  });

  it('says so when there is nothing to report, and omits sections that are empty', () => {
    expect(buildSummaryReport({ board: null, workedWith: [], lastText: null }).outcome).toMatch(/^Marked as finished\. No milestones/);
    expect(buildSummaryReport({ board: null, workedWith: partners, lastText: '  ' }).outcome).toBe('Messaged: alpha, beta.');
    expect(buildSummaryReport({ board: board(['a', 'b', 'c'], { doing: 0 }), workedWith: [], lastText: null }).outcome).toBe('Milestones: 0 of 3 done; not done: a, b, c.');
    expect(buildSummaryReport({ board: board(['a', 'b', 'c'], { done: [0, 1, 2] }), workedWith: [], lastText: null }).outcome).toBe('Milestones: 3 of 3 done (a, b, c).');
  });

  it('names blocked items with their note and leaves dropped items out', () => {
    const b = board(['a', 'b', 'c', 'd'], { done: [0] });
    b.items[1]!.status = 'blocked';
    b.items[1]!.note = 'no fixture';
    b.items[3]!.status = 'dropped';
    expect(buildSummaryReport({ board: b, workedWith: [], lastText: null }).outcome).toBe('Milestones: 1 of 3 done (a); not done: b (blocked: no fixture), c.');
  });
});
