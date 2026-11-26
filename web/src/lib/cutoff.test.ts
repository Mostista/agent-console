import { describe, expect, it } from 'vitest';
import type { UsageLimit, UsageSummary } from '@console/shared';
import { formatCutoffDate } from '@console/shared';
import { CUTOFF_PCT_DEFAULT, CUTOFF_PCT_MAX, CUTOFF_PCT_MIN, cutoffLabel, cutoffToPercent, dayClock, limitText, outageTitle, percentToCutoff, resumeClock, teamStatus, weekCell } from './cutoff';

const RESET = new Date(2026, 10, 10, 14, 0, 0).toISOString(); // Tue 10 Nov 14:00 local
const RESET_TEXT = formatCutoffDate(RESET);
const SAME_DAY = new Date(2026, 10, 10, 9, 15, 0).getTime();
const DAY_BEFORE = new Date(2026, 10, 9, 23, 0, 0).getTime();

const usage = (seven: number | null, extra: Partial<UsageSummary> = {}): UsageSummary => ({
  pastHourTokens: 0,
  windows: { fiveHour: null, sevenDay: seven === null ? null : { utilization: seven, resetsAt: RESET }, updatedAt: RESET },
  perAgent: [],
  limit: null,
  teamPaused: false,
  resumeAfterRestart: null,
  ...extra,
});
const limit = (kind: UsageLimit['kind'], extra: Partial<UsageLimit> = {}): UsageLimit => ({ kind, resetsAt: RESET, since: RESET, ...extra });

describe('reset times', () => {
  it('reads HH:MM today and adds the date on another day', () => {
    expect(resumeClock(RESET, SAME_DAY)).toBe('14:00');
    expect(resumeClock(RESET, DAY_BEFORE)).toBe(RESET_TEXT);
    expect(resumeClock('nope', SAME_DAY)).toBe('');
    expect(resumeClock(null, SAME_DAY)).toBe('');
  });
  it('day and clock for the weekly limits', () => {
    expect(dayClock(RESET)).toBe('Tue 14:00');
    expect(dayClock('nope')).toBe('');
  });
});

describe('usage bar: what the team waits for', () => {
  it('names each kind of limit with its reset time', () => {
    expect(limitText(limit('five_hour'), SAME_DAY)).toBe('Usage limit reached · resumes 14:00');
    expect(limitText(limit('five_hour'), DAY_BEFORE)).toBe(`Usage limit reached · resumes ${RESET_TEXT}`);
    expect(limitText(limit('weekly'), SAME_DAY)).toBe('Weekly limit reached · resumes Tue 14:00');
    expect(limitText(limit('weekly_cutoff', { utilization: 0.962, cutoff: 0.96 }), SAME_DAY)).toBe('Weekly cutoff reached (96%) · resumes Tue 14:00');
    expect(limitText(limit('five_hour', { resetsAt: 'nope' }), SAME_DAY)).toBe('Usage limit reached');
  });

  it('nothing to say: empty text and Pause all', () => {
    expect(teamStatus(usage(0.1), SAME_DAY)).toEqual({ text: '', amber: false, button: 'pause' });
    expect(teamStatus(null, SAME_DAY)).toEqual({ text: '', amber: false, button: 'pause' });
  });

  it('a limit is amber, and the button stays Pause all unless the team is paused', () => {
    expect(teamStatus(usage(0.1, { limit: limit('five_hour') }), SAME_DAY)).toEqual({ text: 'Usage limit reached · resumes 14:00', amber: true, button: 'pause' });
    expect(teamStatus(usage(0.1, { limit: limit('five_hour'), teamPaused: true }), SAME_DAY)).toMatchObject({ amber: true, button: 'resume' });
  });

  it('counts down to continuing the interrupted agents and offers Keep paused', () => {
    const at = new Date(SAME_DAY + 12_400).toISOString();
    expect(teamStatus(usage(0.1, { resumeAfterRestart: { at, agents: ['a', 'b'] } }), SAME_DAY)).toEqual({ text: 'Continuing 2 interrupted agents in 13s', amber: false, button: 'keep' });
    expect(teamStatus(usage(0.1, { resumeAfterRestart: { at, agents: ['a'] } }), SAME_DAY + 60_000).text).toBe('Continuing 1 interrupted agent in 0s');
  });

  it('a paused team reads Team paused with Resume all', () => {
    expect(teamStatus(usage(0.1, { teamPaused: true }), SAME_DAY)).toEqual({ text: 'Team paused', amber: false, button: 'resume' });
  });

  it('names a sign-out and a lost connection, never as a usage limit', () => {
    expect(limitText(limit('signed_out'), SAME_DAY)).toBe('Claude is signed out');
    expect(limitText(limit('offline'), SAME_DAY)).toBe("Can't reach Claude · checking every 30 s");
  });

  it('signed out: amber, the fix visible with the command apart, Try now, and the CLI words on hover', () => {
    const detail = 'Failed to authenticate: OAuth session expired and could not be refreshed';
    expect(teamStatus(usage(0.1, { limit: limit('signed_out', { detail }) }), SAME_DAY)).toEqual({
      text: 'Claude is signed out',
      amber: true,
      button: 'pause',
      fix: { before: 'Run ', command: 'claude auth login', after: ' in a terminal' },
      retry: true,
      title: `${detail}\nEverything waits; the console continues by itself when it is back.`,
    });
  });

  it('offline: not amber, no fix, Try now; the hover has only the wait line without a detail', () => {
    expect(teamStatus(usage(0.1, { limit: limit('offline') }), SAME_DAY)).toEqual({
      text: "Can't reach Claude · checking every 30 s",
      amber: false,
      button: 'pause',
      retry: true,
      title: 'Everything waits; the console continues by itself when it is back.',
    });
    expect(teamStatus(usage(0.1, { limit: limit('offline'), teamPaused: true }), SAME_DAY)).toMatchObject({ button: 'resume', retry: true });
  });

  it('outageTitle keeps only the first line of the detail', () => {
    expect(outageTitle(limit('offline', { detail: 'getaddrinfo ENOTFOUND api.anthropic.com\nat stack' }))).toBe(
      'getaddrinfo ENOTFOUND api.anthropic.com\nEverything waits; the console continues by itself when it is back.',
    );
  });

  it('a usage limit offers no Try now and no fix', () => {
    const s = teamStatus(usage(0.1, { limit: limit('weekly') }), SAME_DAY);
    expect(s.retry).toBeUndefined();
    expect(s.fix).toBeUndefined();
  });
});

