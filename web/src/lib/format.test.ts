import { describe, expect, it } from 'vitest';
import { formatClock, formatDuration, formatFiveHour, formatPercent, formatResetClock, formatTokens, pauseResultText, plural, shortModel, toolArgSummary } from './format';

describe('formatTokens', () => {
  it('formats small, k and M values the way the mockup does', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(842)).toBe('842');
    expect(formatTokens(9400)).toBe('9.4k');
    expect(formatTokens(12_400)).toBe('12.4k');
    expect(formatTokens(42_100)).toBe('42.1k');
    expect(formatTokens(100_000)).toBe('100k');
    expect(formatTokens(318_000)).toBe('318k');
    expect(formatTokens(50_000)).toBe('50k');
    expect(formatTokens(1_260_000)).toBe('1.26M');
    expect(formatTokens(25_000_000)).toBe('25M');
  });
  it('rolls over at the k/M boundary and tolerates bad input', () => {
    expect(formatTokens(999_700)).toBe('1M');
    expect(formatTokens(1000)).toBe('1k');
    expect(formatTokens(-5)).toBe('0');
    expect(formatTokens(Number.NaN)).toBe('0');
  });
});

describe('formatDuration', () => {
  it('formats ms, seconds, minutes and hours', () => {
    expect(formatDuration(200)).toBe('0.2s');
    expect(formatDuration(4_340)).toBe('4.3s');
    expect(formatDuration(12_400)).toBe('12s');
    expect(formatDuration(125_000)).toBe('2m 05s');
    expect(formatDuration(3_780_000)).toBe('1h 03m');
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(-1)).toBe('');
  });
});

describe('five-hour usage text', () => {
  const at = (h: number, m: number) => new Date(2026, 9, 30, h, m, 0);
  it('shows the reset as a local 24h clock time, from an ISO string or epoch seconds', () => {
    expect(formatResetClock(at(14, 0).toISOString())).toBe('resets 14:00');
    expect(formatResetClock(Math.floor(at(9, 5).getTime() / 1000))).toBe('resets 09:05');
    expect(formatResetClock(at(0, 7).getTime())).toBe('resets 00:07'); // epoch ms also works
  });
  it('is empty for missing or unparsable times', () => {
    expect(formatResetClock(null)).toBe('');
    expect(formatResetClock('')).toBe('');
    expect(formatResetClock('nope')).toBe('');
  });
  it('builds the whole cell: "5h 32% · resets 14:00"', () => {
    expect(formatFiveHour({ utilization: 0.32, resetsAt: at(14, 0).toISOString() })).toBe('5h 32% · resets 14:00');
    expect(formatFiveHour({ utilization: 0.324, resetsAt: Math.floor(at(23, 45).getTime() / 1000) })).toBe('5h 32% · resets 23:45');
    expect(formatFiveHour({ utilization: 1.2, resetsAt: null })).toBe('5h 100%');
    expect(formatFiveHour(null)).toBe('5h --');
  });
});

describe('time and names', () => {
  it('formats the local clock', () => {
    const d = new Date(2026, 9, 26, 14, 2, 5); // Monday, local time
    expect(formatClock(d.toISOString())).toBe('14:02');
    expect(formatClock('nope')).toBe('');
  });
  it('clamps percent', () => {
    expect(formatPercent(0.624)).toBe(62);
    expect(formatPercent(1.4)).toBe(100);
    expect(formatPercent(-1)).toBe(0);
  });
  it('shortens model ids', () => {
    expect(shortModel('claude-opus-5-5')).toBe('opus-5.5');
    expect(shortModel('claude-fable-5-1')).toBe('fable-5.1');
    expect(shortModel('claude-custom')).toBe('custom');
  });
  it('pluralises', () => {
    expect(plural(1, 'agent')).toBe('1 agent');
    expect(plural(0, 'agent')).toBe('0 agents');
  });
});

describe('toolArgSummary', () => {
  it('summarises common tools', () => {
    expect(toolArgSummary('Bash', { command: 'node -v\necho hi' })).toBe('node -v');
    expect(toolArgSummary('Read', { file_path: 'src/a.ts' })).toBe('src/a.ts');
    expect(toolArgSummary('Grep', { pattern: 'CREATE TABLE', path: 'db/' })).toBe('CREATE TABLE · db/');
    expect(toolArgSummary('Glob', { pattern: '**/*.sql' })).toBe('**/*.sql');
  });
  it('falls back to the first string or JSON', () => {
    expect(toolArgSummary('Custom', { q: 'hello' })).toBe('hello');
    expect(toolArgSummary('Custom', { n: 3 })).toBe('{"n":3}');
    expect(toolArgSummary('Custom', {})).toBe('');
  });
});

describe('pauseResultText', () => {
  it('names the count, or says there was nothing to pause', () => {
    expect(pauseResultText(3)).toBe('Stopped 3 agents');
    expect(pauseResultText(1)).toBe('Stopped 1 agent');
    expect(pauseResultText(0)).toBe('Nothing to pause');
  });
});
