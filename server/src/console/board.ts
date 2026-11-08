import { activeItems, boardCounts, BOARD_STATUSES, isOpenItem, MAX_BOARD_ITEMS, MAX_MILESTONES, MIN_MILESTONES, type Board, type BoardItem, type BoardStatus } from '@console/shared';

/**
 * The `board` tool as pure functions (docs/looping-plan.md 3.1): the server owns the board, agents change it only through
 * these operations, and every function returns an error text instead of throwing because the text goes back to the agent.
 */

/** The `board` tool's input: any of the four operations, applied in this order. */
export interface BoardInput {
  /** Titles (or `{title, owner?, note?, status?}`) to add at the end. */
  add?: unknown;
  /** `{id, status?, owner?, note?}` (one or a list): change those fields of an existing item. An empty note or owner clears it. */
  update?: unknown;
  /** Ids (one or a list) to drop: the item stays in the list as history but counts for nothing. */
  drop?: unknown;
  /** Ids in the wanted order; items not named keep their order after them. */
  order?: unknown;
}

/** The `milestones` alias: `set` (3-7 labels), `completed: n` (a count), `done: [i]` (0-based indexes), `current: i`. */
export interface MilestoneInput {
  set?: unknown;
  completed?: unknown;
  current?: unknown;
  done?: unknown;
}

/** Who is calling. A worker (`ownerOnly`) may only update items whose owner is its own name. */
export interface BoardActor {
  name: string;
  ownerOnly: boolean;
}

export interface BoardOptions {
  actor?: BoardActor;
  /** Names of the agents that exist: an owner must be one of them. Not checked when absent. */
  agents?: readonly string[];
}

/** `changed`: the items this call set to done (newly), blocked (newly) or added, for the journal. */
export type BoardResult = { ok: true; board: Board; changed: { done: BoardItem[]; blocked: BoardItem[]; added: BoardItem[] } } | { ok: false; error: string };

export const MAX_TITLE = 80;
export const MAX_NOTE = 160;
/** Open items named in a reply before "+N more". */
const REPLY_OPEN_LIMIT = 10;

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
const isStatus = (v: unknown): v is BoardStatus => typeof v === 'string' && (BOARD_STATUSES as readonly string[]).includes(v);

const emptyBoard = (): Board => ({ items: [], next: 1 });
const clone = (b: Board | null): Board => (b ? { items: b.items.map((i) => ({ ...i })), next: b.next } : emptyBoard());

/** Makes the next item: a trimmed title (or an error), optional owner/note/status. */
function makeItem(board: Board, raw: unknown, agents?: readonly string[]): { ok: true; item: BoardItem } | { ok: false; error: string } {
  const src = typeof raw === 'string' ? { title: raw } : isRecord(raw) ? raw : null;
  if (!src || typeof src.title !== 'string' || src.title.trim() === '') return { ok: false, error: 'add must be a list of non-empty titles (or {title, owner, note})' };
  const item: BoardItem = { id: `b${board.next}`, title: oneLine(src.title, MAX_TITLE), status: 'todo' };
  if (src.status !== undefined) {
    if (!isStatus(src.status) || src.status === 'dropped') return { ok: false, error: `status must be one of: ${BOARD_STATUSES.filter((s) => s !== 'dropped').join(', ')}` };
    item.status = src.status;
  }
  const owner = ownerOf(src.owner, agents);
  if (!owner.ok) return owner;
  if (owner.value) item.owner = owner.value;
  const note = noteOf(src.note);
  if (!note.ok) return note;
  if (note.value) item.note = note.value;
  board.next += 1;
  return { ok: true, item };
}

function ownerOf(v: unknown, agents?: readonly string[]): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false, error: 'owner must be an agent name' };
  const name = v.trim();
  if (name === '') return { ok: true, value: null };
  if (agents && !agents.includes(name)) return { ok: false, error: `owner: no agent named ${name}` };
  return { ok: true, value: name };
}

function noteOf(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false, error: 'note must be one line of text' };
  const note = oneLine(v, MAX_NOTE);
  return { ok: true, value: note === '' ? null : note };
}

