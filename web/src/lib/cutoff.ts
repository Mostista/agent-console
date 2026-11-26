/** Usage limits and the weekly cutoff as the UI shows them. Pure, so the usage bar, the status lines and the slider are unit-tested. */
import type { UsageLimit, UsageSummary } from '@console/shared';
import { WEEKLY_CUTOFF_DEFAULT, WEEKLY_CUTOFF_MAX, WEEKLY_CUTOFF_MIN, cutoffPercent, formatCutoffDate, isOutage, pastCutoff } from '@console/shared';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A reset time as "14:00" when it is today (local time), else with the date: "Tue 10 Nov 14:00". Empty when unparsable. */
export function resumeClock(iso: string | null | undefined, now: number = Date.now()): string {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : formatCutoffDate(iso);
}

/** A reset time as day and clock: "Tue 14:00". Empty when unparsable. */
export function dayClock(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  return `${DAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** How often the server checks the connection while Claude cannot be reached (it says so in `resetsAt`; the bar names the rhythm). */
export const OFFLINE_CHECK_TEXT = 'checking every 30 s';

/** The hover text's second line for an outage: what the console does meanwhile. */
export const OUTAGE_WAIT_TEXT = 'Everything waits; the console continues by itself when it is back.';

/** The usage bar's line for a limit in force: "Usage limit reached · resumes 14:00" and so on. */
export function limitText(limit: UsageLimit, now: number = Date.now()): string {
  switch (limit.kind) {
    case 'signed_out':
      return 'Claude is signed out';
    case 'offline':
      return `Can't reach Claude · ${OFFLINE_CHECK_TEXT}`;
    case 'five_hour': {
      const when = resumeClock(limit.resetsAt, now);
      return `Usage limit reached${when ? ` · resumes ${when}` : ''}`;
    }
    case 'weekly': {
      const when = dayClock(limit.resetsAt);
      return `Weekly limit reached${when ? ` · resumes ${when}` : ''}`;
    }
    case 'weekly_cutoff': {
      const when = dayClock(limit.resetsAt);
      const pct = limit.utilization === undefined ? '' : ` (${cutoffPercent(limit.utilization)}%)`;
      return `Weekly cutoff reached${pct}${when ? ` · resumes ${when}` : ''}`;
    }
  }
}

/** What the usage bar says the team is waiting for, and which team button sits next to it. */
export interface TeamStatus {
  /** Empty when nothing is waited for. */
  text: string;
  /** Amber: a usage limit or a sign-out (things that need the user), never a lost connection. */
  amber: boolean;
  /** pause: "Pause all"; resume: "Resume all"; keep: "Keep paused" (pauses the team before the restart grace ends). */
  button: 'pause' | 'resume' | 'keep';
  /** Signed out: what the user does, shown after the text without hovering; `command` is set in the mono font. */
  fix?: { before: string; command: string; after: string };
  /** An outage (signed out, offline): the bar offers "Try now" (POST /api/usage/retry). */
  retry?: true;
  /** Hover text of the status, when it needs explaining. */
  title?: string;
}

/** The fix for a sign-out: "Run claude auth login in a terminal". */
export const SIGN_IN_FIX = { before: 'Run ', command: 'claude auth login', after: ' in a terminal' } as const;

/** The hover text of an outage: the CLI's own words (when there are any), then what the console does meanwhile. */
export function outageTitle(limit: UsageLimit): string {
  const detail = (limit.detail ?? '').split(/\r?\n/, 1)[0]?.trim() ?? '';
  return detail ? `${detail}\n${OUTAGE_WAIT_TEXT}` : OUTAGE_WAIT_TEXT;
}

export function teamStatus(usage: UsageSummary | null | undefined, now: number = Date.now()): TeamStatus {
  const button: TeamStatus['button'] = usage?.teamPaused ? 'resume' : usage?.resumeAfterRestart ? 'keep' : 'pause';
  if (!usage) return { text: '', amber: false, button };
  if (usage.limit) {
    const text = limitText(usage.limit, now);
    if (!isOutage(usage.limit)) return { text, amber: true, button };
    const signedOut = usage.limit.kind === 'signed_out';
    return { text, amber: signedOut, button, ...(signedOut ? { fix: { ...SIGN_IN_FIX } } : {}), retry: true, title: outageTitle(usage.limit) };
  }
  const restart = usage.resumeAfterRestart;
  if (restart && !usage.teamPaused) {
    const at = Date.parse(restart.at);
    const secs = Number.isNaN(at) ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
    const n = restart.agents.length;
    return { text: `Continuing ${n} interrupted ${n === 1 ? 'agent' : 'agents'} in ${secs}s`, amber: false, button };
  }
  if (usage.teamPaused) return { text: 'Team paused', amber: false, button };
  return { text: '', amber: false, button };
}

/** The "Week" cell of the usage bar. */
export interface WeekCell {
  /** Whole percent of the week used; null without data. */
  pct: number | null;
  /** Past the cutoff (or a weekly limit is in force): the fill and the percent turn red. */
  over: boolean;
  /** "resets Tue 10 Nov 14:00" while over; empty otherwise. */
  reset: string;
  /** Tooltip of the track. */
  title: string;
}

export function weekCell(usage: UsageSummary | null | undefined, weeklyCutoff: number | undefined): WeekCell {
  const week = usage?.windows.sevenDay ?? null;
  const limit = weeklyCutoff ?? WEEKLY_CUTOFF_DEFAULT;
  if (!week) return { pct: null, over: false, reset: '', title: 'No usage data yet. It appears after the first agent run.' };
  const pct = cutoffPercent(week.utilization);
  const kind = usage?.limit?.kind;
  const weekly = usage?.limit && (kind === 'weekly' || kind === 'weekly_cutoff') ? usage.limit : null;
  const over = weekly !== null || pastCutoff(week, limit);
  const when = formatCutoffDate(weekly?.resetsAt ?? week.resetsAt);
  const reset = over && when ? `resets ${when}` : '';
  const title = over
    ? `${pct}% of your weekly Max plan limit: past the ${cutoffPercent(limit)}% cutoff, so nothing starts until it ${reset || 'resets'}`
    : `${pct}% of your weekly Max plan limit (everything stops at ${cutoffPercent(limit)}%)`;
  return { pct, over, reset, title };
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

/** The slider's label: "Hold all work at 96% of the week". */
export function cutoffLabel(pct: number): string {
  return `Hold all work at ${pct}% of the week`;
}
