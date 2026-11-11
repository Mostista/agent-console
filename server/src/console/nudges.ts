import { neutralizeAgentText, type InboxItem } from '@console/shared';
import type { TeamEntry } from '../agent/subagent.js';
import { clip } from '../text.js';
import type { GuardReason } from './guard.js';

/**
 * Pure pieces of the self-driving loop (docs/autonomy-plan.md, T1): the wording of guard refusals and when they lift, the
 * queue of refused messages the console delivers itself once the guard lifts, and the `[console]` nudges that wake a parked
 * orchestrator (a silent worker, a worker that reported nothing, a question the user never answered). Nothing here touches
 * the store, the manager or a process: the service drives it with its clock.
 */

/** At most one nudge per cause (and subject) in this long. */
export const NUDGE_EVERY_MS = 10 * 60_000;
/** A worker still in the same turn after this long is "silent": its parent is told. */
export const SILENT_WORKER_MS = 10 * 60_000;
/** A `request` the user has not answered after this long: the asking agent is told to decide. */
export const STALE_REQUEST_MS = 10 * 60_000;

/** A worker mid-turn, as the manager reports it: when the task or follow-up it is on was sent and the tool calls since. */
export interface WorkerTurn {
  id: string;
  name: string;
  parentId: string;
  startedAt: number;
  toolCalls: number;
}

/** A `[console]` line the console writes to an agent on its own. */
export interface Nudge {
  /** `<cause>|<subject>`: at most one per key per NUDGE_EVERY_MS. */
  key: string;
  /** The agent it is written to. */
  to: string;
  text: string;
  /** Never repeated for the same key, however long the cause lasts. */
  once?: boolean;
}

/** Remembers what went out, so a lasting cause is mentioned once per NUDGE_EVERY_MS (or once ever). */
export class NudgeLog {
  private readonly sent = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** True, and records it, when nothing with this key went out in the last NUDGE_EVERY_MS (or ever, for `once`). */
  allow(key: string, once = false): boolean {
    const t = this.now();
    const last = this.sent.get(key);
    if (last !== undefined && (once || t - last < NUDGE_EVERY_MS)) return false;
    this.sent.set(key, t);
    return true;
  }
}

const oneLine = (s: string): string => neutralizeAgentText(s).replace(/\s+/g, ' ').trim();

/** "still working, 34 tool calls, 10 min": one nudge per worker that has been in its turn for SILENT_WORKER_MS or more. */
export function silentWorkerNudges(workers: readonly WorkerTurn[], now: number): Nudge[] {
  const out: Nudge[] = [];
  for (const w of workers) {
    const elapsed = now - w.startedAt;
    if (elapsed < SILENT_WORKER_MS) continue;
    const minutes = Math.floor(elapsed / 60_000);
    out.push({
      key: `silent|${w.id}`,
      to: w.parentId,
      text: `[console] ${oneLine(w.name)}: still working, ${w.toolCalls} tool call${w.toolCalls === 1 ? '' : 's'}, ${minutes} min. Carry on with other work, or send it a follow-up if it should have reported by now.`,
    });
  }
  return out;
}

/** A worker's turn ended with nothing to report: its parent is told what to do about it. */
export function noReportNudge(worker: { id: string; name: string; parentId: string }): Nudge {
  return {
    key: `noreport|${worker.id}`,
    to: worker.parentId,
    text: `[console] ${oneLine(worker.name)} ended its turn without a report. Send it a follow-up asking what it did and what is left, or check its chat.`,
  };
}

/**
 * "decide it yourself and continue unless it is irreversible": one nudge, once, per open question or approval (the `request`
 * tool or a chat-made card) that has waited STALE_REQUEST_MS for the user. `items` are the pending, non-blocking ones.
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
      once: true,
      text: `[console] your ${what} "${clip(oneLine(item.title), 80)}" has had no answer for ${Math.floor(age / 60_000)} min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.`,
    });
  }
  return out;
}

/** The line an orchestrator gets when its turn ends with the whole team idle and nothing open (docs/efficiency-plan.md, decision 4). */
export const IDLE_TEAM_TEXT = '[console] all workers have reported and nothing is open: retire the workers you no longer need and finish, or give them more work.';