/** A worker's own items are the ones whose owner is its name. */
const owns = (item: BoardItem, actor: BoardActor | undefined): boolean => !actor?.ownerOnly || item.owner === actor.name;

/**
 * Applies `add`, `update`, `drop`, `order` in that order. All or nothing: an error leaves the board as it was.
 * A worker (`actor.ownerOnly`) may only `update` the status and note of items it owns.
 */
export function applyBoard(prev: Board | null, input: BoardInput, options: BoardOptions = {}): BoardResult {
  if (input.add === undefined && input.update === undefined && input.drop === undefined && input.order === undefined) {
    return { ok: false, error: 'give add, update, drop or order' };
  }
  const { actor, agents } = options;
  if (actor?.ownerOnly && (input.add !== undefined || input.drop !== undefined || input.order !== undefined)) {
    return { ok: false, error: 'workers may only update the items they own (update: {id, status, note})' };
  }
  const board = clone(prev);
  const before = new Map(board.items.map((i) => [i.id, i.status]));
  const added: BoardItem[] = [];
  const byId = (id: unknown): BoardItem | undefined => (typeof id === 'string' ? board.items.find((i) => i.id === id.trim()) : undefined);

  if (input.add !== undefined) {
    const list = listOf(input.add);
    if (board.items.length + list.length > MAX_BOARD_ITEMS) return { ok: false, error: `the board holds at most ${MAX_BOARD_ITEMS} items: drop some first` };
    for (const raw of list) {
      const made = makeItem(board, raw, agents);
      if (!made.ok) return made;
      board.items.push(made.item);
      added.push(made.item);
    }
  }

  if (input.update !== undefined) {
    for (const raw of listOf(input.update)) {
      if (!isRecord(raw)) return { ok: false, error: 'update must be {id, status, owner, note} (one or a list)' };
      const item = byId(raw.id);
      if (!item) return { ok: false, error: `update: no item ${typeof raw.id === 'string' ? raw.id : JSON.stringify(raw.id ?? null)} (ids are b1, b2, ...)` };
      if (!owns(item, actor)) return { ok: false, error: `update: ${item.id} is not yours (owner: ${item.owner ?? 'none'})` };
      if (raw.status !== undefined) {
        if (!isStatus(raw.status)) return { ok: false, error: `status must be one of: ${BOARD_STATUSES.join(', ')}` };
        item.status = raw.status;
        if (raw.status !== 'done') delete item.closedAtFinish;
      }
      if (raw.owner !== undefined) {
        if (actor?.ownerOnly) return { ok: false, error: 'workers cannot reassign items: ask your parent' };
        const owner = ownerOf(raw.owner, agents);
        if (!owner.ok) return owner;
        if (owner.value) item.owner = owner.value;
        else delete item.owner;
      }
      if (raw.note !== undefined) {
        const note = noteOf(raw.note);
        if (!note.ok) return note;
        if (note.value) item.note = note.value;
        else delete item.note;
      }
      if (raw.title !== undefined) {
        if (typeof raw.title !== 'string' || raw.title.trim() === '') return { ok: false, error: 'title must be a non-empty line' };
        item.title = oneLine(raw.title, MAX_TITLE);
      }
    }
  }

  if (input.drop !== undefined) {
    for (const id of listOf(input.drop)) {
      const item = byId(id);
      if (!item) return { ok: false, error: `drop: no item ${typeof id === 'string' ? id : JSON.stringify(id ?? null)}` };
      item.status = 'dropped';
      delete item.closedAtFinish;
    }
  }

  if (input.order !== undefined) {
    if (!Array.isArray(input.order)) return { ok: false, error: 'order must be a list of ids' };
    const first: BoardItem[] = [];
    for (const id of input.order) {
      const item = byId(id);
      if (!item) return { ok: false, error: `order: no item ${typeof id === 'string' ? id : JSON.stringify(id ?? null)}` };
      if (!first.includes(item)) first.push(item);
    }
    board.items = [...first, ...board.items.filter((i) => !first.includes(i))];
  }

  const newly = (status: BoardStatus) => board.items.filter((i) => i.status === status && before.get(i.id) !== status);
  return { ok: true, board, changed: { done: newly('done'), blocked: newly('blocked'), added } };
}

