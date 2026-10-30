import { MAX_MILESTONES, MIN_MILESTONES, type Milestones } from '@console/shared';

export interface MilestoneInput {
  set?: unknown;
  done?: unknown;
  current?: unknown;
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
 * - `set` replaces the list (3 to 7 labels), clears `done`, and makes item 0 current unless `current` says otherwise.
 * - `done` marks one item finished; when it was the current item, the next open item becomes current.
 * - `current` moves the marker.
 * Several fields in one call apply in that order. Returns an error text instead of throwing, because the text goes back to the agent.
 */
export function applyMilestones(prev: Milestones | null, input: MilestoneInput): MilestoneResult {
  if (input.set === undefined && input.done === undefined && input.current === undefined) {
    return { ok: false, error: 'give set, done or current' };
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

  if (input.done !== undefined) {
    if (!isIndex(input.done) || input.done >= items.length) return { ok: false, error: `done must be an index 0-${items.length - 1}` };
    done.add(input.done);
    if (current === null || current === input.done || done.has(current)) current = nextOpen(items.length, done, input.done + 1);
  }
  if (input.current !== undefined) {
    if (!isIndex(input.current) || input.current >= items.length) return { ok: false, error: `current must be an index 0-${items.length - 1}` };
    current = input.current;
  }
  if (current !== null && done.has(current)) current = nextOpen(items.length, done, current);

  return { ok: true, milestones: { items, done: [...done].sort((a, b) => a - b), current } };
}

/** "2/5" style progress for a tool reply. */
export function milestoneProgress(m: Milestones): string {
  return `${m.done.length}/${m.items.length}`;
}
