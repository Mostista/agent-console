import { describe, expect, it } from 'vitest';
import { boardCounts, type Board } from '@console/shared';
import { boardBarItems, boardBarTitle, boardItems, boardStateLabel, closedAtFinishTitles, hasBar } from './board';

const b: Board = {
  items: [
    { id: 'b1', title: 'Plan', status: 'done' },
    { id: 'b2', title: 'Build', status: 'doing', owner: 'scout' },
    { id: 'b3', title: 'Check in a browser', status: 'done', closedAtFinish: true },
    { id: 'b4', title: 'Deploy', status: 'blocked', note: 'no credentials', owner: 'boss' },
    { id: 'b5', title: 'Old idea', status: 'dropped' },
    { id: 'b6', title: 'Docs', status: 'todo' },
  ],
  next: 7,
};

describe('board view helpers', () => {
  it('maps every item to its state, keeps owner and note, and marks only what finish closed', () => {
    expect(boardItems(b)).toEqual([
      { id: 'b1', title: 'Plan', state: 'd', closed: false, owner: null, note: null },
      { id: 'b2', title: 'Build', state: 'c', closed: false, owner: 'scout', note: null },
      { id: 'b3', title: 'Check in a browser', state: 'd', closed: true, owner: null, note: null },
      { id: 'b4', title: 'Deploy', state: 'b', closed: false, owner: 'boss', note: 'no credentials' },
      { id: 'b5', title: 'Old idea', state: 'x', closed: false, owner: null, note: null },
      { id: 'b6', title: 'Docs', state: 'e', closed: false, owner: null, note: null },
    ]);
  });

  it('the bar maths: done over the active total (dropped items take no segment), blocked counted apart, and the total grows with adds', () => {
    expect(boardBarItems(b).map((it) => it.state)).toEqual(['d', 'c', 'd', 'b', 'e']);
    expect(boardCounts(b)).toEqual({ done: 2, total: 5, blocked: 1, doing: 1, open: 3 });
    expect(boardBarTitle(b)).toBe('2 of 5 done, 1 blocked, 1 closed at delivery');
    const grown: Board = { ...b, items: [...b.items, { id: 'b7', title: 'More', status: 'todo' }], next: 8 };
    expect(boardCounts(grown)).toMatchObject({ done: 2, total: 6 });
    expect(boardBarTitle({ items: [{ id: 'b1', title: 'a', status: 'done' }], next: 2 })).toBe('1 of 1 done');
    expect(boardCounts(null)).toEqual({ done: 0, total: 0, blocked: 0, doing: 0, open: 0 });
  });

  it('a closedAtFinish flag on an item that is not done is ignored', () => {
    const odd: Board = { items: [{ id: 'b1', title: 'a', status: 'todo', closedAtFinish: true }], next: 2 };
    expect(boardItems(odd)[0]!.closed).toBe(false);
    expect(closedAtFinishTitles(odd)).toEqual([]);
  });

  it('lists the closed titles for the report, none for null or nothing closed', () => {
    expect(closedAtFinishTitles(b)).toEqual(['Check in a browser']);
    expect(closedAtFinishTitles(null)).toEqual([]);
    expect(closedAtFinishTitles({ items: [{ id: 'b1', title: 'a', status: 'done' }], next: 2 })).toEqual([]);
  });

  it('labels each state for the pane, and the bar only shows with an active item', () => {
    expect(boardItems(b).map(boardStateLabel)).toEqual(['done', 'in progress', 'closed at delivery', 'blocked', 'dropped', 'pending']);
    expect(hasBar(null)).toBe(false);
    expect(hasBar({ items: [], next: 1 })).toBe(false);
    expect(hasBar({ items: [{ id: 'b1', title: 'a', status: 'dropped' }], next: 2 })).toBe(false);
    expect(hasBar(b)).toBe(true);
  });
});