/**
 * The `milestones` alias mapped onto the board, keeping the old meaning of every argument:
 * - `set` replaces the whole board with 3 to 7 todo items (the first one doing).
 * - `completed: n` is a COUNT: the first n active items are done, the rest are open again (a blocked item stays blocked), the
 *   first open one is doing. Out of range is an error, never clamped. A count sent as digits in a string is accepted.
 * - `done: [i, ...]` (0-based indexes among the active items, any order) marks those done, additively; a bare number is refused.
 * - `current: i` makes that item the one being worked on.
 * Several fields in one call apply in that order.
 */
export function applyMilestones(prev: Board | null, input: MilestoneInput, options: BoardOptions = {}): BoardResult {
  if (input.done !== undefined && !Array.isArray(input.done)) {
    return { ok: false, error: 'done must be a list of 0-based indexes, e.g. done: [1]; or use completed: <how many are finished, counting from the first>' };
  }
  if (input.set === undefined && input.completed === undefined && input.done === undefined && input.current === undefined) {
    return { ok: false, error: 'give set, completed or done' };
  }
  if (options.actor?.ownerOnly) return { ok: false, error: 'workers may only update the items they own (board update: {id, status, note})' };
  let board: Board;
  if (input.set !== undefined) {
    if (!Array.isArray(input.set) || input.set.some((s) => typeof s !== 'string' || s.trim() === '')) {
      return { ok: false, error: 'set must be a list of non-empty strings' };
    }
    if (input.set.length < MIN_MILESTONES || input.set.length > MAX_MILESTONES) {
      return { ok: false, error: `set needs ${MIN_MILESTONES}-${MAX_MILESTONES} items (got ${input.set.length})` };
    }
    const fresh = applyBoard(null, { add: input.set }, options);
    if (!fresh.ok) return fresh;
    board = fresh.board;
    board.items[0]!.status = 'doing';
  } else {
    if (!prev || activeItems(prev).length === 0) return { ok: false, error: 'no milestones yet: call with set first' };
    board = clone(prev);
  }
  const items = activeItems(board);
  const count = items.length;

  if (input.completed !== undefined) {
    const n = typeof input.completed === 'string' && /^\s*\d{1,3}\s*$/.test(input.completed) ? Number(input.completed) : input.completed;
    if (!isIndex(n) || n > count) {
      return { ok: false, error: `completed must be a whole number from 0 to ${count} (how many of your ${count} milestones are finished, counting from the first)` };
    }
    items.forEach((item, i) => {
      if (i < n) {
        item.status = 'done';
      } else if (item.status === 'done' || item.status === 'doing') {
        item.status = 'todo';
        delete item.closedAtFinish;
      }
    });
    markCurrent(items, 0);
  }
  if (input.done !== undefined) {
    const list = input.done as unknown[];
    const bad = list.find((i) => !isIndex(i) || i >= count);
    if (bad !== undefined) return { ok: false, error: `done must be indexes from 0 to ${count - 1} (indexes start at 0; got ${typeof bad === 'string' ? `"${bad}"` : String(bad)})` };
    for (const i of list as number[]) items[i]!.status = 'done';
    if (!items.some((i) => i.status === 'doing')) markCurrent(items, 0);
  }
  if (input.current !== undefined) {
    if (!isIndex(input.current) || input.current >= count) return { ok: false, error: `current must be an index 0-${count - 1} (indexes start at 0)` };
    for (const item of items) if (item.status === 'doing') item.status = 'todo';
    const item = items[input.current]!;
    if (item.status !== 'done') item.status = 'doing';
  }
  if (!items.some((i) => i.status === 'doing')) markCurrent(items, 0);

  const before = new Map((input.set === undefined ? (prev?.items ?? []) : []).map((i) => [i.id, i.status]));
  const newly = (status: BoardStatus) => board.items.filter((i) => i.status === status && before.get(i.id) !== status);
  return { ok: true, board, changed: { done: newly('done'), blocked: newly('blocked'), added: input.set === undefined ? [] : board.items } };
}

