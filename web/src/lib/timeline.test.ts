import { describe, expect, it } from 'vitest';
import type { TimelineEvent } from '@console/shared';
import { ACTIVITY_CAP, applyFilter, filterOf, mergeActivity, mergeTimeline, splitAround } from './timeline';

const ev = (id: string, at: string, kind: TimelineEvent['kind'] = 'started', text = id): TimelineEvent => ({ id, agentId: 'a', at, kind, text });

describe('mergeTimeline', () => {
  it('keeps newest first and one entry per id', () => {
    const current = [ev('2', '2026-10-31T10:02:00Z'), ev('1', '2026-10-31T10:01:00Z')];
    const out = mergeTimeline(current, [ev('3', '2026-10-31T10:03:00Z'), ev('2', '2026-10-31T10:02:00Z')]);
    expect(out.map((e) => e.id)).toEqual(['3', '2', '1']);
  });

  it('an event that arrives live before the fetch finishes is not lost or doubled', () => {
    const live = [ev('5', '2026-10-31T10:05:00Z')];
    const fetched = [ev('5', '2026-10-31T10:05:00Z'), ev('4', '2026-10-31T10:04:00Z')];
    expect(mergeTimeline(live, fetched).map((e) => e.id)).toEqual(['5', '4']);
  });

  it('orders same-time events by id and caps the list', () => {
    const same = [ev('a', '2026-10-31T10:00:00Z'), ev('c', '2026-10-31T10:00:00Z'), ev('b', '2026-10-31T10:00:00Z')];
    expect(mergeTimeline([], same).map((e) => e.id)).toEqual(['c', 'b', 'a']);
    expect(mergeTimeline([], same, 2)).toHaveLength(2);
  });
});

describe('mergeActivity (team feed)', () => {
  const at = (min: number) => new Date(Date.parse('2026-10-31T10:00:00Z') + min * 60_000).toISOString();
  const of = (agentId: string, id: string, min: number): TimelineEvent => ({ ...ev(id, at(min)), agentId });

  it('merges every agent into one list, newest first, one entry per id', () => {
    const fetched = [of('b', 'b2', 4), of('a', 'a2', 3), of('b', 'b1', 2), of('a', 'a1', 1)];
    const live = [of('c', 'c1', 5), of('a', 'a2', 3)];
    expect(mergeActivity(fetched, live).map((e) => `${e.agentId}:${e.id}`)).toEqual(['c:c1', 'b:b2', 'a:a2', 'b:b1', 'a:a1']);
  });

  it(`keeps at most ${ACTIVITY_CAP} rows, dropping the oldest`, () => {
    const many = Array.from({ length: ACTIVITY_CAP + 20 }, (_, i) => of(i % 2 ? 'a' : 'b', `e${i}`, i));
    const out = mergeActivity([], many);
    expect(out).toHaveLength(ACTIVITY_CAP);
    expect(out[0]!.id).toBe(`e${ACTIVITY_CAP + 19}`);
    expect(out.some((e) => e.id === 'e0')).toBe(false);
    const next = mergeActivity(out, [of('a', 'new', ACTIVITY_CAP + 100)]);
    expect(next).toHaveLength(ACTIVITY_CAP);
    expect(next[0]!.id).toBe('new');
  });
});

describe('filters', () => {
  const all = [ev('1', '2026-10-31T10:00:00Z', 'started'), ev('2', '2026-10-31T10:01:00Z', 'milestone'), ev('3', '2026-10-31T10:02:00Z', 'message_sent'), ev('4', '2026-10-31T10:03:00Z', 'message_received'), ev('5', '2026-10-31T10:04:00Z', 'request'), ev('6', '2026-10-31T10:05:00Z', 'handoff'), ev('7', '2026-10-31T10:06:00Z', 'finished'), ev('8', '2026-10-31T10:07:00Z', 'revived'), ev('9', '2026-10-31T10:08:00Z', 'error')];

  it('groups every kind under one chip', () => {
    expect(applyFilter(all, 'all')).toHaveLength(9);
    expect(applyFilter(all, 'board').map((e) => e.id)).toEqual(['2']);
    expect(applyFilter(all, 'messages').map((e) => e.id)).toEqual(['3', '4']);
    expect(applyFilter(all, 'requests').map((e) => e.id)).toEqual(['5']);
    expect(applyFilter(all, 'lifecycle').map((e) => e.id)).toEqual(['1', '6', '7', '8']);
    expect(applyFilter(all, 'errors').map((e) => e.id)).toEqual(['9']);
  });

  it('a delivery is a lifecycle event, like a finish', () => {
    expect(filterOf('delivered')).toBe('lifecycle');
    expect(applyFilter([ev('d', '2026-10-31T10:09:00Z', 'delivered')], 'lifecycle').map((e) => e.id)).toEqual(['d']);
  });

  it('an unknown kind only shows under All', () => {
    expect(filterOf('brand_new')).toBeNull();
    const odd = [{ ...all[0]!, kind: 'brand_new' as never }];
    expect(applyFilter(odd, 'all')).toHaveLength(1);
    expect(applyFilter(odd, 'lifecycle')).toHaveLength(0);
  });
});

describe('splitAround', () => {
  it('splits around the name, ignoring case', () => {
    expect(splitAround('Messaged Writer about the draft', 'writer')).toEqual({ before: 'Messaged ', match: 'Writer', after: ' about the draft' });
  });
  it('is null when the name is not there', () => {
    expect(splitAround('Messaged someone', 'writer')).toBeNull();
    expect(splitAround('x', '')).toBeNull();
  });
});
