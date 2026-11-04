import { describe, expect, it } from 'vitest';
import { boardCounts, type Board } from '@console/shared';
import { applyBoard, applyMilestones, boardFromMilestones, boardProgress, closeOpenItems, openItems, positionOf, type BoardResult } from './board.js';

const ok = (r: BoardResult): Board => {
  if (!r.ok) throw new Error(r.error);
  return r.board;
};
const statuses = (b: Board) => b.items.map((i) => `${i.id}:${i.status}`);

describe('board: add', () => {
  it('adds titles at the end with fresh ids, trimmed to one line, status todo', () => {
    const b = ok(applyBoard(null, { add: ['  Plan ', 'Build\nit'] }));
    expect(b).toEqual({ items: [{ id: 'b1', title: 'Plan', status: 'todo' }, { id: 'b2', title: 'Build it', status: 'todo' }], next: 3 });
    const more = ok(applyBoard(b, { add: 'Test' }));
    expect(more.items.map((i) => i.id)).toEqual(['b1', 'b2', 'b3']);
    expect(more.next).toBe(4);
  });

  it('takes {title, owner, note, status} objects, and refuses empty titles, unknown owners and a dropped status', () => {
    const b = ok(applyBoard(null, { add: [{ title: 'Write tests', owner: 'scout', note: 'fixtures only', status: 'doing' }] }, { agents: ['boss', 'scout'] }));
    expect(b.items[0]).toEqual({ id: 'b1', title: 'Write tests', status: 'doing', owner: 'scout', note: 'fixtures only' });
    expect(applyBoard(null, { add: [''] })).toMatchObject({ ok: false, error: expect.stringContaining('non-empty titles') });
    expect(applyBoard(null, { add: [{ title: 'x', owner: 'ghost' }] }, { agents: ['boss'] })).toEqual({ ok: false, error: 'owner: no agent named ghost' });
    expect(applyBoard(null, { add: [{ title: 'x', status: 'dropped' }] })).toMatchObject({ ok: false, error: expect.stringContaining('status must be one of') });
    expect(applyBoard(null, { add: [{ title: 'x', status: 'nope' }] })).toMatchObject({ ok: false });
  });

  it('ids are never reused: after a drop the next add continues counting', () => {
    let b = ok(applyBoard(null, { add: ['a', 'b'] }));
    b = ok(applyBoard(b, { drop: 'b2' }));
    b = ok(applyBoard(b, { add: ['c'] }));
    expect(b.items.map((i) => i.id)).toEqual(['b1', 'b2', 'b3']);
  });

  it('refuses an empty call and a board over the item limit', () => {
    expect(applyBoard(null, {})).toEqual({ ok: false, error: 'give add, update, drop or order' });
    const full = ok(applyBoard(null, { add: Array.from({ length: 100 }, (_, i) => `t${i}`) }));
    expect(applyBoard(full, { add: ['one more'] })).toMatchObject({ ok: false, error: expect.stringContaining('at most 100 items') });
  });
});

