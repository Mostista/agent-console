import { describe, expect, it } from 'vitest';
import { scrollEdges } from './scrollHints';

describe('scrollEdges', () => {
  it('is empty when everything fits (a pixel of rounding slack included)', () => {
    expect(scrollEdges(0, 300, 300)).toBe('');
    expect(scrollEdges(0, 301, 300)).toBe('');
    expect(scrollEdges(0, 100, 300)).toBe('');
  });

  it('hints at the right edge from the start', () => {
    expect(scrollEdges(0, 600, 300)).toBe('r');
  });

  it('hints at both edges in the middle, and only the left at the end', () => {
    expect(scrollEdges(150, 600, 300)).toBe('lr');
    expect(scrollEdges(300, 600, 300)).toBe('l');
    expect(scrollEdges(299.5, 600, 300)).toBe('l');
  });
});
