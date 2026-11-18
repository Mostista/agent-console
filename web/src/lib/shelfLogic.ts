/** Pure helpers for the Completed shelf and its report popover. */
import type { AgentSummary, FinishedInfo } from '@console/shared';
import { formatClock, formatTokens } from './format';

/** An agent on the Completed shelf (finished and not yet removed). */
export const isFinished = (a: AgentSummary | undefined): a is AgentSummary & { finished: FinishedInfo } => a?.finished != null;

/** Finished agents, the one that finished last first. */
export function finishedAgents(agents: Record<string, AgentSummary>, order: readonly string[]): Array<AgentSummary & { finished: FinishedInfo }> {
  return order
    .map((id) => agents[id])
    .filter(isFinished)
    .sort((a, b) => Date.parse(b.finished.at) - Date.parse(a.finished.at));
}

/** "<1 min", "42 min", "1 h 05 min". */
export function formatSpan(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const min = Math.round(ms / 60_000);
  if (min < 1) return '<1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')} min`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14:32" for today, "30 Oct 14:32" for another day. `now` is a parameter so tests do not depend on the clock. */
export function finishClock(iso: string, now: Date = new Date()): string {
  const clock = formatClock(iso);
  if (clock === '') return '';
  const d = new Date(Date.parse(iso));
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return same ? clock : `${d.getDate()} ${MONTHS[d.getMonth()]} ${clock}`;
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When something finished, in one format: "just now", "12 min ago", "3 h ago", "yesterday", then a date ("30 Oct", with the year when it is not this one). */
export function finishWhen(iso: string, now: Date = new Date()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const diff = now.getTime() - t;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (sameDay(d, now)) return `${Math.floor(diff / 3_600_000)} h ago`;
  const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, prev)) return 'yesterday';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}

/** The full date and time for a tooltip: "31 Oct 2026, 01:47". */
export function finishFull(iso: string): string {
  const clock = formatClock(iso);
  if (clock === '') return '';
  const d = new Date(Date.parse(iso));
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${clock}`;
}

/** Shelf item meta: "12 min ago · 180k tok". The same relative wording for every card (the full date and time is the tooltip, see finishFull). */
export function shelfMeta(info: FinishedInfo, now: Date = new Date()): string {
  return [finishWhen(info.at, now), `${formatTokens(info.tokens)} tok`].filter(Boolean).join(' · ');
}

/**
 * Who retired a finished worker: the name of the agent that spawned it (its parent finished and shelved it), "a removed agent" when that parent is gone
 * (the completion report's first "worked with" entry still carries the name). Null for an agent the user created: it was finished, not retired.
 */
export function retiredBy(agent: AgentSummary & { finished: FinishedInfo }, agents: Record<string, AgentSummary>): string | null {
  const parentId = agent.config.spawnedBy;
  if (!parentId) return null;
  const parent = agents[parentId];
  return parent?.config.name ?? agent.finished.report.workedWith[0]?.name ?? 'a removed agent';
}

/** Shelf card meta: "retired by <parent>" for a worker (see retiredBy), otherwise the usual finish meta. */
export function shelfCardMeta(info: FinishedInfo, by: string | null, now: Date = new Date()): string {
  return by === null ? shelfMeta(info, now) : `retired by ${by}`;
}

/** Report header meta: "finished 14:32 · 42 min · 180k tok". */
export function reportMeta(info: FinishedInfo, now?: Date): string {
  const clock = finishClock(info.at, now);
  return [clock ? `finished ${clock}` : 'finished', formatSpan(info.durationMs), `${formatTokens(info.tokens)} tok`].filter(Boolean).join(' · ');
}

/** Delivery card meta: "14:32 · 4 min · 847k tok" (the round's time and tokens). */
export function deliveryMeta(info: FinishedInfo, now?: Date): string {
  return [finishClock(info.at, now), formatSpan(info.durationMs), `${formatTokens(info.tokens)} tok`].filter(Boolean).join(' · ');
}

/** "Completed · 3". */
export const shelfTitle = (n: number): string => `Completed · ${n}`;

/** A working agent has to be stopped first, so finishing it asks. Idle (and errored, stopped) agents finish at once. */
export function finishNeedsConfirm(a: AgentSummary): boolean {
  return a.status.state === 'working' || a.status.state === 'starting';
}

/** Confirm text for the removal of every finished agent. */
export function removeAllText(n: number): string {
  return `Remove ${n} finished ${n === 1 ? 'agent' : 'agents'}? Their history stays saved.`;
}

/** Keeps a popover of `width` inside [min, max] horizontally, preferring to start at `want`. */
export function clampLeft(want: number, width: number, min: number, max: number): number {
  return Math.max(min, Math.min(want, max - width));
}
