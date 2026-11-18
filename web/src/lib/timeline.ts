/** Pure helpers for the agent panel's Timeline tab and the team Activity feed: merging live events into the fetched list, filter chips, splitting a line around a name. */
import type { TimelineEvent, TimelineKind } from '@console/shared';

export type TimelineFilter = 'all' | 'board' | 'messages' | 'requests' | 'lifecycle' | 'errors';

export const TIMELINE_FILTERS: ReadonlyArray<{ id: TimelineFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'board', label: 'Board' },
  { id: 'messages', label: 'Messages' },
  { id: 'requests', label: 'Requests' },
  { id: 'lifecycle', label: 'Lifecycle' },
  { id: 'errors', label: 'Errors' },
];

const GROUP: Record<TimelineKind, Exclude<TimelineFilter, 'all'>> = {
  milestone: 'board',
  message_sent: 'messages',
  message_received: 'messages',
  request: 'requests',
  started: 'lifecycle',
  handoff: 'lifecycle',
  finished: 'lifecycle',
  delivered: 'lifecycle',
  revived: 'lifecycle',
  spawned: 'lifecycle',
  error: 'errors',
};

/** Which chip an event belongs to. An unknown kind (a newer server) shows under All only. */
export function filterOf(kind: string): Exclude<TimelineFilter, 'all'> | null {
  return (GROUP as Record<string, Exclude<TimelineFilter, 'all'>>)[kind] ?? null;
}

export function applyFilter(events: readonly TimelineEvent[], filter: TimelineFilter): TimelineEvent[] {
  return filter === 'all' ? [...events] : events.filter((e) => filterOf(e.kind) === filter);
}

/** Newest first; events at the same time keep a stable order by id (later id first). */
function compareNewestFirst(a: TimelineEvent, b: TimelineEvent): number {
  const ta = Date.parse(a.at);
  const tb = Date.parse(b.at);
  if (ta !== tb && !Number.isNaN(ta) && !Number.isNaN(tb)) return tb - ta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Adds `incoming` events to `current` (both any order): one entry per id, newest first, at most `limit`. */
export function mergeTimeline(current: readonly TimelineEvent[], incoming: readonly TimelineEvent[], limit = 500): TimelineEvent[] {
  const byId = new Map<string, TimelineEvent>();
  for (const e of current) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort(compareNewestFirst).slice(0, limit);
}

/** Most rows the team Activity feed keeps. */
export const ACTIVITY_CAP = 300;

/** Adds events to the team Activity feed: every agent's events in one list, one entry per id, newest first, at most ACTIVITY_CAP. */
export function mergeActivity(current: readonly TimelineEvent[], incoming: readonly TimelineEvent[]): TimelineEvent[] {
  return mergeTimeline(current, incoming, ACTIVITY_CAP);
}

/** Splits `text` around the first occurrence of `name` so the name can be a link. Null when the name is not in the text. */
export function splitAround(text: string, name: string): { before: string; match: string; after: string } | null {
  if (name === '') return null;
  const i = text.toLowerCase().indexOf(name.toLowerCase());
  if (i < 0) return null;
  return { before: text.slice(0, i), match: text.slice(i, i + name.length), after: text.slice(i + name.length) };
}
