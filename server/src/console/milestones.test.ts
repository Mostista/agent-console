import { describe, expect, it } from 'vitest';
import type { Milestones } from '@console/shared';
import { applyMilestones, milestoneProgress } from './milestones.js';

const ok = (r: ReturnType<typeof applyMilestones>): Milestones => {
  if (!r.ok) throw new Error(r.error);
  return r.milestones;
};

describe('applyMilestones', () => {
  it('set replaces the list, trims labels and makes the first item current', () => {
    const m = ok(applyMilestones(null, { set: [' plan ', 'build', 'test'] }));
    expect(m).toEqual({ items: ['plan', 'build', 'test'], done: [], current: 0 });
  });

  it('requires 3 to 7 non-empty labels', () => {
    expect(applyMilestones(null, { set: ['a', 'b'] })).toEqual({ ok: false, error: 'set needs 3-7 items (got 2)' });
    expect(applyMilestones(null, { set: Array(8).fill('x') })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { set: ['a', '', 'c'] })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { set: 'abc' })).toMatchObject({ ok: false });
  });

  it('completed is a count: the first n are done and the next open item becomes current', () => {
    const start = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    const one = ok(applyMilestones(start, { completed: 1 }));
    expect(one).toMatchObject({ done: [0], current: 1 });
    const three = ok(applyMilestones(one, { completed: 3 }));
    expect(three).toMatchObject({ done: [0, 1, 2], current: 3 });
  });

  it('completed equal to the item count means all done and no current marker', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    m = ok(applyMilestones(m, { completed: 3 }));
    expect(m).toEqual({ items: ['a', 'b', 'c'], done: [0, 1, 2], current: null });
  });

  it('completed sets the progress: repeating changes nothing, 0 clears it, a lower count goes back', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    m = ok(applyMilestones(m, { completed: 2 }));
    expect(m).toMatchObject({ done: [0, 1], current: 2 });
    expect(ok(applyMilestones(m, { completed: 2 }))).toEqual(m);
    expect(ok(applyMilestones(m, { completed: 1 }))).toMatchObject({ done: [0], current: 1 });
    expect(ok(applyMilestones(m, { completed: 0 }))).toEqual({ items: ['a', 'b', 'c', 'd'], done: [], current: 0 });
  });

  it('the progress line names the open items (labels, no indexes)', () => {
    let m = ok(applyMilestones(null, { set: ['plan', 'build', 'test'] }));
    expect(milestoneProgress(m)).toBe('0/3, open: plan; build; test');
    m = ok(applyMilestones(m, { completed: 2 }));
    expect(milestoneProgress(m)).toBe('2/3, open: test');
    m = ok(applyMilestones(m, { completed: 3 }));
    expect(milestoneProgress(m)).toBe('3/3, all done');
  });

  it('set + completed work in one call', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'], completed: 1 }));
    expect(m).toEqual({ items: ['a', 'b', 'c'], done: [0], current: 1 });
  });

  it('current (an index, not in the tool schema) still moves the marker', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'], completed: 1, current: 2 }));
    expect(m).toEqual({ items: ['a', 'b', 'c'], done: [0], current: 2 });
  });

  it('a count sent as text ("2") is accepted (live Haiku does that); other text is refused', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(ok(applyMilestones(m, { completed: '2' }))).toMatchObject({ done: [0, 1], current: 2 });
    expect(ok(applyMilestones(m, { completed: ' 1 ' }))).toMatchObject({ done: [0] });
    expect(applyMilestones(m, { completed: 'two' })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { completed: '"1"' })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { completed: '9' })).toMatchObject({ ok: false });
  });

  it('out-of-range or non-integer completed is an explicit error: nothing is clamped or applied', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(applyMilestones(m, { completed: 4 })).toEqual({
      ok: false,
      error: 'completed must be a whole number from 0 to 3 (how many of your 3 milestones are finished, counting from the first)',
    });
    expect(applyMilestones(m, { completed: -1 })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { completed: 1.5 })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { completed: true })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { current: 1.5 })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { completed: 1 })).toMatchObject({ ok: false, error: expect.stringContaining('set first') });
    expect(applyMilestones(m, {})).toMatchObject({ ok: false });
  });

  it('the old done argument is refused with a pointer to completed', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(applyMilestones(m, { done: 1 })).toEqual({ ok: false, error: 'use completed: <how many milestones are finished, counting from the first>' });
  });

  it('a new set clears earlier progress', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    m = ok(applyMilestones(m, { completed: 1 }));
    expect(ok(applyMilestones(m, { set: ['x', 'y', 'z'] }))).toEqual({ items: ['x', 'y', 'z'], done: [], current: 0 });
  });

  it('closeAtFinish records only the items it newly marks done', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    m = ok(applyMilestones(m, { completed: 1 }));
    expect(m.closedAtFinish).toBeUndefined(); // an agent's own ticks never count
    const closed = ok(applyMilestones(m, { completed: 3 }, { closeAtFinish: true }));
    expect(closed).toEqual({ items: ['a', 'b', 'c'], done: [0, 1, 2], current: null, closedAtFinish: [1, 2] });
  });

  it('closeAtFinish with nothing open adds nothing, and a later update or a new set drops the marks', () => {
    const all = ok(applyMilestones(ok(applyMilestones(null, { set: ['a', 'b', 'c'] })), { completed: 3 }));
    expect(ok(applyMilestones(all, { completed: 3 }, { closeAtFinish: true })).closedAtFinish).toBeUndefined();
    const closed = ok(applyMilestones(ok(applyMilestones(null, { set: ['a', 'b', 'c'] })), { completed: 3 }, { closeAtFinish: true }));
    expect(closed.closedAtFinish).toEqual([0, 1, 2]);
    expect(ok(applyMilestones(closed, { completed: 1 })).closedAtFinish).toEqual([0]);
    expect(ok(applyMilestones(closed, { set: ['x', 'y', 'z'] })).closedAtFinish).toBeUndefined();
  });
});