describe('usage bar: the Week cell', () => {
  it('is plain and shows no reset time under the cutoff', () => {
    expect(weekCell(usage(0.62), 0.96)).toEqual({ pct: 62, over: false, reset: '', title: '62% of your weekly Max plan limit (everything stops at 96%)' });
    expect(weekCell(usage(0.95), 0.96).over).toBe(false);
  });

  it('turns red past the cutoff and shows the reset time, also before the server reports the limit', () => {
    const cell = weekCell(usage(0.97), 0.96);
    expect(cell).toMatchObject({ pct: 97, over: true, reset: `resets ${RESET_TEXT}` });
    expect(cell.title).toBe(`97% of your weekly Max plan limit: past the 96% cutoff, so nothing starts until it resets ${RESET_TEXT}`);
    expect(weekCell(usage(0.96), 0.96).over).toBe(true); // at the cutoff counts
  });

  it('is red while a weekly limit is in force, using its reset time; a five-hour limit does not turn it red', () => {
    const later = new Date(2026, 10, 12, 9, 30, 0).toISOString();
    const cell = weekCell(usage(0.97, { limit: limit('weekly_cutoff', { resetsAt: later, utilization: 0.97, cutoff: 0.96 }) }), 0.99);
    expect(cell.over).toBe(true);
    expect(cell.reset).toBe(`resets ${formatCutoffDate(later)}`);
    expect(weekCell(usage(0.5, { limit: limit('weekly') }), 0.96).over).toBe(true);
    expect(weekCell(usage(0.5, { limit: limit('five_hour') }), 0.96).over).toBe(false);
  });

  it('a sign-out or a lost connection does not turn the week red', () => {
    expect(weekCell(usage(0.5, { limit: limit('signed_out') }), 0.96)).toMatchObject({ over: false, reset: '' });
    expect(weekCell(usage(0.5, { limit: limit('offline') }), 0.96)).toMatchObject({ over: false, reset: '' });
  });

  it('uses the default cutoff when the settings have not loaded, and handles no data', () => {
    expect(weekCell(usage(0.97), undefined).over).toBe(true);
    expect(weekCell(usage(0.9), undefined).over).toBe(false);
    expect(weekCell(usage(null), 0.96)).toEqual({ pct: null, over: false, reset: '', title: 'No usage data yet. It appears after the first agent run.' });
    expect(weekCell(null, 0.96).pct).toBeNull();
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

  it('labels itself "Hold all work at N% of the week"', () => {
    expect(cutoffLabel(96)).toBe('Hold all work at 96% of the week');
  });
});
