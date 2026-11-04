/** The weekly cutoff as the UI shows it (docs/autonomy-plan.md T2). Pure, so the bar, the chip and the slider are unit-tested. */
import type { CutoffState, UsageSummary } from '@console/shared';
import { WEEKLY_CUTOFF_DEFAULT, WEEKLY_CUTOFF_MAX, WEEKLY_CUTOFF_MIN, cutoffPercent, formatCutoffDate, pastCutoff } from '@console/shared';

/** The "Week" cell of the usage bar. */
export interface WeekCell {
  /** Whole percent of the week used; null without data. */
  pct: number | null;
  /** Past the cutoff (or cut off): the fill and the percent turn red. */
  over: boolean;
  /** "resets Tue 10 Nov 14:00" while past the cutoff; empty otherwise. */
  reset: string;
  /** Tooltip of the track. */
  title: string;
}

export function weekCell(usage: UsageSummary | null | undefined, weeklyCutoff: number | undefined): WeekCell {
  const week = usage?.windows.sevenDay ?? null;
  const limit = weeklyCutoff ?? WEEKLY_CUTOFF_DEFAULT;
  if (!week) return { pct: null, over: false, reset: '', title: 'No usage data yet. It appears after the first agent run.' };
  const pct = cutoffPercent(week.utilization);
  const over = usage?.cutoff != null || pastCutoff(week, limit);
  const when = formatCutoffDate(usage?.cutoff?.resetsAt ?? week.resetsAt);
  const reset = over && when ? `resets ${when}` : '';
  const title = over
    ? `${pct}% of your weekly Max plan limit: past the ${cutoffPercent(limit)}% cutoff, so everything is stopped until it ${reset || 'resets'}`
    : `${pct}% of your weekly Max plan limit (everything stops at ${cutoffPercent(limit)}%)`;
  return { pct, over, reset, title };
}

/** The "cut off" chip in the header, or null while the console is not cut off. */
export function cutoffChip(cutoff: CutoffState | null | undefined): { text: string; title: string } | null {
  if (!cutoff) return null;
  const when = formatCutoffDate(cutoff.resetsAt);
  return {
    text: `cut off${when ? ` · resets ${when}` : ''}`,
    title: `Weekly cutoff: usage is at ${cutoffPercent(cutoff.utilization)}% of the week (the cutoff is ${cutoffPercent(cutoff.cutoff)}%). Every agent is stopped; starts, messages and spawns are refused, and messages agents send are held until the week resets${when ? ` ${when}` : ''}.`,
  };
}

// ---- the slider: whole percents between the setting's bounds ----

export const CUTOFF_PCT_MIN = cutoffPercent(WEEKLY_CUTOFF_MIN);
export const CUTOFF_PCT_MAX = cutoffPercent(WEEKLY_CUTOFF_MAX);
export const CUTOFF_PCT_DEFAULT = cutoffPercent(WEEKLY_CUTOFF_DEFAULT);

/** Whole percent 50..100 for the slider; the default when the setting is unknown. */
export function cutoffToPercent(cutoff: number | undefined): number {
  const pct = cutoff === undefined ? CUTOFF_PCT_DEFAULT : cutoffPercent(cutoff);
  return Math.min(CUTOFF_PCT_MAX, Math.max(CUTOFF_PCT_MIN, pct));
}

/** The setting (0.5..1) for a slider value; out-of-range values are clamped. */
export function percentToCutoff(pct: number): number {
  const p = Number.isFinite(pct) ? Math.round(pct) : CUTOFF_PCT_DEFAULT;
  return Math.min(CUTOFF_PCT_MAX, Math.max(CUTOFF_PCT_MIN, p)) / 100;
}

/** The slider's label: "Stop everything at 96% of the week". */
export function cutoffLabel(pct: number): string {
  return `Stop everything at ${pct}% of the week`;
}
