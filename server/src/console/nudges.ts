import { neutralizeAgentText, type InboxItem } from '@console/shared';
import type { TeamEntry } from '../agent/worker.js';
import { RUNNING_TEAM_STATES } from '../agent/work-state.js';
import { clip } from '../text.js';
import type { GuardReason } from './guard.js';

/**
 * Pure pieces of the self-driving loop: the wording of guard refusals, and the `[console]` nudges that wake a parked orchestrator
 * (a worker that reported nothing, a question the user never answered). Nothing here touches the store, the manager or a process:
 * the service drives it with its clock.
 */

/** At most one nudge per cause (and subject) in this long. */
export const NUDGE_EVERY_MS = 10 * 60_000;
/** A `request` the user has not answered after this long: the asking agent is told to decide. */
export const STALE_REQUEST_MS = 10 * 60_000;

/** A `[console]` line the console writes to an agent on its own. */
export interface Nudge {
  /** `<cause>|<subject>`: at most one per key per NUDGE_EVERY_MS. */
  key: string;
  /** The agent it is written to. */
  to: string;
  text: string;
  /** The stale-question nudge: the inbox item it is about (it is sent once per item, recorded in the store). */
  itemId?: string;
}

/** Remembers what went out, so a lasting cause is mentioned once per NUDGE_EVERY_MS. */
export class NudgeLog {
  private readonly sent = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** True, and records it, when nothing with this key went out in the last NUDGE_EVERY_MS. */
  allow(key: string): boolean {
    const t = this.now();
    const last = this.sent.get(key);
    if (last !== undefined && t - last < NUDGE_EVERY_MS) return false;
    this.sent.set(key, t);
    return true;
  }
}

const oneLine = (s: string): string => neutralizeAgentText(s).replace(/\s+/g, ' ').trim();

/** A worker's turn ended with nothing to report: its parent is told what to do about it. */
export function noReportNudge(worker: { id: string; name: string; parentId: string }): Nudge {
  return {
    key: `noreport|${worker.id}`,
    to: worker.parentId,
    text: `[console] ${oneLine(worker.name)} ended its turn without a report. Send it a follow-up asking what it did and what is left, or check its chat.`,
  };
}

/** A worker asked its parent a question with `request` and nothing answered it: the parent is reminded (key `asking|<workerId>`). */
export function askingNudge(worker: { id: string; name: string; parentId: string; title: string | null }): Nudge {
  const question = worker.title === null ? 'its question' : `its question "${clip(oneLine(worker.title), 80)}"`;
  return {
    key: `asking|${worker.id}`,
    to: worker.parentId,
    text: `[console] ${oneLine(worker.name)} is waiting for your answer to ${question}: answer it with message.`,
  };
}

/** A worker that has asked its parent this long ago, with the parent not mid-turn, gets its parent reminded from the tick. */
export const ASKING_WAIT_MS = 10 * 60_000;

/**
 * "decide it yourself and continue unless it is irreversible": one nudge per open question or approval (the `request` tool or a
 * chat-made card) that has waited STALE_REQUEST_MS for the user. `items` are the pending ones whose nudge has not gone out yet (the
 * service records each one it sends, so it goes out once per item, restart or not).
 */
export function staleRequestNudges(items: readonly InboxItem[], now: number): Nudge[] {
  const out: Nudge[] = [];
  for (const item of items) {
    if (item.blocking || item.status !== 'pending' || (item.kind !== 'question' && item.kind !== 'approval')) continue;
    const age = now - Date.parse(item.createdAt);
    if (!(age >= STALE_REQUEST_MS)) continue;
    const what = item.kind === 'question' ? 'question' : 'request';
    out.push({
      key: `stale|${item.id}`,
      to: item.agentId,
      itemId: item.id,
      text: `[console] your ${what} "${clip(oneLine(item.title), 80)}" has had no answer for ${Math.floor(age / 60_000)} min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.`,
    });
  }
  return out;
}

/** The line an orchestrator gets when its turn ends with the whole team idle and nothing open */
export const IDLE_TEAM_TEXT = '[console] all workers have reported and nothing is open: check the result and deliver, or give a worker more work with message.';

/**
 * The idle-team nudge for an orchestrator whose turn just ended: it has workers, at least one of them has had a task (members the user
 * made that never got one do not count), none of them is working, and `openItems` (board items todo, doing or blocked) is zero. Null
 * otherwise. The caller adds the guards that need the store (questions, finished, a delivery owed).
 */
export function idleTeamNudge(agentId: string, team: readonly TeamEntry[], openItems: number): Nudge | null {
  if (openItems > 0 || !team.some((e) => e.state !== 'idle') || team.some((e) => RUNNING_TEAM_STATES.has(e.state))) return null;
  return { key: `idleteam|${agentId}`, to: agentId, text: IDLE_TEAM_TEXT };
}

/** "14:32": a time of day in the server's local time, for "try again after 14:32". */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * What the sender reads when a guard refuses its message: why, and when it may send it again. Nothing is kept: the message is
 * dropped, and whether it still matters later is the sender's call.
 */
export function refusalReply(reason: GuardReason, recipientName: string, liftsAt: number): string {
  const to = oneLine(recipientName);
  const why = reason === 'loop' ? `you and ${to} have been going back and forth (3 round trips)` : `you sent 6 messages to ${to} in 5 minutes`;
  return `refused: ${why}. Send it again after ${formatClock(liftsAt)} if it still matters.`;
}

/** The quiet inbox note the user sees for a refusal (title and detail). */
export function refusalNote(reason: GuardReason, senderName: string, recipientName: string, liftsAt: number): { title: string; detail: string } {
  const s = oneLine(senderName);
  const r = oneLine(recipientName);
  const at = formatClock(liftsAt);
  if (reason === 'loop') {
    return {
      title: `${s} and ${r} were going back and forth`,
      detail: `${s} and ${r} exchanged 3 round trips without you saying anything. Their messages are refused until ${at}, or until you write to either of them.`,
    };
  }
  return {
    title: `Messages from ${s} to ${r} were rate limited`,
    detail: `${s} tried to send more than 6 messages to ${r} in 5 minutes. Further messages are refused until ${at}.`,
  };
}

/** What the console writes to a top-level agent with no workers that ended a working turn without calling deliver while a delivery is owed */
export const DELIVER_NUDGE = '[console] your turn ended with work not delivered: call deliver when it is done and checked, otherwise say in one line what you are waiting for';

/** The facts of a turn that just ended, for `unfinishedCheck`. */
export interface EndedTurn {
  /** Tool calls the agent made in the turn (console tools not counted). */
  toolCalls: number;
  /** Its final message. */
  text: string;
  /** Workers of its own, in any state (the idle-team nudge covers an agent that has a team). */
  teamSize: number;
  /** Its questions and approvals still waiting for the user. */
  openRequests: number;
}

/** True when the turn did work (at least one tool call), the agent has no team, nothing waits for the user, and its last words are not a question. */
export function unfinishedCheck(t: EndedTurn): boolean {
  return t.toolCalls > 0 && t.teamSize === 0 && t.openRequests === 0 && !t.text.trim().endsWith('?');
}
