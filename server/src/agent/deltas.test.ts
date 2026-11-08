import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptDelta } from '@console/shared';
import { DeltaBatcher, mergeDeltas } from './deltas.js';

const d = (text: string, messageId = 'm1', blockIndex = 0, kind: 'text' | 'thinking' = 'text'): TranscriptDelta => ({ messageId, blockIndex, kind, text });

describe('mergeDeltas', () => {
  it('joins adjacent deltas of one block and keeps different blocks apart, in order', () => {
    expect(mergeDeltas([d('a'), d('b'), d('x', 'm1', 1), d('c', 'm1', 0), d('t', 'm1', 0, 'thinking')])).toEqual([
      d('ab'),
      d('x', 'm1', 1),
      d('c'),
      d('t', 'm1', 0, 'thinking'),
    ]);
  });
  it('does not change its input', () => {
    const input = [d('a'), d('b')];
    mergeDeltas(input);
    expect(input[0]!.text).toBe('a');
  });
});

describe('DeltaBatcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('emits one batch per agent after the interval, not one per delta', () => {
    const out: Array<[string, TranscriptDelta[]]> = [];
    const b = new DeltaBatcher((id, ds) => out.push([id, ds]), 40);
    for (let i = 0; i < 50; i++) b.add('a', [d('x')]);
    b.add('b', [d('y')]);
    expect(out).toHaveLength(0);
    vi.advanceTimersByTime(40);
    expect(out).toEqual([['a', [d('x'.repeat(50))]], ['b', [d('y')]]]);
    vi.advanceTimersByTime(1000);
    expect(out).toHaveLength(2);
  });

  it('flush(agent) emits at once and leaves the others for the timer', () => {
    const out: string[] = [];
    const b = new DeltaBatcher((id) => out.push(id), 40);
    b.add('a', [d('1')]);
    b.add('b', [d('2')]);
    b.flush('a');
    expect(out).toEqual(['a']);
    vi.advanceTimersByTime(40);
    expect(out).toEqual(['a', 'b']);
  });

  it('discard drops what is buffered', () => {
    const out: string[] = [];
    const b = new DeltaBatcher((id) => out.push(id), 40);
    b.add('a', [d('1')]);
    b.discard('a');
    vi.advanceTimersByTime(100);
    expect(out).toEqual([]);
  });
});
