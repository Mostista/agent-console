import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@console/shared';
import {
  clampTop,
  deriveInbox,
  INBOX_RESOLVED_CAP,
  pruneInbox,
  DEFAULT_INBOX_POS,
  decisionButtons,
  floatHeight,
  handledItems,
  hasBlockingPending,
  kindVerb,
  parseInboxPos,
  pendingCounts,
  pendingItems,
  relativeTime,
  requestPurpose,
  settleTop,
  snapSide,
  sortNewestFirst,
  statusTag,
  summarizeToolUse,
} from './inbox';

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
    expect(statusTag({ kind: 'suggestion', status: 'accepted' })).toEqual({ label: 'Accepted', tone: 'ok' });
    expect(statusTag({ kind: 'suggestion', status: 'vetoed' })).toEqual({ label: 'Vetoed', tone: 'no' });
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

describe('summarizeToolUse', () => {
  it('names a Bash command on one line, with a cap', () => {
    expect(summarizeToolUse('Bash', 'mkdir data/bats')).toBe('Run: mkdir data/bats');
    expect(summarizeToolUse('Bash', 'echo a\n// other input: {"timeout":5}')).toBe('Run: echo a');
    const long = summarizeToolUse('Bash', `echo ${'x'.repeat(300)}`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('…')).toBe(true);
    expect(summarizeToolUse('Bash', null)).toBe('Run a command');
  });
  it('names the file for file tools, from a plain path or from JSON', () => {
    expect(summarizeToolUse('Edit', JSON.stringify({ file_path: 'web/src/App.tsx', old_string: 'a', new_string: 'b' }, null, 2))).toBe('Edit web/src/App.tsx');
    expect(summarizeToolUse('Write', 'notes/bats.md')).toBe('Write notes/bats.md');
    expect(summarizeToolUse('Read', 'a.txt')).toBe('Read a.txt');
    expect(summarizeToolUse('Edit', null)).toBe('Edit a file');
  });
  it('still finds the file when long JSON was cut in the middle', () => {
    const cut = '{\n  "file_path": "src/a.ts",\n  "old_string": "aaaa\n…\nzzz';
    expect(summarizeToolUse('Edit', cut)).toBe('Edit src/a.ts');
  });
  it('covers search, web and MCP tools and falls back to the tool name', () => {
    expect(summarizeToolUse('Grep', JSON.stringify({ pattern: 'foo', path: 'src' }))).toBe('Search files: foo');
    expect(summarizeToolUse('WebFetch', JSON.stringify({ url: 'https://x.test', prompt: 'p' }))).toBe('Fetch https://x.test');
    expect(summarizeToolUse('mcp__console__request', null)).toBe('Use request (console)');
    expect(summarizeToolUse('Weird', null)).toBe('Use Weird');
    expect(summarizeToolUse('Weird', 'do it\nnow')).toBe('Use Weird: do it');
    expect(summarizeToolUse(null, null)).toBe('Use tool');
  });
});

describe('requestPurpose', () => {
  it("prefers the agent's description, marked as the agent's", () => {
    expect(requestPurpose({ tool: 'Bash', detail: 'mkdir x', agentSays: ' Create the folder ' })).toEqual({ text: 'Create the folder', byAgent: true });
  });
  it('derives a summary when the agent said nothing', () => {
    expect(requestPurpose({ tool: 'Bash', detail: 'mkdir x', agentSays: null })).toEqual({ text: 'Run: mkdir x', byAgent: false });
    expect(requestPurpose({ tool: 'Bash', detail: 'mkdir x', agentSays: '   ' }).byAgent).toBe(false);
  });
});