/** The first todo item at or after `from` (wrapping) becomes doing, when nothing is doing already. Blocked items are skipped. */
function markCurrent(items: BoardItem[], from: number): void {
  if (items.some((i) => i.status === 'doing')) return;
  for (let step = 0; step < items.length; step++) {
    const item = items[(from + step) % items.length]!;
    if (item.status === 'todo') {
      item.status = 'doing';
      return;
    }
  }
}

/** `finish` closes every open item (todo, doing, blocked) as done and marks them `closedAtFinish`. Returns the items it closed, in board order. */
export function closeOpenItems(prev: Board | null): { board: Board; closed: BoardItem[] } {
  const board = clone(prev);
  const closed: BoardItem[] = [];
  for (const item of board.items) {
    if (!isOpenItem(item)) continue;
    item.status = 'done';
    item.closedAtFinish = true;
    closed.push(item);
  }
  return { board, closed };
}

/** The open items (todo, doing, blocked) in board order. */
export const openItems = (board: Board | null): BoardItem[] => activeItems(board).filter(isOpenItem);

/** 1-based position of the item among the active items ("milestone 2 of 3"), or 0 when it is dropped. */
export function positionOf(board: Board, item: BoardItem): number {
  return activeItems(board).findIndex((i) => i.id === item.id) + 1;
}

/**
 * The one-line reply: "ok 3/7, 1 blocked: b5 Deploy (no credentials), open: b3 Write; b4 Test" ("all done" when nothing is open).
 * `ids`: name the items with their ids (the `board` tool) or by title only (the `milestones` alias, which never sees ids).
 */
export function boardProgress(board: Board | null, options: { ids?: boolean } = {}): string {
  const { done, total } = boardCounts(board);
  const name = (i: BoardItem) => (options.ids ? `${i.id} ${i.title}` : i.title);
  const open = activeItems(board).filter((i) => i.status === 'todo' || i.status === 'doing');
  const blocked = activeItems(board).filter((i) => i.status === 'blocked');
  const parts: string[] = [];
  if (blocked.length > 0) parts.push(`${blocked.length} blocked: ${blocked.map((i) => `${name(i)}${i.note ? ` (${i.note})` : ''}`).join('; ')}`);
  if (open.length > 0) parts.push(`open: ${open.slice(0, REPLY_OPEN_LIMIT).map(name).join('; ')}${open.length > REPLY_OPEN_LIMIT ? `; +${open.length - REPLY_OPEN_LIMIT} more` : ''}`);
  if (parts.length === 0) parts.push(total === 0 ? 'empty' : 'all done');
  return `${done}/${total}, ${parts.join(', ')}`;
}

/** The old `Milestones` JSON (items, done, current, closedAtFinish) as a board: the store migration and old fixtures use it. */
export function boardFromMilestones(raw: unknown): Board | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { items?: unknown }).items)) return null;
  const m = raw as { items: unknown[]; done?: unknown; current?: unknown; closedAtFinish?: unknown };
  const done = new Set(Array.isArray(m.done) ? m.done.filter(isIndex) : []);
  const closed = new Set(Array.isArray(m.closedAtFinish) ? m.closedAtFinish.filter(isIndex) : []);
  const items: BoardItem[] = m.items
    .filter((t): t is string => typeof t === 'string')
    .map((title, i) => {
      const item: BoardItem = { id: `b${i + 1}`, title, status: done.has(i) ? 'done' : m.current === i ? 'doing' : 'todo' };
      if (done.has(i) && closed.has(i)) item.closedAtFinish = true;
      return item;
    });
  return { items, next: items.length + 1 };
}

/**
 * boardAuto: `spawn { items }`. The named open items get `owner` and status `doing`; ids that do not exist, or whose item is done
 * or dropped, are returned in `skipped` and change nothing. Pure: the input board is not modified.
 */
export function assignItems(prev: Board | null, ids: readonly string[], owner: string): { board: Board; assigned: string[]; skipped: string[] } {
  const board = clone(prev);
  const assigned: string[] = [];
  const skipped: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    const item = board.items.find((i) => i.id === id);
    if (!item || !isOpenItem(item)) {
      skipped.push(id);
      continue;
    }
    item.owner = owner;
    item.status = 'doing';
    if (!assigned.includes(id)) assigned.push(id);
  }
  return { board, assigned, skipped };
}
