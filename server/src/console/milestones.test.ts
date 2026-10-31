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

  it('done marks one item and moves the marker on', () => {
    const start = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    const one = ok(applyMilestones(start, { done: 0 }));
    expect(one).toMatchObject({ done: [0], current: 1 });
    const two = ok(applyMilestones(one, { done: 1 }));
    expect(two).toMatchObject({ done: [0, 1], current: 2 });
  });

  it('finishing the last open item leaves no current marker', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    for (const i of [0, 1, 2]) m = ok(applyMilestones(m, { done: i }));
    expect(m).toEqual({ items: ['a', 'b', 'c'], done: [0, 1, 2], current: null });
  });

  it('done is cumulative: done N marks 0..N, the next open item becomes current; repeating or going back changes nothing', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    m = ok(applyMilestones(m, { done: 2 }));
    expect(m).toMatchObject({ done: [0, 1, 2], current: 3 });
    expect(ok(applyMilestones(m, { done: 0 }))).toEqual(m);
    expect(ok(applyMilestones(m, { done: 2 }))).toEqual(m);
  });

  it('the progress line names the open items', () => {
    let m = ok(applyMilestones(null, { set: ['plan', 'build', 'test'] }));
    expect(milestoneProgress(m)).toBe('0/3, open: 0 plan; 1 build; 2 test');
    m = ok(applyMilestones(m, { done: 1 }));
    expect(milestoneProgress(m)).toBe('2/3, open: 2 test');
    m = ok(applyMilestones(m, { done: 2 }));
    expect(milestoneProgress(m)).toBe('3/3, all done');
  });

  it('current moves the marker; set + done + current work in one call', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'], done: 0, current: 2 }));
    expect(m).toEqual({ items: ['a', 'b', 'c'], done: [0], current: 2 });
  });

  it('rejects bad indexes and calls without a list', () => {
    const m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(applyMilestones(m, { done: 4 })).toMatchObject({ ok: false, error: expect.stringContaining('indexes start at 0') });
    expect(applyMilestones(m, { done: -1 })).toMatchObject({ ok: false });
    expect(applyMilestones(m, { current: 1.5 })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { done: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('set first') });
    expect(applyMilestones(m, {})).toMatchObject({ ok: false });
  });

  it('clamps done equal to the count (1-based by mistake) to the last index, with a warning', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    m = ok(applyMilestones(m, { done: 0 }));
    const res = applyMilestones(m, { done: 3 });
    expect(res.ok && res.milestones).toEqual({ items: ['a', 'b', 'c'], done: [0, 1, 2], current: null });
    expect(res.ok && res.warning).toMatch(/indexes start at 0.*marked 2/);
    // a normal call has no warning
    const fine = applyMilestones(m, { done: 1 });
    expect(fine.ok && fine.warning).toBeUndefined();
  });

  it('a new set clears earlier progress', () => {
    let m = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    m = ok(applyMilestones(m, { done: 0 }));
    expect(ok(applyMilestones(m, { set: ['x', 'y', 'z'] }))).toEqual({ items: ['x', 'y', 'z'], done: [], current: 0 });
  });
});
