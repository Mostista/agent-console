/**
 * Threshold handoff (docs/autonomy-plan.md T4; docs/BUILD-PLAN.md §2.3; docs/research/handoff.md §5), the pure part.
 *
 * At a turn end with the context at or past the agent's handoff threshold, the manager asks the agent for a handoff note. At the
 * next turn end it takes the note written since the ask (or, for an agent without console tools, its reply), ends the session with
 * reason `handoff`, starts generation N+1 on a new session id (the board kept) and sends the note as that generation's first message.
 * The wording and the decisions live here so they can be tested without a process.
 */
import { activeItems, type Board } from '@console/shared';
import { neutralizeResultText } from './subagent.js';

/** What the note must cover, in the order the ask lists it. */
export const HANDOFF_NOTE_SECTIONS = 'goal, done, in progress, next steps, decisions, key files, how to verify';

/** Longest note carried into the next generation (the store keeps the whole text). */
export const MAX_HANDOFF_NOTE_CHARS = 20_000;

/** "82k" / "1.2k" / "640": tokens for a console line. */
export function formatContext(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k < 100 ? (Math.round(k * 10) / 10).toString() : String(Math.round(k))}k`;
}

/** What the manager knows about an agent at a turn end, as far as the handoff rules care. */
export interface HandoffCheck {
  contextTokens: number;
  handoffThreshold: number;
  /** The agent is on the Completed shelf (or its `finish` is being carried out). */
  finished: boolean;
  /** Driven over HTTP: no process, no session to hand off. */
  external: boolean;
  paused: boolean;
  /** A config-change restart is in flight: the next turn end decides. */
  restarting: boolean;
  /** The process is alive and still takes messages (a stop is not in progress). */
  processAccepting: boolean;
  /** This turn end closes the first turn of a generation that a handoff started: it never triggers the next handoff. */
  firstTurnAfterHandoff: boolean;
}

/** Everything that forbids a handoff ask or completion right now, or null when nothing does. */
export function handoffBlocker(c: HandoffCheck): string | null {
  if (c.external) return 'external agent';
  if (c.finished) return 'finished';
  if (c.paused) return 'paused';
  if (c.restarting) return 'restart in flight';
  if (!c.processAccepting) return 'process stopping';
  return null;
}

/**
 * True when the agent should be asked for its handoff note now: nothing blocks it, this is not the turn that consumed the previous
 * handoff's note, and the context is known and at or past the threshold.
 */
export function shouldAskHandoff(c: HandoffCheck): boolean {
  if (handoffBlocker(c) !== null) return false;
  if (c.firstTurnAfterHandoff) return false;
  return c.contextTokens > 0 && c.handoffThreshold > 0 && c.contextTokens >= c.handoffThreshold;
}

/**
 * The console line that asks for the note. Agents with console tools call `handoff_note`; workers (and plain control agents) have no
 * console tools and answer with the note as text.
 */
export function handoffAskText(o: { hasConsoleTools: boolean; contextTokens: number; threshold: number }): string {
  const why = `Your context is ${formatContext(o.contextTokens)} tokens, past the handoff point (${formatContext(o.threshold)}).`;
  const after = 'Then end your turn: the console starts you again on a fresh session with that note as your first message, your milestones kept.';
  if (o.hasConsoleTools) {
    return `[console] ${why} Call handoff_note now with one note covering: ${HANDOFF_NOTE_SECTIONS}. Do nothing else this turn. ${after}`;
  }
  return `[console] ${why} Reply with a handoff note as text covering: ${HANDOFF_NOTE_SECTIONS}. Nothing else in that reply, no tool calls. ${after}`;
}

/** The first message of generation `gen`: the agent reads its own note. The note is agent-written, so its console-like prefixes are escaped. */
export function handoffContinuationText(gen: number, note: string): string {
  const body = neutralizeResultText(note.trim());
  const clipped = body.length > MAX_HANDOFF_NOTE_CHARS ? `${body.slice(0, MAX_HANDOFF_NOTE_CHARS).trimEnd()}\n[cut: the note was longer]` : body;
  return `[console] You are continuing your own work after a context handoff (gen ${gen}). Your note:\n\n${clipped}`;
}

export interface PickedNote {
  text: string;
  /** 'note': written with `handoff_note` after the ask. 'reply': the agent's last message (workers answer in text). */
  source: 'note' | 'reply';
}

/**
 * Which text becomes the note: a `handoff_note` saved at or after the ask wins (an older note is stale: it was written for an earlier
 * handoff or on the agent's own initiative); otherwise the last assistant text of the turn; null when there is neither.
 * Timestamps are ISO strings, so a plain comparison orders them.
 */
export function pickHandoffNote(stored: { ts: string; text: string } | undefined, askedAt: string, lastReply: string | null): PickedNote | null {
  if (stored && stored.ts >= askedAt && stored.text.trim() !== '') return { text: stored.text.trim(), source: 'note' };
  const reply = lastReply?.trim() ?? '';
  return reply === '' ? null : { text: reply, source: 'reply' };
}

/** The note when the agent wrote none: the board it had (the only state the console holds; docs/looping-plan.md 3.5) and what to do about it. */
export function fallbackHandoffNote(board: Board | null): string {
  const lines = ['No handoff note was written before the handoff.'];
  const items = activeItems(board);
  if (items.length > 0) {
    lines.push('Board (kept):');
    items.forEach((item, i) => {
      const state = item.status === 'done' ? 'done' : item.status === 'doing' ? 'in progress' : item.status === 'blocked' ? `blocked${item.note ? `: ${item.note}` : ''}` : 'open';
      lines.push(`${i + 1}. ${item.title} (${state}${item.owner ? `, owner ${item.owner}` : ''})`);
    });
  }
  lines.push('Re-read the working folder (git status, recent changes, notes) to find where you were, then continue.');
  return lines.join('\n');
}
