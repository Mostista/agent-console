import { describe, expect, it } from 'vitest';
import { TALK_FADE_MS, TALK_LIVE_MS, displayTalk, loadCollapsed, pairKey, recordMessage, saveCollapsed, sweepTalk, type StorageLike, type TalkMap } from './graphStore';

function memory(initial: Record<string, string> = {}): StorageLike {
  const data = { ...initial };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe('talk tracking', () => {
  it('keys a pair the same way in both directions', () => {
    expect(pairKey('a', 'b')).toBe(pairKey('b', 'a'));
  });

  it('records the latest direction, keeps one entry per pair and one dot per message', () => {
    let t: TalkMap = {};
    t = recordMessage(t, { id: 'm1', from: 'a', to: 'b' }, 1000);
    t = recordMessage(t, { id: 'm2', from: 'b', to: 'a' }, 2000);
    const e = t[pairKey('a', 'b')]!;
    expect(Object.keys(t)).toHaveLength(1);
    expect(e.from).toBe('b');
    expect(e.to).toBe('a');
    expect(e.lastAt).toBe(2000);
    expect(e.live).toBe(true);
    expect(e.pulses).toEqual([
      { id: 'm1', from: 'a' },
      { id: 'm2', from: 'b' },
    ]);
  });

  it('caps the dots travelling at once', () => {
    let t: TalkMap = {};
    for (let i = 0; i < 12; i++) t = recordMessage(t, { id: `m${i}`, from: 'a', to: 'b' }, i);
    expect(t[pairKey('a', 'b')]!.pulses).toHaveLength(5);
    expect(t[pairKey('a', 'b')]!.pulses.at(-1)!.id).toBe('m11');
  });

  it('ignores a message to oneself', () => {
    expect(recordMessage({}, { id: 'm', from: 'a', to: 'a' }, 0)).toEqual({});
  });

  it('stays live for 10 s after the last message, then fades, then goes', () => {
    const t = recordMessage({}, { id: 'm1', from: 'a', to: 'b' }, 0);
    expect(sweepTalk(t, TALK_LIVE_MS - 1)).toBe(t);
    const fading = sweepTalk(t, TALK_LIVE_MS);
    expect(fading[pairKey('a', 'b')]!.live).toBe(false);
    expect(sweepTalk(fading, TALK_LIVE_MS + 10)).toBe(fading);
    expect(sweepTalk(fading, TALK_LIVE_MS + TALK_FADE_MS)).toEqual({});
  });

  it('a new message revives a fading pair', () => {
    let t = recordMessage({}, { id: 'm1', from: 'a', to: 'b' }, 0);
    t = sweepTalk(t, TALK_LIVE_MS + 100);
    t = recordMessage(t, { id: 'm2', from: 'a', to: 'b' }, TALK_LIVE_MS + 200);
    expect(sweepTalk(t, TALK_LIVE_MS + 300)[pairKey('a', 'b')]!.live).toBe(true);
  });
});

describe('talk on screen', () => {
  const talk = (...msgs: [string, string, string][]): TalkMap => msgs.reduce<TalkMap>((t, [id, from, to], i) => recordMessage(t, { id, from, to }, 1000 + i), {});

  it('keys a line by the two nodes that show the agents, and keeps the sender', () => {
    const shown = displayTalk(talk(['m1', 'a', 'b']), { a: 'a', b: 'b' });
    expect(shown[pairKey('a', 'b')]).toMatchObject({ live: true, from: 'a', pulses: [{ id: 'm1', from: 'a', talkKey: pairKey('a', 'b') }] });
  });

  it('shows a folded member on its stack, and merges members that share it', () => {
    const shown = displayTalk(talk(['m1', 'w1', 'boss'], ['m2', 'boss', 'w2']), { boss: 'boss', w1: 'stack:boss', w2: 'stack:boss' });
    expect(Object.keys(shown)).toEqual([pairKey('boss', 'stack:boss')]);
    const e = shown[pairKey('boss', 'stack:boss')]!;
    expect(e.from).toBe('boss'); // the later message
    expect(e.pulses).toHaveLength(2);
  });

  it('leaves out agents that are not on the graph and pairs inside one folded team', () => {
    expect(displayTalk(talk(['m1', 'a', 'gone']), { a: 'a' })).toEqual({});
    expect(displayTalk(talk(['m1', 'w1', 'w2']), { w1: 'stack:boss', w2: 'stack:boss' })).toEqual({});
  });
});

describe('remembered folds', () => {
  it('round-trips through storage and ignores junk or blocked storage', () => {
    const s = memory();
    saveCollapsed(['a', 'b'], s);
    expect(loadCollapsed(s)).toEqual(['a', 'b']);
    expect(loadCollapsed(memory({ 'console.graph.collapsed': '{oops' }))).toEqual([]);
    expect(loadCollapsed(memory({ 'console.graph.collapsed': '{"a":1}' }))).toEqual([]);
    expect(loadCollapsed(memory({ 'console.graph.collapsed': '["a",3,null,"b"]' }))).toEqual(['a', 'b']);
    expect(loadCollapsed(null)).toEqual([]);
    expect(() =>
      saveCollapsed(['a'], {
        getItem: () => null,
        setItem: () => {
          throw new Error('blocked');
        },
      }),
    ).not.toThrow();
  });
});
