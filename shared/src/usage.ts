/** One Max-plan usage window from `rate_limit_event.rate_limit_info.unifiedWindows`. */
export interface UsageWindow {
  /** 0..1 */
  utilization: number;
  /** ISO timestamp. */
  resetsAt: string;
}

export interface UsageWindows {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  /** ISO timestamp of the latest rate_limit_event, or null if none has been seen. */
  updatedAt: string | null;
}

export interface AgentUsage {
  agentId: string;
  name: string;
  tokensUsedTotal: number;
  tokensThisGen: number;
  costUsd: number;
  /** input-side + output tokens of requests in the past hour. */
  pastHourTokens: number;
}

export interface UsageSummary {
  /** Sum over all agents of per-request (input + cache_creation + cache_read + output) in the past hour. */
  pastHourTokens: number;
  windows: UsageWindows;
  perAgent: AgentUsage[];
  /** The weekly cutoff is on (docs/autonomy-plan.md T2): every agent is stopped and starts, messages and spawns are refused. Null otherwise. */
  cutoff: CutoffState | null;
}

// ---- weekly cutoff (docs/autonomy-plan.md, T2) ----

/** Default for the `weeklyCutoff` setting: the console stops everything when the weekly window reaches this fraction. */
export const WEEKLY_CUTOFF_DEFAULT = 0.96;
export const WEEKLY_CUTOFF_MIN = 0.5;
export const WEEKLY_CUTOFF_MAX = 1;

/** The console is cut off: the weekly Max window reached the `weeklyCutoff` setting. */
export interface CutoffState {
  /** The weekly utilization as last reported (0..1). */
  utilization: number;
  /** The `weeklyCutoff` setting it is measured against (0..1). */
  cutoff: number;
  /** When the weekly window resets (ISO). The cutoff lifts then at the latest. */
  resetsAt: string;
  /** When the cutoff started (ISO). */
  since: string;
}

/** True when the window's utilization has reached the cutoff. */
export function pastCutoff(window: UsageWindow | null | undefined, cutoff: number): boolean {
  return window != null && Number.isFinite(window.utilization) && window.utilization >= cutoff;
}

/**
 * True when a cutoff that is on should end: the latest weekly window reads below the cutoff (a later event, or the cutoff
 * was raised), or the window's reset time has passed.
 */
export function cutoffLifts(state: CutoffState, window: UsageWindow | null | undefined, cutoff: number, nowMs: number): boolean {
  if (window && !pastCutoff(window, cutoff)) return true;
  const resetsAt = Date.parse(window?.resetsAt ?? state.resetsAt);
  return Number.isFinite(resetsAt) && resetsAt <= nowMs;
}

/** Utilization 0..1 as a whole percent, clamped to 0..100. */
export function cutoffPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.max(0, Math.min(100, Math.round(fraction * 100)));
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A reset time as a short local date: "Tue 10 Nov 14:00". Empty when the time is unknown or unparsable. */
export function formatCutoffDate(resetsAt: string | null | undefined): string {
  if (!resetsAt) return '';
  const t = Date.parse(resetsAt);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** What every refused start, message and spawn says while the cutoff is on: "weekly cutoff: usage is at 97%, resets Tue 10 Nov 14:00". */
export function cutoffRefusal(utilization: number, resetsAt: string): string {
  const when = formatCutoffDate(resetsAt);
  return `weekly cutoff: usage is at ${cutoffPercent(utilization)}%${when ? `, resets ${when}` : ''}`;
}
