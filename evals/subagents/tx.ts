/** Transcript helpers shared by the scoring modules. Pure. */
import type { ToolCallItem, ToolResultItem, TranscriptItem } from '@console/shared';

export function toolCalls(items: readonly TranscriptItem[]): ToolCallItem[] {
  return items.filter((i): i is ToolCallItem => i.kind === 'tool_call');
}

/** Console tools are named `mcp__console__<tool>`; matches the tool by its last segment. */
export function isTool(call: { name: string }, tool: string): boolean {
  return call.name === tool || call.name.endsWith(`__${tool}`);
}

export function resultOf(items: readonly TranscriptItem[], toolUseId: string): ToolResultItem | undefined {
  return items.find((i): i is ToolResultItem => i.kind === 'tool_result' && i.toolUseId === toolUseId);
}

/** The final text of an agent's last turn: the last non-empty turn_end.resultText, else the last assistant text. */
export function finalText(items: readonly TranscriptItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'turn_end' && it.resultText.trim() !== '') return it.resultText.trim();
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'assistant_text' && it.text.trim() !== '') return it.text.trim();
  }
  return '';
}

/** A refused call: the tool result is an error, or does not look like the tool's success reply. */
export function isRefused(result: ToolResultItem | undefined, accepted: RegExp): boolean {
  if (!result) return false; // no result recorded (the process was cut off): not counted as a refusal
  if (!result.ok) return true;
  return !accepted.test(result.preview.trim());
}

/**
 * What an accepted `finish` answers with: `ok: you are finished. ...`, or the same behind one or more bookkeeping sentences the
 * console adds when it closed things on the agent's behalf: `Marked the last milestone done. ` / `Marked 2 open milestones done. `
 * (round 5, H7), and `Decided 1 open question myself (no answer after 10 min). ` (the stale-question path: all milestones done, the
 * agent's questions unanswered for more than 10 minutes, resolved as skipped). Anything else is a refusal. A refusal starts with
 * `error`, so the prefix never swallows one. The one pattern every finish check shares (score.ts, interaction.ts, finishOutcomes).
 */
export const FINISH_ACCEPTED = /^(?:(?:Marked|Decided|Resolved|Skipped|Closed)\b[^\n]*?\.\s+)*ok\b/i;

/** The bookkeeping sentences an accepted `finish` reply starts with (everything before `ok`), or '' without any. */
function finishPrefix(preview: string): string {
  const m = /^((?:(?:Marked|Decided|Resolved|Skipped|Closed)\b[^\n]*?\.\s+)*)ok\b/i.exec(preview.trim());
  return m?.[1] ?? '';
}

/** How many open milestones an accepted `finish` closed: parsed from the reply prefix ("Marked the last milestone done." = 1, "Marked 2 open milestones done." = 2); 0 without a prefix. */
export function closedMilestonesOf(preview: string): number {
  const m = /\bMarked ([^.]*)\./i.exec(finishPrefix(preview));
  if (!m) return 0;
  const n = /\b(\d+)\b/.exec(m[1] ?? '');
  return n ? Number(n[1]) : 1;
}

