import { describe, expect, it } from 'vitest';
import { closedAtFinishTitles, milestoneBarTitle, milestoneItems } from './milestones';

const m = { items: ['Plan', 'Build', 'Check in a browser'], done: [0, 1, 2], current: null, closedAtFinish: [2] };

describe('milestone view helpers', () => {
  it('marks only the items finish closed, as done items', () => {
    expect(milestoneItems(m)).toEqual([
      { label: 'Plan', state: 'd', closed: false },
      { label: 'Build', state: 'd', closed: false },
      { label: 'Check in a browser', state: 'd', closed: true },
    ]);
  });

  it('old data without the field shows no marks; a stray index that is not done is ignored', () => {
    expect(milestoneItems({ items: ['a', 'b', 'c'], done: [0], current: 1 }).map((i) => i.closed)).toEqual([false, false, false]);
    expect(milestoneItems({ items: ['a', 'b', 'c'], done: [0], current: 1, closedAtFinish: [2] }).map((i) => i.closed)).toEqual([false, false, false]);
  });

  it('lists the closed titles for the report, none for null or nothing closed', () => {
    expect(closedAtFinishTitles(m)).toEqual(['Check in a browser']);
    expect(closedAtFinishTitles(null)).toEqual([]);
    expect(closedAtFinishTitles({ ...m, closedAtFinish: [] })).toEqual([]);
  });

  it('the bar title keeps n of n and adds the closed count', () => {
    expect(milestoneBarTitle(m)).toBe('3 of 3 milestones, 1 closed at finish');
    expect(milestoneBarTitle({ ...m, closedAtFinish: undefined })).toBe('3 of 3 milestones');
  });
});