describe('board: update', () => {
  const start = () => ok(applyBoard(null, { add: ['a', 'b', 'c'] }));

  it('changes status, owner and note by id; an empty owner or note clears it; a single object works like a list', () => {
    let b = ok(applyBoard(start(), { update: [{ id: 'b2', status: 'blocked', note: 'no credentials', owner: 'scout' }] }, { agents: ['scout'] }));
    expect(b.items[1]).toEqual({ id: 'b2', title: 'b', status: 'blocked', note: 'no credentials', owner: 'scout' });
    b = ok(applyBoard(b, { update: { id: 'b2', status: 'doing', note: '', owner: null } }));
    expect(b.items[1]).toEqual({ id: 'b2', title: 'b', status: 'doing' });
    b = ok(applyBoard(b, { update: { id: ' b3 ', title: 'c renamed' } }));
    expect(b.items[2]!.title).toBe('c renamed');
  });

  it('refuses an unknown id, a bad status, a non-object entry and an unknown owner, changing nothing', () => {
    const b = start();
    expect(applyBoard(b, { update: { id: 'b9', status: 'done' } })).toEqual({ ok: false, error: 'update: no item b9 (ids are b1, b2, ...)' });
    expect(applyBoard(b, { update: { id: 3, status: 'done' } })).toEqual({ ok: false, error: 'update: no item 3 (ids are b1, b2, ...)' });
    expect(applyBoard(b, { update: { id: 'b1', status: 'finished' } })).toEqual({ ok: false, error: 'status must be one of: todo, doing, done, blocked, dropped' });
    expect(applyBoard(b, { update: ['b1'] })).toMatchObject({ ok: false, error: expect.stringContaining('update must be') });
    expect(applyBoard(b, { update: { id: 'b1', owner: 'nobody' } }, { agents: ['boss'] })).toEqual({ ok: false, error: 'owner: no agent named nobody' });
    expect(applyBoard(b, { update: { id: 'b1', note: 5 } })).toMatchObject({ ok: false });
    expect(statuses(b)).toEqual(['b1:todo', 'b2:todo', 'b3:todo']); // the input board is never mutated
  });

  it('all or nothing: a bad entry after a good one applies neither', () => {
    const b = start();
    const res = applyBoard(b, { update: [{ id: 'b1', status: 'done' }, { id: 'b9' }] });
    expect(res.ok).toBe(false);
    expect(statuses(b)).toEqual(['b1:todo', 'b2:todo', 'b3:todo']);
  });

  it('reports the items newly done, newly blocked and added, for the journal', () => {
    const b = ok(applyBoard(start(), { update: { id: 'b1', status: 'done' } }));
    const res = applyBoard(b, { add: ['d'], update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'done' }, { id: 'b3', status: 'blocked', note: 'why' }] });
    expect(res.ok && res.changed.done.map((i) => i.id)).toEqual(['b2']); // b1 was done already
    expect(res.ok && res.changed.blocked.map((i) => i.id)).toEqual(['b3']);
    expect(res.ok && res.changed.added.map((i) => i.id)).toEqual(['b4']);
  });

  it('a status change away from done clears the closed-at-finish mark', () => {
    const { board } = closeOpenItems(start());
    expect(board.items.every((i) => i.closedAtFinish)).toBe(true);
    const b = ok(applyBoard(board, { update: { id: 'b1', status: 'todo' } }));
    expect(b.items[0]).toEqual({ id: 'b1', title: 'a', status: 'todo' });
    expect(b.items[1]!.closedAtFinish).toBe(true);
  });
});

describe('board: drop and order', () => {
  const start = () => ok(applyBoard(null, { add: ['a', 'b', 'c', 'd'] }));

  it('drop keeps the item in the list as history but out of every count', () => {
    const b = ok(applyBoard(start(), { drop: ['b2', 'b4'] }));
    expect(statuses(b)).toEqual(['b1:todo', 'b2:dropped', 'b3:todo', 'b4:dropped']);
    expect(boardCounts(b)).toEqual({ done: 0, total: 2, blocked: 0, doing: 0, open: 2 });
    expect(applyBoard(b, { drop: 'b7' })).toEqual({ ok: false, error: 'drop: no item b7' });
  });

  it('order puts the named items first in that order and keeps the rest after them', () => {
    const b = ok(applyBoard(start(), { order: ['b3', 'b1'] }));
    expect(b.items.map((i) => i.id)).toEqual(['b3', 'b1', 'b2', 'b4']);
    expect(ok(applyBoard(b, { order: ['b4', 'b4'] })).items.map((i) => i.id)).toEqual(['b4', 'b3', 'b1', 'b2']);
    expect(applyBoard(b, { order: 'b1' })).toEqual({ ok: false, error: 'order must be a list of ids' });
    expect(applyBoard(b, { order: ['b1', 'zz'] })).toEqual({ ok: false, error: 'order: no item zz' });
  });

  it('applies add, update, drop and order in that order within one call', () => {
    const b = ok(applyBoard(start(), { add: ['e'], update: { id: 'b5', status: 'doing' }, drop: 'b1', order: ['b5'] }));
    expect(statuses(b)).toEqual(['b5:doing', 'b1:dropped', 'b2:todo', 'b3:todo', 'b4:todo']);
  });
});