/**
 * The idle-team nudge for an orchestrator whose turn just ended: it has workers, none of them is working, and `openItems` (board items
 * todo, doing or blocked) is zero. Null otherwise. The caller adds the guards that need the store (questions, finished, pending finish).
 */
export function idleTeamNudge(agentId: string, team: readonly TeamEntry[], openItems: number): Nudge | null {
  if (team.length === 0 || openItems > 0 || team.some((e) => e.state === 'working')) return null;
  return { key: `idleteam|${agentId}`, to: agentId, text: IDLE_TEAM_TEXT };
}

/** "14:32": a time of day in the server's local time, for "try again after 14:32". */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** What the sender reads when a guard refuses its message: the reason, when it lifts, and that the console delivers the message then. */
export function refusalReply(reason: GuardReason, recipientName: string, liftsAt: number, replaced: boolean): string {
  const to = oneLine(recipientName);
  const at = formatClock(liftsAt);
  const then = `The console will deliver this message after ${at}; do not resend it, carry on with your work.`;
  const tail = replaced ? ` (It replaces your earlier waiting message to ${to}.)` : '';
  if (reason === 'loop') return `blocked: you and ${to} have been going back and forth (3 round trips). ${then.replace(`after ${at}`, `after ${at}, or sooner if the user writes to either of you`)}${tail}`;
  if (reason === 'inbound') return `rate limited: ${to} has too many incoming messages right now. ${then}${tail}`;
  return `rate limited: you sent 6 messages to ${to} in 5 minutes. ${then}${tail}`;
}

/** The quiet inbox note the user sees for a refusal (title and detail). */
export function refusalNote(reason: GuardReason, senderName: string, recipientName: string, liftsAt: number): { title: string; detail: string } {
  const s = oneLine(senderName);
  const r = oneLine(recipientName);
  const at = formatClock(liftsAt);
  if (reason === 'loop') {
    return {
      title: `${s} and ${r} were going back and forth`,
      detail: `${s} and ${r} exchanged 3 round trips without you saying anything. Their messages are blocked until ${at}, or until you write to either of them; the last one is delivered then.`,
    };
  }
  if (reason === 'inbound') {
    return {
      title: `${r} was receiving too many messages`,
      detail: `${r} got 10 messages from other agents in 5 minutes (the last one from ${s}), which can mean a ring of agents answering each other. Further messages to ${r} are refused until ${at}; the last one is delivered then.`,
    };
  }
  return {
    title: `Messages from ${s} to ${r} were rate limited`,
    detail: `${s} tried to send more than 6 messages to ${r} in 5 minutes. It was told to wait until ${at}; the console delivers the last one then.`,
  };
}

/** "[console] your message to X was delivered now": the sender hears its refused message went through. */
export function deliveredNowNote(recipientName: string, text: string): string {
  return `[console] your message to ${oneLine(recipientName)} was delivered now ("${clip(oneLine(text), 60)}").`;
}

/** A message a guard refused, kept for one retry when the guard lifts. */
export interface RefusedMessage {
  from: string;
  to: string;
  text: string;
  reason: GuardReason;
  liftsAt: number;
}

/** One waiting message per sender and recipient; a newer one replaces it. */
export class RetryQueue {
  private readonly items = new Map<string, RefusedMessage>();

  /** Queues the message. True when it replaced one already waiting for the same recipient. */
  put(m: RefusedMessage): boolean {
    const key = `${m.from}>${m.to}`;
    const replaced = this.items.has(key);
    this.items.set(key, m);
    return replaced;
  }

