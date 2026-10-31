import { describe, expect, it } from 'vitest';
import { cumulativeCostUsd } from './parser.js';
import { computedCostUsd, hasPriceOverride } from './pricing.js';

const counts = (inputTokens: number, outputTokens: number, cacheReadInputTokens = 0, cacheCreationInputTokens = 0) => ({ inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens });

describe('Haiku 5.5 pricing', () => {
  it('prices the four token kinds at $0.10 / $0.50 per million, cache reads 0.1x and 5-minute cache writes 1.25x', () => {
    expect(computedCostUsd('claude-haiku-5-5', counts(1_000_000, 0))).toBeCloseTo(0.1, 10);
    expect(computedCostUsd('claude-haiku-5-5', counts(0, 1_000_000))).toBeCloseTo(0.5, 10);
    expect(computedCostUsd('claude-haiku-5-5', counts(0, 0, 1_000_000))).toBeCloseTo(0.01, 10);
    expect(computedCostUsd('claude-haiku-5-5', counts(0, 0, 0, 1_000_000))).toBeCloseTo(0.125, 10);
    expect(computedCostUsd('claude-haiku-5-5', counts(10_000, 2_000, 50_000, 4_000))).toBeCloseTo(0.001 + 0.001 + 0.0005 + 0.0005, 10);
  });

  it('only overrides Haiku 5.5 (also with a context suffix), never other models', () => {
    expect(hasPriceOverride('claude-haiku-5-5')).toBe(true);
    expect(hasPriceOverride('claude-haiku-5-5[1m]')).toBe(true);
    expect(hasPriceOverride('claude-haiku-4-5')).toBe(false);
    expect(hasPriceOverride('claude-sonnet-5-5')).toBe(false);
    expect(computedCostUsd('claude-sonnet-5-5', counts(1, 1))).toBeNull();
  });
});

describe('cumulativeCostUsd', () => {
  const haiku = { inputTokens: 100_000, outputTokens: 20_000, cacheReadInputTokens: 400_000, cacheCreationInputTokens: 40_000, costUSD: 0.5 };
  const sonnet = { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.2 };
  const haikuReal = 0.01 + 0.01 + 0.004 + 0.005; // input + output + cache read + cache write

  it('replaces the CLI figure of a Haiku 5.5 run by the computed one', () => {
    expect(cumulativeCostUsd(0.5, { 'claude-haiku-5-5': haiku })).toBeCloseTo(haikuReal, 10);
  });

  it('keeps the other models share of a mixed total, and works without total_cost_usd', () => {
    expect(cumulativeCostUsd(0.7, { 'claude-haiku-5-5': haiku, 'claude-sonnet-5-5': sonnet })).toBeCloseTo(0.2 + haikuReal, 10);
    expect(cumulativeCostUsd(undefined, { 'claude-haiku-5-5': haiku, 'claude-sonnet-5-5': sonnet })).toBeCloseTo(0.2 + haikuReal, 10);
  });

  it('leaves the CLI figure alone for every other model', () => {
    expect(cumulativeCostUsd(0.2, { 'claude-sonnet-5-5': sonnet })).toBe(0.2);
    expect(cumulativeCostUsd(0.3, {})).toBe(0.3);
    expect(cumulativeCostUsd(undefined, undefined)).toBe(0);
  });
});