describe('board: the owner rule (a worker may only update what it owns)', () => {
  const start = () => ok(applyBoard(null, { add: [{ title: 'a', owner: 'scout' }, { title: 'b', owner: 'boss' }, 'c'] }, { agents: ['boss', 'scout'] }));
  const scout = { actor: { name: 'scout', ownerOnly: true } };

  it('lets a worker change the status and note of its own items', () => {
    const b = ok(applyBoard(start(), { update: { id: 'b1', status: 'blocked', note: 'needs the API key' } }, scout));
    expect(b.items[0]).toEqual({ id: 'b1', title: 'a', status: 'blocked', owner: 'scout', note: 'needs the API key' });
    expect(ok(applyBoard(b, { update: [{ id: 'b1', status: 'done' }] }, scout)).items[0]!.status).toBe('done');
  });

  it('refuses items owned by someone else or by nobody, reassigning, and every other operation', () => {
    const b = start();
    expect(applyBoard(b, { update: { id: 'b2', status: 'done' } }, scout)).toEqual({ ok: false, error: 'update: b2 is not yours (owner: boss)' });
    expect(applyBoard(b, { update: { id: 'b3', status: 'done' } }, scout)).toEqual({ ok: false, error: 'update: b3 is not yours (owner: none)' });
    expect(applyBoard(b, { update: { id: 'b1', owner: 'boss' } }, scout)).toEqual({ ok: false, error: 'workers cannot reassign items: ask your parent' });
    for (const input of [{ add: ['x'] }, { drop: 'b1' }, { order: ['b1'] }, { update: { id: 'b1', status: 'done' }, add: ['x'] }]) {
      expect(applyBoard(b, input, scout)).toMatchObject({ ok: false, error: expect.stringContaining('workers may only update the items they own') });
    }
    expect(applyMilestones(b, { set: ['a', 'b', 'c'] }, scout)).toMatchObject({ ok: false, error: expect.stringContaining('workers may only update') });
  });

  it('the owner of the board itself is never limited', () => {
    const boss = { actor: { name: 'boss', ownerOnly: false } };
    expect(ok(applyBoard(start(), { update: { id: 'b1', status: 'done', owner: 'boss' }, add: ['d'] }, { ...boss, agents: ['boss', 'scout'] })).items[0]!.owner).toBe('boss');
  });
});

describe('board: progress line and finish', () => {
  it('names open items with ids for the board tool, blocked ones first with their note, and caps the open list', () => {
    let b = ok(applyBoard(null, { add: ['Plan', 'Build', 'Test', 'Ship'] }));
    expect(boardProgress(b, { ids: true })).toBe('0/4, open: b1 Plan; b2 Build; b3 Test; b4 Ship');
    b = ok(applyBoard(b, { update: [{ id: 'b1', status: 'done' }, { id: 'b3', status: 'blocked', note: 'no fixture' }, { id: 'b4', status: 'dropped' }] }));
    expect(boardProgress(b, { ids: true })).toBe('1/3, 1 blocked: b3 Test (no fixture), open: b2 Build');
    expect(boardProgress(b)).toBe('1/3, 1 blocked: Test (no fixture), open: Build');
    b = ok(applyBoard(b, { update: [{ id: 'b2', status: 'done' }, { id: 'b3', status: 'done' }] }));
    expect(boardProgress(b, { ids: true })).toBe('3/3, all done');
    expect(boardProgress(null)).toBe('0/0, empty');
    const many = ok(applyBoard(null, { add: Array.from({ length: 12 }, (_, i) => `t${i + 1}`) }));
    expect(boardProgress(many)).toBe('0/12, open: t1; t2; t3; t4; t5; t6; t7; t8; t9; t10; +2 more');
  });

  it('closeOpenItems marks todo, doing and blocked items done with the closed-at-finish mark; dropped and done ones are untouched', () => {
    let b = ok(applyBoard(null, { add: ['a', 'b', 'c', 'd', 'e'] }));
    b = ok(applyBoard(b, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'doing' }, { id: 'b3', status: 'blocked', note: 'x' }], drop: 'b5' }));
    expect(openItems(b).map((i) => i.id)).toEqual(['b2', 'b3', 'b4']);
    const { board, closed } = closeOpenItems(b);
    expect(closed.map((i) => i.id)).toEqual(['b2', 'b3', 'b4']);
    expect(board.items.map((i) => [i.status, i.closedAtFinish ?? false])).toEqual([['done', false], ['done', true], ['done', true], ['done', true], ['dropped', false]]);
    expect(openItems(board)).toEqual([]);
    expect(positionOf(board, board.items[3]!)).toBe(4);
    expect(positionOf(board, board.items[4]!)).toBe(0);
    expect(closeOpenItems(null)).toEqual({ board: { items: [], next: 1 }, closed: [] });
  });
});

