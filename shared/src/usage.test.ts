import { describe, expect, it } from 'vitest';
import { cutoffLifts, cutoffPercent, cutoffRefusal, formatCutoffDate, pastCutoff, type CutoffState } from './usage.js';

const T0 = Date.parse('2026-11-04T12:00:00Z');
const RESET = new Date(T0 + 3 * 86_400_000).toISOString();

describe('weekly cutoff rules', () => {
  it('pastCutoff: at or above the cutoff, never without a window', () => {
    expect(pastCutoff({ utilization: 0.97, resetsAt: RESET }, 0.96)).toBe(true);
    expect(pastCutoff({ utilization: 0.96, resetsAt: RESET }, 0.96)).toBe(true);
    expect(pastCutoff({ utilization: 0.959, resetsAt: RESET }, 0.96)).toBe(false);
    expect(pastCutoff(null, 0.96)).toBe(false);
    expect(pastCutoff({ utilization: Number.NaN, resetsAt: RESET }, 0.96)).toBe(false);
  });

  it('cutoffLifts: a later window below the cutoff, or a reset time that has passed', () => {
    const state: CutoffState = { utilization: 0.97, cutoff: 0.96, resetsAt: RESET, since: new Date(T0).toISOString() };
    expect(cutoffLifts(state, { utilization: 0.97, resetsAt: RESET }, 0.96, T0)).toBe(false);
    expect(cutoffLifts(state, null, 0.96, T0)).toBe(false);
    expect(cutoffLifts(state, { utilization: 0.2, resetsAt: RESET }, 0.96, T0)).toBe(true); // the window reset early
    expect(cutoffLifts(state, { utilization: 0.97, resetsAt: RESET }, 0.99, T0)).toBe(true); // the cutoff was raised
    expect(cutoffLifts(state, null, 0.96, Date.parse(RESET))).toBe(true); // resetsAt passed, no new event
    expect(cutoffLifts(state, { utilization: 0.97, resetsAt: RESET }, 0.96, Date.parse(RESET) + 1)).toBe(true);
  });

  it('formats the refusal with the percent and the local reset date', () => {
    const d = new Date(2026, 10, 10, 14, 0, 0); // Tue 10 Nov 2026, local time
    expect(formatCutoffDate(d.toISOString())).toBe('Tue 10 Nov 14:00');
    expect(formatCutoffDate('nope')).toBe('');
    expect(formatCutoffDate(null)).toBe('');
    expect(cutoffRefusal(0.971, d.toISOString())).toBe('weekly cutoff: usage is at 97%, resets Tue 10 Nov 14:00');
    expect(cutoffRefusal(0.97, 'nope')).toBe('weekly cutoff: usage is at 97%');
    expect(cutoffPercent(1.4)).toBe(100);
    expect(cutoffPercent(Number.NaN)).toBe(0);
  });
});
