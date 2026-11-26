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
  /**
   * Claude cannot be used right now (a usage limit, the CLI is signed out, or the API cannot be reached): nothing starts, messages
   * and spawns are stored and wait, and the agents it interrupted continue when it lifts. Null otherwise.
   */
  limit: UsageLimit | null;
  /** The user paused the whole team (Pause all); only Resume all ends it. */
  teamPaused: boolean;
  /**
   * The server restarted while these agents were mid-turn: the console continues them at `at` (ISO), unless the team is paused
   * first. `agents` are agent ids. Null when nothing waits for that.
   */
  resumeAfterRestart: { at: string; agents: string[] } | null;
}

// ---- usage limits and the weekly cutoff ----

/** Default for the `weeklyCutoff` setting: the console stops everything when the weekly window reaches this fraction. */
export const WEEKLY_CUTOFF_DEFAULT = 0.96;
export const WEEKLY_CUTOFF_MIN = 0.5;
export const WEEKLY_CUTOFF_MAX = 1;

/** The kinds of UsageLimit that are no usage limit at all: Claude is out of reach until something outside the console changes. */
export const OUTAGE_KINDS = ['signed_out', 'offline'] as const;
export type OutageKind = (typeof OUTAGE_KINDS)[number];
export const isOutage = (limit: Pick<UsageLimit, 'kind'> | null | undefined): boolean => limit != null && (OUTAGE_KINDS as readonly string[]).includes(limit.kind);

/**
 * Why Claude cannot be used right now, and what the console is waiting for.
 * - 'weekly_cutoff': the weekly window reached the user's cutoff setting. 'five_hour' / 'weekly': the plan refused a request.
 *   These lift at `resetsAt`.
 * - 'signed_out': the Claude CLI on this machine is not signed in. Only the user can fix it (`claude auth login` in a terminal);
 *   the console checks the sign-in by itself and continues when it is back.
 * - 'offline': the API could not be reached (no internet, DNS). The console checks the connection by itself and continues.
 *   For these two `resetsAt` is when the console checks next, and `POST /api/usage/retry` (a user route, answers
 *   `{ usage: UsageSummary }`) ends the wait at once so the agents try for real.
 */
export interface UsageLimit {
  kind: 'weekly_cutoff' | 'five_hour' | 'weekly' | 'signed_out' | 'offline';
  /** When the console tries again, or checks again (ISO). */
  resetsAt: string;
  since: string;
  /** For signed_out and offline: the CLI's own words, one line. */
  detail?: string;
  /** For weekly_cutoff: the window's utilization and the setting it reached. */
  utilization?: number;
  cutoff?: number;
}

/** True when the window's utilization has reached the cutoff. */
export function pastCutoff(window: UsageWindow | null | undefined, cutoff: number): boolean {
  return window != null && Number.isFinite(window.utilization) && window.utilization >= cutoff;
}

/**
 * True when a cutoff that is on should end: the latest weekly window reads below the cutoff (a later event, or the cutoff
 * was raised), or the window's reset time has passed.
 */
export function cutoffLifts(state: { resetsAt: string }, window: UsageWindow | null | undefined, cutoff: number, nowMs: number): boolean {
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