describe('the milestones alias on the board', () => {
  it('set replaces the board with 3-7 todo items, trims labels and makes the first one doing', () => {
    const b = ok(applyMilestones(null, { set: [' plan ', 'build', 'test'] }));
    expect(b).toEqual({ items: [{ id: 'b1', title: 'plan', status: 'doing' }, { id: 'b2', title: 'build', status: 'todo' }, { id: 'b3', title: 'test', status: 'todo' }], next: 4 });
    const again = ok(applyMilestones(ok(applyMilestones(b, { completed: 2 })), { set: ['x', 'y', 'z'] }));
    expect(statuses(again)).toEqual(['b1:doing', 'b2:todo', 'b3:todo']);
    expect(again.items.map((i) => i.title)).toEqual(['x', 'y', 'z']);
  });

  it('requires 3 to 7 non-empty labels', () => {
    expect(applyMilestones(null, { set: ['a', 'b'] })).toEqual({ ok: false, error: 'set needs 3-7 items (got 2)' });
    expect(applyMilestones(null, { set: Array(8).fill('x') })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { set: ['a', '', 'c'] })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { set: 'abc' })).toMatchObject({ ok: false });
  });

  it('completed is a count: the first n are done and the next open item is doing; repeating changes nothing, a lower count goes back', () => {
    let b = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    b = ok(applyMilestones(b, { completed: 1 }));
    expect(statuses(b)).toEqual(['b1:done', 'b2:doing', 'b3:todo', 'b4:todo']);
    expect(ok(applyMilestones(b, { completed: 1 }))).toEqual(b);
    b = ok(applyMilestones(b, { completed: 3 }));
    expect(statuses(b)).toEqual(['b1:done', 'b2:done', 'b3:done', 'b4:doing']);
    expect(statuses(ok(applyMilestones(b, { completed: 4 })))).toEqual(['b1:done', 'b2:done', 'b3:done', 'b4:done']);
    expect(statuses(ok(applyMilestones(b, { completed: 0 })))).toEqual(['b1:doing', 'b2:todo', 'b3:todo', 'b4:todo']);
  });

  it('completed counts only active items and leaves a later blocked item blocked', () => {
    let b = ok(applyBoard(null, { add: ['a', 'b', 'c', 'd'] }));
    b = ok(applyBoard(b, { drop: 'b2', update: { id: 'b4', status: 'blocked', note: 'n' } }));
    b = ok(applyMilestones(b, { completed: 1 }));
    expect(statuses(b)).toEqual(['b1:done', 'b2:dropped', 'b3:doing', 'b4:blocked']);
    expect(applyMilestones(b, { completed: 4 })).toEqual({
      ok: false,
      error: 'completed must be a whole number from 0 to 3 (how many of your 3 milestones are finished, counting from the first)',
    });
  });

  it('a count sent as digits in text is accepted; other text, fractions, negatives and out of range are errors that change nothing', () => {
    const b = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(statuses(ok(applyMilestones(b, { completed: '2' })))).toEqual(['b1:done', 'b2:done', 'b3:doing']);
    expect(statuses(ok(applyMilestones(b, { completed: ' 1 ' })))).toEqual(['b1:done', 'b2:doing', 'b3:todo']);
    for (const completed of ['two', '"1"', '9', 4, -1, 1.5, true]) expect(applyMilestones(b, { completed })).toMatchObject({ ok: false });
    expect(applyMilestones(b, { current: 1.5 })).toMatchObject({ ok: false });
    expect(applyMilestones(null, { completed: 1 })).toMatchObject({ ok: false, error: expect.stringContaining('set first') });
    expect(applyMilestones({ items: [], next: 1 }, { completed: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('set first') });
    expect(applyMilestones(b, {})).toEqual({ ok: false, error: 'give set, completed or done' });
  });

  it('done: [i, ...] marks those items in any order, additively, and keeps the first open item doing', () => {
    let b = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    b = ok(applyMilestones(b, { done: [2] }));
    expect(statuses(b)).toEqual(['b1:doing', 'b2:todo', 'b3:done', 'b4:todo']);
    expect(boardProgress(b)).toBe('1/4, open: a; b; d');
    b = ok(applyMilestones(b, { done: [0, 3, 3] }));
    expect(statuses(b)).toEqual(['b1:done', 'b2:doing', 'b3:done', 'b4:done']);
    expect(ok(applyMilestones(b, { done: [] }))).toEqual(b);
    b = ok(applyMilestones(b, { done: [1] }));
    expect(statuses(b)).toEqual(['b1:done', 'b2:done', 'b3:done', 'b4:done']);
    expect(boardProgress(b)).toBe('4/4, all done');
  });

  it('done moves the marker past a doing item it finishes, and combines with completed (completed first)', () => {
    const b = ok(applyMilestones(null, { set: ['a', 'b', 'c', 'd'] }));
    expect(statuses(ok(applyMilestones(b, { done: [0] })))).toEqual(['b1:done', 'b2:doing', 'b3:todo', 'b4:todo']);
    expect(statuses(ok(applyMilestones(b, { completed: 1, done: [3] })))).toEqual(['b1:done', 'b2:doing', 'b3:todo', 'b4:done']);
  });

  it('done is validated: a bare number, a non-index and an out-of-range index are errors', () => {
    const b = ok(applyMilestones(null, { set: ['a', 'b', 'c'] }));
    expect(applyMilestones(b, { done: 1 })).toMatchObject({ ok: false, error: expect.stringContaining('done must be a list of 0-based indexes') });
    expect(applyMilestones(b, { done: [3] })).toEqual({ ok: false, error: 'done must be indexes from 0 to 2 (indexes start at 0; got 3)' });
    expect(applyMilestones(b, { done: [-1] })).toMatchObject({ ok: false });
    expect(applyMilestones(b, { done: [0.5] })).toMatchObject({ ok: false });
    expect(applyMilestones(b, { done: ['1'] })).toMatchObject({ ok: false, error: expect.stringContaining('got "1"') });
    expect(applyMilestones(null, { done: [0] })).toMatchObject({ ok: false, error: expect.stringContaining('set first') });
  });

  it('current (not in the tool schema) still moves the marker; set + completed work in one call', () => {
    expect(statuses(ok(applyMilestones(null, { set: ['a', 'b', 'c'], completed: 1 })))).toEqual(['b1:done', 'b2:doing', 'b3:todo']);
    expect(statuses(ok(applyMilestones(null, { set: ['a', 'b', 'c'], completed: 1, current: 2 })))).toEqual(['b1:done', 'b2:todo', 'b3:doing']);
  });

  it('keeps owners and notes that the board tool set, and reports what it newly finished', () => {
    let b = ok(applyBoard(null, { add: [{ title: 'a', owner: 'scout', note: 'n' }, 'b', 'c'] }, { agents: ['scout'] }));
    const res = applyMilestones(b, { completed: 2 });
    b = ok(res);
    expect(b.items[0]).toEqual({ id: 'b1', title: 'a', status: 'done', owner: 'scout', note: 'n' });
    expect(res.ok && res.changed.done.map((i) => i.id)).toEqual(['b1', 'b2']);
    const fresh = applyMilestones(b, { set: ['x', 'y', 'z'] });
    expect(fresh.ok && fresh.changed.added.map((i) => i.id)).toEqual(['b1', 'b2', 'b3']);
    expect(fresh.ok && fresh.changed.done).toEqual([]);
  });
});

describe('boardFromMilestones (the store migration)', () => {
  it('converts items, done, current and closedAtFinish; ignores junk', () => {
    expect(boardFromMilestones({ items: ['a', 'b', 'c'], done: [0, 2], current: 1, closedAtFinish: [2] })).toEqual({
      items: [
        { id: 'b1', title: 'a', status: 'done' },
        { id: 'b2', title: 'b', status: 'doing' },
        { id: 'b3', title: 'c', status: 'done', closedAtFinish: true },
      ],
      next: 4,
    });
    expect(boardFromMilestones({ items: ['a'], done: 'x', current: null })).toEqual({ items: [{ id: 'b1', title: 'a', status: 'todo' }], next: 2 });
    expect(boardFromMilestones({ done: [0] })).toBeNull();
    expect(boardFromMilestones(null)).toBeNull();
    expect(boardFromMilestones('[]')).toBeNull();
  });
});