describe('inbox placement', () => {
  it('snaps to the side nearest the middle of the inbox', () => {
    expect(snapSide(100, 1000)).toBe('left');
    expect(snapSide(499, 1000)).toBe('left');
    expect(snapSide(500, 1000)).toBe('right');
    expect(snapSide(900, 1000)).toBe('right');
  });
  it('keeps the top inside the viewport', () => {
    expect(clampTop(-50, 800, 500)).toBe(12);
    expect(clampTop(100, 800, 500)).toBe(100);
    expect(clampTop(700, 800, 500)).toBe(288);
    expect(clampTop(10, 300, 500)).toBe(12);
  });
  it('docks again near the top edge and clamps everywhere else', () => {
    expect(settleTop(0, 800, 500)).toBeNull();
    expect(settleTop(20, 800, 500)).toBeNull();
    expect(settleTop(21, 800, 500)).toBe(21);
    expect(settleTop(790, 800, 500)).toBe(288);
  });
  it('floats at the area height, up to a maximum', () => {
    expect(floatHeight(900)).toBe(620);
    expect(floatHeight(500)).toBe(476);
    expect(floatHeight(10)).toBe(0);
  });
  it('reads a stored position and falls back to the default', () => {
    expect(parseInboxPos(JSON.stringify({ side: 'left', top: 120.4 }))).toEqual({ side: 'left', top: 120 });
    expect(parseInboxPos(JSON.stringify({ side: 'right', top: null }))).toEqual({ side: 'right', top: null });
    expect(parseInboxPos(JSON.stringify({ side: 'right', top: -5 }))).toEqual({ side: 'right', top: null });
    for (const bad of [null, '', 'nope', '[]', '{}', JSON.stringify({ side: 'top', top: 1 }), JSON.stringify({ top: 3 })]) {
      expect(parseInboxPos(bad)).toEqual(DEFAULT_INBOX_POS);
    }
  });
});

describe('deriveInbox', () => {
  it('counts pending per agent, flags blocking prompts and lists newest first', () => {
    const inbox = {
      a: item('a', { agentId: 'x', createdAt: '2026-01-01T10:00:00.000Z' }),
      b: item('b', { agentId: 'x', blocking: true, createdAt: '2026-01-01T11:00:00.000Z' }),
      c: item('c', { agentId: 'y', status: 'accepted', createdAt: '2026-01-01T12:00:00.000Z', resolvedAt: '2026-01-01T12:01:00.000Z' }),
      d: item('d', { agentId: 'y', status: 'accepted', blocking: true, deliveryFailed: true, createdAt: '2026-01-01T09:00:00.000Z' }),
    };
    const d = deriveInbox(inbox);
    expect(d.inboxList.map((i) => i.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(d.pendingByAgent).toEqual({ x: 2 });
    expect(d.blockingByAgent).toEqual({ x: true });
    expect(d.pendingCount).toBe(3); // a, b and the undelivered d still need the user
  });

  it('is empty for an empty inbox', () => {
    expect(deriveInbox({})).toEqual({ inboxList: [], pendingByAgent: {}, blockingByAgent: {}, pendingCount: 0 });
  });
});

describe('pruneInbox', () => {
  const many = (n: number) => {
    const out: Record<string, InboxItem> = {};
    for (let i = 0; i < n; i++) {
      const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
      out[`h${i}`] = item(`h${i}`, { status: 'accepted', createdAt: at, resolvedAt: at });
    }
    return out;
  };

  it('returns the same object while handled items fit the server snapshot size', () => {
    const inbox = many(INBOX_RESOLVED_CAP);
    expect(pruneInbox(inbox)).toBe(inbox);
  });

  it('drops the oldest handled items beyond the cap and always keeps what needs the user', () => {
    const inbox = { ...many(INBOX_RESOLVED_CAP + 5), p: item('p', { createdAt: '2020-01-01T00:00:00.000Z' }), f: item('f', { status: 'accepted', deliveryFailed: true, createdAt: '2020-01-01T00:00:00.000Z' }) };
    const out = pruneInbox(inbox);
    expect(Object.keys(out).length).toBe(INBOX_RESOLVED_CAP + 2);
    expect(out.p).toBeDefined();
    expect(out.f).toBeDefined();
    expect(out.h0).toBeUndefined();
    expect(out.h4).toBeUndefined();
    expect(out.h5).toBeDefined();
  });
});
