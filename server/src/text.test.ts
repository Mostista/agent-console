import { describe, expect, it } from 'vitest';
import { clip, oneLine } from './text.js';

describe('clip', () => {
  it('returns a text at or under the limit unchanged', () => {
    expect(clip('hello', 5)).toBe('hello');
    expect(clip('hi', 10)).toBe('hi');
  });

  it('cuts a longer text to exactly max characters ending in an ellipsis', () => {
    const out = clip('abcdefghij', 6);
    expect(out).toHaveLength(6);
    expect(out.endsWith('…')).toBe(true);
  });

  it('leaves no whitespace before the ellipsis', () => {
    expect(clip('hello world', 7)).toBe('hello…');
  });
});

describe('oneLine', () => {
  it('collapses whitespace runs and trims the ends', () => {
    expect(oneLine('a\n\n b\t c ')).toBe('a b c');
  });
});