  /** Removes and returns the messages whose guard has lifted: by time, or because `lifted` says so (the user wrote to a blocked pair). */
  takeDue(now: number, lifted: (m: RefusedMessage) => boolean = () => false): RefusedMessage[] {
    const due: RefusedMessage[] = [];
    for (const [key, m] of this.items) {
      if (m.liftsAt <= now || lifted(m)) {
        this.items.delete(key);
        due.push(m);
      }
    }
    return due;
  }

  get size(): number {
    return this.items.size;
  }
}

/** What the console writes to an orchestrator whose last two turns changed nothing (docs/cycle2-plan.md, T-C). */
export const STALL_NUDGE = '[console] stalled: restate facts, guesses and plan, then change the board';
/** What the console writes to an orchestrator that told the user a worker's piece is done while the worker is still working. */
export const CLAIM_NUDGE = (name: string): string => `[console] ${name} is still working: do not tell the user it is done`;

/** What the console writes to a top-level agent with no workers that ended a working turn without calling finish (setting finishNudge). */
export const FINISH_NUDGE = '[console] your turn ended without finish: call finish if the request is done, otherwise say in one line what you are waiting for';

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

/** One orchestrator turn: did it change the board, any file, or the set of workers. */
export interface TurnChange {
  boardChanged: boolean;
  filesChanged: boolean;
  workersChanged: boolean;
}

/** True when the last TWO turns changed nothing at all. Fewer than two turns is never a stall. */
export function stallCheck(turns: readonly TurnChange[]): boolean {
  if (turns.length < 2) return false;
  return turns.slice(-2).every((t) => !t.boardChanged && !t.filesChanged && !t.workersChanged);
}

const CLAIM_WORDS = String.raw`(?:done|finished|complete|completed|ready|all set|it works|everything works|works now)`;
/** "not done", "isn't finished", "almost ready", "when it is done", "once done": the claim word is negated or conditional. */
const NEGATED = new RegExp(
  String.raw`\b(?:not|isn't|isnt|aren't|arent|never|almost|nearly|hardly|until|when|once|after|before|if|unless|as soon as)\b(?:\s+\w+){0,2}?\s+${CLAIM_WORDS}\b`,
  'i',
);
/** A sentence that makes a claim: the claim word is the predicate ("is done", "are finished", "it works", "all done", or it starts the sentence). */
const CLAIM = new RegExp(
  String.raw`(?:\b(?:is|are|was|were|now|all|have|has|been|it's|that's|they're|i'm|we're|i am|we are)\s+(?:now\s+|all\s+|been\s+)?${CLAIM_WORDS}\b|\bit works\b|^\W*${CLAIM_WORDS}\b)`,
  'i',
);

/**
 * "I'm still waiting on the logic worker", "waiting for `client` to report": the message itself says that work is outstanding, so a
 * "Markup is done." next to it is a progress report, not a claim that the request is done (34 false nudges in 130 runs, 2026-11-10).
 */
const STILL_WAITING = /\bwaiting (?:on|for)\b/i;

/** The sentences of `text` that claim completion: statements, not questions, not negated or conditional. */
function claimSentences(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.trim();
    if (s === '' || s.endsWith('?')) continue;
    if (NEGATED.test(s)) continue;
    if (CLAIM.test(s)) out.push(s);
  }
  return out;
}

/**
 * The name of a worker that is still working when `text` tells the user the work is done, else null. A claim is a statement (not a
 * question, not negated or conditional) using done / finished / complete / ready / "it works". With several workers still working it
 * returns the first whose name the claim mentions, else the first working worker in roster order.
 */
export function claimCheck(text: string, roster: ReadonlyArray<{ name: string; status: string }>): string | null {
  const working = roster.filter((w) => w.status === 'working');
  if (working.length === 0) return null;
  if (STILL_WAITING.test(text)) return null;
  const claims = claimSentences(text);
  if (claims.length === 0) return null;
  const lower = claims.join(' ').toLowerCase();
  const named = working.find((w) => w.name !== '' && lower.includes(w.name.toLowerCase()));
  return (named ?? working[0]!).name;
}
