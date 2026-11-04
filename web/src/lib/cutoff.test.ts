import { describe, expect, it } from 'vitest';
import type { CutoffState, UsageSummary } from '@console/shared';
import { formatCutoffDate } from '@console/shared';
import { CUTOFF_PCT_DEFAULT, CUTOFF_PCT_MAX, CUTOFF_PCT_MIN, cutoffChip, cutoffLabel, cutoffToPercent, percentToCutoff, weekCell } from './cutoff';

const RESET = new Date(2026, 10, 10, 14, 0, 0).toISOString(); // Tue 10 Nov 14:00 local
const RESET_TEXT = formatCutoffDate(RESET);

const usage = (seven: number | null, cutoff: CutoffState | null = null): UsageSummary => ({
  pastHourTokens: 0,
  windows: { fiveHour: null, sevenDay: seven === null ? null : { utilization: seven, resetsAt: RESET }, updatedAt: RESET },
  perAgent: [],
  cutoff,
});

describe('usage bar: the Week cell', () => {
  it('is plain and shows no reset time under the cutoff', () => {
    expect(weekCell(usage(0.62), 0.96)).toEqual({ pct: 62, over: false, reset: '', title: '62% of your weekly Max plan limit (everything stops at 96%)' });
    expect(weekCell(usage(0.95), 0.96).over).toBe(false);
  });

  it('turns red past the cutoff and shows the reset time, also when the server has not cut off yet', () => {
    const cell = weekCell(usage(0.97), 0.96);
    expect(cell).toMatchObject({ pct: 97, over: true, reset: `resets ${RESET_TEXT}` });
    expect(cell.title).toBe(`97% of your weekly Max plan limit: past the 96% cutoff, so everything is stopped until it resets ${RESET_TEXT}`);
    expect(weekCell(usage(0.96), 0.96).over).toBe(true); // at the cutoff counts
  });

  it('is red while the console is cut off, using the cutoff\'s reset time', () => {
    const later = new Date(2026, 10, 12, 9, 30, 0).toISOString();
    const cell = weekCell(usage(0.97, { utilization: 0.97, cutoff: 0.96, resetsAt: later, since: RESET }), 0.99);
    expect(cell.over).toBe(true);
    expect(cell.reset).toBe(`resets ${formatCutoffDate(later)}`);
  });

  it('uses the default cutoff when the settings have not loaded, and handles no data', () => {
    expect(weekCell(usage(0.97), undefined).over).toBe(true);
    expect(weekCell(usage(0.9), undefined).over).toBe(false);
    expect(weekCell(usage(null), 0.96)).toEqual({ pct: null, over: false, reset: '', title: 'No usage data yet. It appears after the first agent run.' });
    expect(weekCell(null, 0.96).pct).toBeNull();
  });
});

describe('header: the "cut off" chip', () => {
  it('is absent while not cut off', () => {
    expect(cutoffChip(null)).toBeNull();
    expect(cutoffChip(undefined)).toBeNull();
  });

  it('names the reset time and explains itself in the tooltip', () => {
    const chip = cutoffChip({ utilization: 0.971, cutoff: 0.96, resetsAt: RESET, since: RESET })!;
    expect(chip.text).toBe(`cut off · resets ${RESET_TEXT}`);
    expect(chip.title).toBe(
      `Weekly cutoff: usage is at 97% of the week (the cutoff is 96%). Every agent is stopped; starts, messages and spawns are refused, and messages agents send are held until the week resets ${RESET_TEXT}.`,
    );
    expect(cutoffChip({ utilization: 0.97, cutoff: 0.96, resetsAt: 'nope', since: RESET })!.text).toBe('cut off');
  });
});

describe('the cutoff slider', () => {
  it('maps the setting to whole percents within 50..100 and back', () => {
    expect([CUTOFF_PCT_MIN, CUTOFF_PCT_DEFAULT, CUTOFF_PCT_MAX]).toEqual([50, 96, 100]);
    expect(cutoffToPercent(0.96)).toBe(96);
    expect(cutoffToPercent(undefined)).toBe(96);
    expect(cutoffToPercent(0.2)).toBe(50);
    expect(cutoffToPercent(1.5)).toBe(100);
    expect(percentToCutoff(90)).toBe(0.9);
    expect(percentToCutoff(30)).toBe(0.5);
    expect(percentToCutoff(101)).toBe(1);
    expect(percentToCutoff(Number.NaN)).toBe(0.96);
  });

  it('labels itself "Stop everything at N% of the week"', () => {
    expect(cutoffLabel(96)).toBe('Stop everything at 96% of the week');
  });
});
