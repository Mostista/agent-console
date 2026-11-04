import { activeItems, type Board, type CompletionReport } from '@console/shared';

/** Pure helpers for finishing an agent and its completion report. Nothing here costs tokens or touches the database. */

/** Longest piece of the agent's last message used in a summary report. */
export const SUMMARY_LAST_TEXT = 400;

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * "Worked with": the distinct agents it messaged or was messaged by, in the order they first appeared in the log.
 * `nameOf` returns null for an agent that no longer exists at all; those are left out.
 */
export function workedWith(partnerIds: readonly string[], nameOf: (id: string) => string | null): CompletionReport['workedWith'] {
  const seen = new Set<string>();
  const out: CompletionReport['workedWith'] = [];
  for (const id of partnerIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const name = nameOf(id);
    if (name !== null) out.push({ agentId: id, name });
  }
  return out;
}

export interface SummaryInput {
  board: Board | null;
  workedWith: CompletionReport['workedWith'];
  /** The agent's last assistant message (any length), or null when it never said anything. */
  lastText: string | null;
}

/**
 * The free report (zero tokens) for an agent that finishes without writing one: the user marked it, or it crashed.
 * Built from what the console knows: the board (done of total, with names; blocked items with their note), who it messaged, and its last message
 * trimmed to about 400 characters. Decisions stay empty.
 */
export function buildSummaryReport(input: SummaryInput): CompletionReport {
  const parts: string[] = [];
  const items = activeItems(input.board);
  if (items.length > 0) {
    const done = items.filter((i) => i.status === 'done');
    const left = items.filter((i) => i.status !== 'done');
    let line = `Milestones: ${done.length} of ${items.length} done`;
    if (done.length > 0) line += ` (${done.map((i) => i.title).join(', ')})`;
    if (left.length > 0) line += `; not done: ${left.map((i) => (i.status === 'blocked' ? `${i.title} (blocked${i.note ? `: ${i.note}` : ''})` : i.title)).join(', ')}`;
    parts.push(`${line}.`);
  }
  if (input.workedWith.length > 0) parts.push(`Messaged: ${input.workedWith.map((w) => w.name).join(', ')}.`);
  const last = input.lastText === null ? '' : oneLine(input.lastText);
  if (last !== '') parts.push(`Last message: ${clip(last, SUMMARY_LAST_TEXT)}`);
  if (parts.length === 0) parts.push('Marked as finished. No milestones, messages or replies were recorded.');
  return { outcome: parts.join(' '), workedWith: input.workedWith, decisions: [], source: 'summary' };
}
