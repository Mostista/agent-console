import { describe, expect, it } from 'vitest';
import { SHAPE_A, SHAPE_B, SHAPE_C, TEAM_SHAPES, shapesText } from './shapes.js';

const words = (t: string): number => t.trim().split(/\s+/).length;

describe('team shapes text', () => {
  it('keeps each shape within 120 words', () => {
    for (const s of [SHAPE_A, SHAPE_B, SHAPE_C]) expect(words(s)).toBeLessThanOrEqual(120);
  });

  it('names the three shapes in order', () => {
    const t = shapesText();
    expect(t).toBe(TEAM_SHAPES);
    expect(t.indexOf('A. Solo + verifier')).toBeGreaterThanOrEqual(0);
    expect(t.indexOf('B. Contract squad')).toBeGreaterThan(t.indexOf('A. Solo'));
    expect(t.indexOf('C. Scouts, then one writer')).toBeGreaterThan(t.indexOf('B. Contract'));
  });

  it('uses explicit model ids and no aliases', () => {
    expect(TEAM_SHAPES).toContain('claude-opus-5-5');
    expect(TEAM_SHAPES).toContain('claude-sonnet-5-5');
    expect(TEAM_SHAPES).toContain('claude-haiku-5-5');
    expect(TEAM_SHAPES).not.toMatch(/(?<![-\w])(opus|sonnet|haiku)(?![-\w])/i);
  });

  it('stays plain prose: no markdown, no tables', () => {
    expect(TEAM_SHAPES).not.toMatch(/[|*#`]/);
  });
});
