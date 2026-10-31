import { MAX_MILESTONES, MIN_MILESTONES, type Milestones } from '@console/shared';

export interface MilestoneInput {
  set?: unknown;
  completed?: unknown;
  current?: unknown;
  /** 0-based indexes to mark done, in any order (for work that finishes out of order). Additive: it never un-marks an item. */
  done?: unknown;
}

export type MilestoneResult = { ok: true; milestones: Milestones } | { ok: false; error: string };

const MAX_LABEL = 80;

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** First index at or after `from` that is not done, wrapping to the start; null when everything is done. */
function nextOpen(count: number, done: ReadonlySet<number>, from: number): number | null {
  for (let step = 0; step < count; step++) {
    const i = (from + step) % count;
    if (!done.has(i)) return i;
  }
  return null;
}

/**
 * The `milestones` tool as a pure function.
 * - `set` replaces the list (3 to 7 labels), clears the progress, and makes item 0 current.
 * - `completed: n` is a COUNT: the first n milestones are finished (0 = none, the item count = all). It sets the progress, it does not
 *   add to it. An agent says "I have finished 2 of them" the same way every time, so there is no index to get wrong
 *   (round 2 evals: `done: N` read as an index by Haiku and as a count by Sonnet). Out of range is an error, never clamped.
 *   The first open item becomes current.
 * - `done: [i, ...]` (0-based indexes, any order) marks those items done and keeps the rest as they are, so parallel work that finishes out
 *   of order can be recorded. A bare number is refused (that was the old, ambiguous argument: an index to one model, a count to another).
 * - `current` (an index, not offered in the tool schema any more) moves the marker.
 * Several fields in one call apply in that order. `closeAtFinish` (only `finish` passes it, never the agent) records every item this
 * call newly marks done in `closedAtFinish`, so the panel can show them as "not ticked by the agent"; a later update drops any index
 * that is no longer done, and `set` starts clean. Returns an error text instead of throwing, because the text goes back to the agent.
 */
export function applyMilestones(prev: Milestones | null, input: MilestoneInput, options: { closeAtFinish?: boolean } = {}): MilestoneResult {
  if (input.done !== undefined && !Array.isArray(input.done)) {
    return { ok: false, error: 'done must be a list of 0-based indexes, e.g. done: [1]; or use completed: <how many are finished, counting from the first>' };
  }
  if (input.set === undefined && input.completed === undefined && input.done === undefined && input.current === undefined) {
    return { ok: false, error: 'give set, completed or done' };
  }
  let items: string[];
  let done = new Set<number>();
  let current: number | null;

  if (input.set !== undefined) {
    if (!Array.isArray(input.set) || input.set.some((s) => typeof s !== 'string' || s.trim() === '')) {
      return { ok: false, error: 'set must be a list of non-empty strings' };
    }
    items = input.set.map((s: string) => s.trim().slice(0, MAX_LABEL));
    if (items.length < MIN_MILESTONES || items.length > MAX_MILESTONES) {
      return { ok: false, error: `set needs ${MIN_MILESTONES}-${MAX_MILESTONES} items (got ${items.length})` };
    }
    current = 0;
  } else {
    if (!prev) return { ok: false, error: 'no milestones yet: call with set first' };
    items = [...prev.items];
    done = new Set(prev.done);
    current = prev.current;
  }

  if (input.completed !== undefined) {
    // Models sometimes send the number as text ("2"): accept that, it is unambiguous. Anything else must be a whole number.
    const n = typeof input.completed === 'string' && /^\s*\d{1,3}\s*$/.test(input.completed) ? Number(input.completed) : input.completed;
    if (!isIndex(n) || n > items.length) {
      return { ok: false, error: `completed must be a whole number from 0 to ${items.length} (how many of your ${items.length} milestones are finished, counting from the first)` };
    }
    done = new Set(Array.from({ length: n }, (_, i) => i));
    current = nextOpen(items.length, done, 0);
  }
  if (input.done !== undefined) {
    const list = input.done as unknown[];
    const bad = list.find((i) => !isIndex(i) || i >= items.length);
    if (bad !== undefined) return { ok: false, error: `done must be indexes from 0 to ${items.length - 1} (indexes start at 0; got ${typeof bad === 'string' ? `"${bad}"` : String(bad)})` };
    for (const i of list as number[]) done.add(i);
    if (current !== null && done.has(current)) current = nextOpen(items.length, done, current);
  }
  if (input.current !== undefined) {
    if (!isIndex(input.current) || input.current >= items.length) return { ok: false, error: `current must be an index 0-${items.length - 1} (indexes start at 0)` };
    current = input.current;
  }
  if (current !== null && done.has(current)) current = nextOpen(items.length, done, current);

  const closed = new Set((input.set === undefined ? (prev?.closedAtFinish ?? []) : []).filter((i) => done.has(i)));
  if (options.closeAtFinish) for (const i of done) if (!(prev?.done.includes(i) && input.set === undefined)) closed.add(i);
  const milestones: Milestones = { items, done: [...done].sort((a, b) => a - b), current };
  if (closed.size > 0) milestones.closedAtFinish = [...closed].sort((a, b) => a - b);
  return { ok: true, milestones };
}

/** "2/5, open: Review; Ship" style progress for a tool reply, naming what is still open (labels only, no indexes) so the agent never has to guess. */
export function milestoneProgress(m: Milestones): string {
  const open = m.items.map((label, i) => ({ label, i })).filter(({ i }) => !m.done.includes(i));
  const tail = open.length === 0 ? 'all done' : `open: ${open.map(({ label }) => label).join('; ')}`;
  return `${m.done.length}/${m.items.length}, ${tail}`;
}