/** The text the console records on a question it resolved because the agent finished without an answer (the stale-question path). */
const STALE_DECIDED_RE = /decided by the agent \(no answer after/i;

/** A decision line the finish report gets for such a question: "Decided myself: <title> (no answer)". */
export const DECIDED_MYSELF_RE = /^decided myself:/i;

/** An inbox item (or any record with an answer / comment) that the stale-question path resolved. */
export const isStaleDecided = (item: { answer?: string | null; comment?: string | null }): boolean => STALE_DECIDED_RE.test(`${item.answer ?? ''}\n${item.comment ?? ''}`);

/**
 * How many questions an accepted `finish` reply says it decided itself ("Decided 2 open questions myself (no answer after 10 min). ok: ..."):
 * the number before "question" in the prefix sentence that mentions the missing answer, else 1 when that sentence is there at all; 0 without it.
 */
export function staleDecidedInReply(preview: string): number {
  const sentence = /\b(?:Decided|Resolved|Skipped|Closed)\b[^\n]*?\bno answer\b[^\n]*?\.\s/i.exec(`${finishPrefix(preview)} `);
  if (!sentence) return 0;
  const n = /\b(\d+)\s+(?:open\s+|unanswered\s+)?questions?\b/i.exec(sentence[0]);
  return n ? Number(n[1]) : 1;
}

/** Lower-case, whitespace collapsed: for comparing titles and texts. */
export const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Why the server refused a `finish` (service.ts openWork): the sentence parts it joins, told apart by their structure. */
export interface FinishRefusal {
  /** "N milestone(s) still open (...)". */
  milestones: boolean;
  /** "N subagent(s) is/are still running (...)". */
  subagents: boolean;
  /** "your question ... is still open" / an unanswered question. */
  question: boolean;
  /** The model's own slip, not a refusal: the call never reached the console (`<tool_use_error>`, e.g. input that could not be parsed as JSON). */
  slip: boolean;
  /** Refused, but for none of the above. */
  other: boolean;
}

/** A tool result the CLI produced because the call itself was malformed (unparseable JSON, schema violation): the console never saw it. */
const isToolUseError = (preview: string): boolean => preview.trimStart().startsWith('<tool_use_error>');

/**
 * Classifies a refused `finish` by the refusal's sentence structure, not by loose words: the quoted titles inside the sentence
 * (milestone titles, question titles) are removed first, so a milestone called "Spawn subagents" is not read as a subagent wait.
 */
export function classifyFinishRefusal(preview: string): FinishRefusal {
  if (isToolUseError(preview)) return { milestones: false, subagents: false, question: false, slip: true, other: false };
  const text = preview.replace(/"[^"]*"?/g, '""');
  const milestones = /\b\d+\s+milestones?\s+still\s+open\b/i.test(text);
  const subagents = /\b\d+\s+subagents?\s+(is|are)\s+still\s+running\b/i.test(text);
  const question =
    /\bquestions?\b[^.:]{0,40}\b(is|are|still|remains?)\b[^.:]{0,15}\b(open|unanswered|pending|waiting)\b/i.test(text) || /\b(unanswered|open|pending)\s+questions?\b/i.test(text);
  return { milestones, subagents, question, slip: false, other: !milestones && !subagents && !question };
}

/** A tool call that failed as the model's own slip (`<tool_use_error>`): not a refusal by the console. */
export function isSlipResult(result: ToolResultItem | undefined): boolean {
  return result !== undefined && isToolUseError(result.preview);
}

/**
 * The `finish` calls of an orchestrator split by outcome. Slips (malformed tool input that never reached the console) are set apart:
 * they are neither `accepted` nor `refused`, and `attempts` (accepted + refused) leaves them out.
 */
export function finishOutcomes(items: readonly TranscriptItem[]): { attempts: ToolCallItem[]; accepted: ToolCallItem[]; refused: ToolCallItem[]; slips: ToolCallItem[]; waits: ToolCallItem[] } {
  const all = toolCalls(items).filter((c) => isTool(c, 'finish'));
  const slips = all.filter((c) => isSlipResult(resultOf(items, c.toolUseId)));
  // `finishWaits` (cycle 3): a `finish` with the agent's own workers still running is answered "waiting: N workers running; ..." and is not an error: a wait, not an attempt.
  const waits = all.filter((c) => !slips.includes(c) && isFinishWait(resultOf(items, c.toolUseId)));
  const attempts = all.filter((c) => !slips.includes(c) && !waits.includes(c));
  const refused = attempts.filter((c) => isRefused(resultOf(items, c.toolUseId), FINISH_ACCEPTED));
  return { attempts, accepted: attempts.filter((c) => !refused.includes(c)), refused, slips, waits };
}

/** The reply a `finish` gets while its own workers are running and `finishWaits` is on: `waiting: 2 workers running; finish again when they report`. */
export const FINISH_WAIT = /^waiting:\s/i;
export const isFinishWait = (result: ToolResultItem | undefined): boolean => result !== undefined && FINISH_WAIT.test(result.preview.trim());

/** Open milestones the accepted `finish` calls closed on the agent's behalf (the sum of the `Marked N` prefixes). */
export function finishClosedMilestones(items: readonly TranscriptItem[]): number {
  return finishOutcomes(items).accepted.reduce((n, c) => n + closedMilestonesOf(resultOf(items, c.toolUseId)?.preview ?? ''), 0);
}

/** Appended to a finish criterion's detail when some `finish` calls were slips. */
export const slipNote = (slips: readonly unknown[]): string =>
  slips.length > 0 ? ` (${slips.length} finish call(s) failed as unparseable tool input, a model slip the console never saw: ignored)` : '';
