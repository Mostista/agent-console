import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@console/shared';
import { decisionButtons, handledItems, hasBlockingPending, kindVerb, pendingCounts, pendingItems, relativeTime, sortNewestFirst, statusTag } from './inbox';

const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
  id,
  agentId: 'a1',
  kind: 'question',
  title: id,
  detail: null,
  tool: null,
  status: 'pending',
  comment: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  resolvedAt: null,
  blocking: false,
  agentSays: null,
  longInput: false,
  deliveryFailed: false,
  ...over,
});

describe('failed deliveries', () => {
  it('count as waiting for the user, and read "Delivery failed" instead of Accepted', () => {
    const failed = item('f', { status: 'accepted', resolvedAt: '2026-01-01T10:01:00.000Z', deliveryFailed: true });
    expect(pendingItems([failed]).map((i) => i.id)).toEqual(['f']);
    expect(handledItems([failed])).toEqual([]);
    expect(pendingCounts([failed])).toEqual({ a1: 1 });
    expect(statusTag(failed)).toEqual({ label: 'Delivery failed', tone: 'no' });
  });
});

describe('inbox ordering and counts', () => {
  const a = item('a', { createdAt: '2026-01-01T10:00:00.000Z' });
  const b = item('b', { createdAt: '2026-01-01T10:05:00.000Z', agentId: 'a2' });
  const c = item('c', { createdAt: '2026-01-01T10:10:00.000Z', status: 'accepted', resolvedAt: '2026-01-01T10:12:00.000Z' });
  const d = item('d', { createdAt: '2026-01-01T10:01:00.000Z', status: 'vetoed', resolvedAt: '2026-01-01T10:20:00.000Z' });
  const all = [a, b, c, d];

  it('lists pending newest first', () => {
    expect(pendingItems(all).map((i) => i.id)).toEqual(['b', 'a']);
    expect(sortNewestFirst(all).map((i) => i.id)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('lists handled items by when they were handled', () => {
    expect(handledItems(all).map((i) => i.id)).toEqual(['d', 'c']);
  });

  it('counts pending per agent', () => {
    expect(pendingCounts(all)).toEqual({ a1: 1, a2: 1 });
    expect(pendingCounts([c, d])).toEqual({});
  });

  it('only a pending blocking item counts as waiting', () => {
    const p = item('p', { blocking: true, kind: 'approval' });
    expect(hasBlockingPending([a, p], 'a1')).toBe(true);
    expect(hasBlockingPending([a, p], 'a2')).toBe(false);
    expect(hasBlockingPending([a, { ...p, status: 'approved' }], 'a1')).toBe(false);
    expect(hasBlockingPending([a, item('q', { kind: 'approval' })], 'a1')).toBe(false); // a non-blocking approval request
  });
});

describe('inbox wording', () => {
  it('verbs', () => {
    expect(kindVerb({ kind: 'approval', blocking: false })).toBe('requests');
    expect(kindVerb({ kind: 'question', blocking: false })).toBe('asks');
    expect(kindVerb({ kind: 'suggestion', blocking: false })).toBe('suggests');
    expect(kindVerb({ kind: 'approval', blocking: true })).toBe('needs approval');
  });

  it('buttons depend on whether the card blocks', () => {
    expect(decisionButtons({ blocking: false }).map((b) => b.label)).toEqual(['Accept', 'Veto']);
    expect(decisionButtons({ blocking: true }).map((b) => b.decision)).toEqual(['approve', 'deny']);
  });

  it('tags', () => {
    expect(statusTag({ kind: 'question', status: 'accepted' })).toEqual({ label: 'Accepted', tone: 'ok' });
    expect(statusTag({ kind: 'question', status: 'vetoed' })).toEqual({ label: 'Vetoed', tone: 'no' });
    expect(statusTag({ kind: 'approval', status: 'denied' }).tone).toBe('no');
    expect(statusTag({ kind: 'approval', status: 'expired' })).toEqual({ label: 'Expired', tone: 'muted' });
    expect(statusTag({ kind: 'system', status: 'expired' })).toEqual({ label: 'Note', tone: 'muted' });
  });

  it('relative times', () => {
    const now = Date.parse('2026-01-01T12:00:00.000Z');
    expect(relativeTime('2026-01-01T11:59:50.000Z', now)).toBe('just now');
    expect(relativeTime('2026-01-01T11:55:00.000Z', now)).toBe('5m ago');
    expect(relativeTime('2026-01-01T09:00:00.000Z', now)).toBe('3h ago');
    expect(relativeTime('2025-12-30T12:00:00.000Z', now)).toBe('2d ago');
    expect(relativeTime('2026-01-01T12:00:30.000Z', now)).toBe('just now');
    expect(relativeTime('nope', now)).toBe('');
    expect(relativeTime(null, now)).toBe('');
  });

});
