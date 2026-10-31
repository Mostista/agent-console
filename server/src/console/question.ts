import { MAX_REQUEST_OPTIONS, neutralizeAgentText } from '@console/shared';

/** Questions with options (docs/interaction-spec.md): validation of what the agent offers and the text of what the user's answer becomes. */

/** Longest single option kept. */
export const MAX_OPTION_CHARS = 80;
/** Longest answer the user may give (their own text). */
export const MAX_ANSWER_CHARS = 1000;

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => neutralizeAgentText(s.replace(/\s+/g, ' ').trim());

/**
 * The `options` of a `request`: 2 to MAX_REQUEST_OPTIONS short strings. Each is trimmed to one line and clipped; blanks and
 * duplicates are dropped before counting. Returns the cleaned list or a short error text for the agent.
 */
export function parseOptions(value: unknown): { ok: true; options: string[] } | { ok: false; error: string } {
  if (!Array.isArray(value) || value.some((o) => typeof o !== 'string')) return { ok: false, error: 'options must be a list of strings' };
  const seen = new Set<string>();
  const options: string[] = [];
  for (const raw of value as string[]) {
    const o = clip(raw.replace(/\s+/g, ' ').trim(), MAX_OPTION_CHARS);
    if (o === '' || seen.has(o.toLowerCase())) continue;
    seen.add(o.toLowerCase());
    options.push(o);
  }
  if (options.length < 2 || options.length > MAX_REQUEST_OPTIONS) return { ok: false, error: `options needs 2-${MAX_REQUEST_OPTIONS} different short choices (got ${options.length})` };
  return { ok: true, options };
}

/** The user's answer text: trimmed, one string, clipped. Null when empty. */
export function cleanAnswer(value: string | null | undefined): string | null {
  const a = value?.trim() ?? '';
  return a === '' ? null : clip(a, MAX_ANSWER_CHARS);
}

/**
 * What the agent reads after the user handled one of its requests.
 * - question + accept + answer: `[console] Your question "<title>" was answered: <answer>`
 * - question + veto: `[console] The user skipped your question "<title>"; decide yourself.`
 * - anything else (approvals, suggestions, a question accepted without an answer): `[console] Your request "<title>" was ACCEPTED|VETOED.`
 * A comment is appended as ` Comment: …`. Title (agent-written) and answer are one line with forged prefixes escaped.
 */
export function formatRequestOutcome(item: { kind: string; title: string }, accepted: boolean, answer: string | null, comment: string | null): string {
  const title = oneLine(item.title);
  const c = comment?.trim();
  const tail = c ? ` Comment: ${c}` : '';
  if (item.kind === 'question' && accepted && answer !== null) return `[console] Your question "${title}" was answered: ${oneLine(answer)}${tail}`;
  if (item.kind === 'question' && !accepted) return `[console] The user skipped your question "${title}"; decide yourself.${tail}`;
  return `[console] Your request "${title}" was ${accepted ? 'ACCEPTED' : 'VETOED'}.${tail}`;
}

/**
 * What the agent reads after the user handled a question card the console made from its chat message (`source: 'chat'`).
 * The agent asked in plain chat, so it gets a plain reply, like normal Claude: the answer text, with "(answering: <question>)" added
 * only when `needsContext` (the agent has moved on since asking, so a bare "Yes" would be unclear). A skip tells it to decide itself.
 */
export function formatChatAnswer(item: { title: string }, accepted: boolean, answer: string | null, comment: string | null, needsContext: boolean): string {
  const c = comment?.trim();
  if (!accepted) return `Skip that question and decide yourself.${c ? ` ${c}` : ''}`;
  let text = answer !== null ? answer : 'Go ahead.';
  if (needsContext) text += ` (answering: ${oneLine(item.title)})`;
  return c ? `${text}\n${c}` : text;
}
