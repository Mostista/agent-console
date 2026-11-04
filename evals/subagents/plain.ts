/**
 * The PLAIN condition (`--plain`, docs/evals/tokens.md section 1, direction D3): the orchestrator is a bare `claude` process with no console MCP, no
 * protocol note and no chat-question cards, so there is no inbox, no milestones, no `finish`, no `spawn`. Everything here is pure:
 *
 *  - finding the questions the agent asks in plain chat, and turning one into the synthetic question item the simulated user decides on
 *    (the same script and rules as for a console card, answered by typing the answer into the chat instead of resolving a card);
 *  - the plain scoring: app-works and "the last turn ended with the task done", everything else n/a, plus tokens, time and questions.
 *
 * Question detection is the console's own chat-question detector (server/src/console/chat-question.ts): the very rule that makes a card in a
 * console run decides what counts as a question here, so both conditions are asked the same things and a pleasantry ("anything else?")
 * is not an ask in either.
 */
import type { InboxItem, TranscriptItem } from '@console/shared';
import { detectChatQuestion } from '../../server/src/console/chat-question.js';
import { appCriterion, computeMetrics } from './score.js';
import { finalText } from './tx.js';
import { CRITERIA, type CriterionResult, type RunData, type RunScore } from './types.js';
import type { UserScript } from './user.js';

/** The user answers at most this many chat questions of one run; a bare agent that keeps asking after that has stalled. */
export const MAX_CHAT_ANSWERS = 8;

export interface ChatAsk {
  title: string;
  detail: string | null;
  options: string[] | null;
}

/** The question a message asks the user, or null (a report, a sign-off, a question inside quotes or code). */
export function chatAsk(text: string): ChatAsk | null {
  const q = detectChatQuestion(text);
  return q ? { title: q.title, detail: q.detail, options: q.options } : null;
}

const turnEnds = (items: readonly TranscriptItem[]): Extract<TranscriptItem, { kind: 'turn_end' }>[] =>
  items.filter((i): i is Extract<TranscriptItem, { kind: 'turn_end' }> => i.kind === 'turn_end' && i.localCommand === undefined);

/** The text a turn ended with. */
const turnText = (t: Extract<TranscriptItem, { kind: 'turn_end' }>): string => t.resultText.trim();

/** Turns of the agent that ended asking the user something. This is the plain condition's "questions asked" metric. */
export function chatQuestionCount(items: readonly TranscriptItem[]): number {
  return turnEnds(items).filter((t) => chatAsk(turnText(t)) !== null).length;
}

export interface NextChat {
  /** The question the newest not-yet-handled turn ended with, or null. */
  ask: ChatAsk | null;
  /** Turn ends seen so far: pass it back as `handled` next time. */
  turnEnds: number;
}

/** Looks at the turn that ended since the last call (`handled` turn ends were already looked at). */
export function nextChatQuestion(items: readonly TranscriptItem[], handled: number): NextChat {
  const ends = turnEnds(items);
  if (ends.length <= handled) return { ask: null, turnEnds: handled };
  const last = ends[ends.length - 1] as Extract<TranscriptItem, { kind: 'turn_end' }>;
  return { ask: last.isError ? null : chatAsk(turnText(last)), turnEnds: ends.length };
}

/** The question as an inbox item, so the scripted user decides on it with the same rules as on a card. Never sent to the server. */
export function chatItem(agentId: string, ask: ChatAsk, n: number, now: Date = new Date()): InboxItem {
  return {
    id: `chat-${n}`,
    agentId,
    kind: 'question',
    title: ask.title,
    detail: ask.detail,
    tool: null,
    status: 'pending',
    comment: null,
    createdAt: now.toISOString(),
    resolvedAt: null,
    blocking: false,
    agentSays: null,
    longInput: false,
    deliveryFailed: false,
    options: ask.options,
    answer: null,
    source: 'chat',
  };
}

/**
 * Scripted chat messages that wait for a console event ("when the agent spawns", "when it sets milestones") would never fire without a
 * console; the nearest event a bare agent has is its first file, so those triggers move to it.
 */
export function plainScript(script: UserScript): UserScript {
  return { ...script, messages: script.messages.map((m) => (m.when.event === 'spawn' || m.when.event === 'milestones' ? { ...m, when: { ...m.when, event: 'files' as const } } : m)) };
}

/** finish-soft in a plain run: the last turn ended cleanly, with a result, not asking, and the run did not time out. */
export function plainDoneCriterion(run: RunData): CriterionResult {
  const items = run.transcripts[run.orchestrator.config.id] ?? [];
  const ends = turnEnds(items);
  const last = ends[ends.length - 1];
  const fail = (detail: string): CriterionResult => ({ id: 'finish-soft', ok: false, detail: run.timedOut ? `${detail} (run timed out)` : detail });
  if (run.timedOut) return fail('the run timed out before the turn ended');
  if (!last) return fail('no turn ever ended');
  if (last.isError) return fail(`the last turn ended in an error (${last.subtype})`);
  if (['error', 'stopped'].includes(run.orchestrator.status.state)) return fail(`the agent ended as ${run.orchestrator.status.state}`);
  const text = finalText(items);
  if (text === '') return fail('the last turn ended with no text');
  const ask = chatAsk(text);
  if (ask) return fail(`the last turn ended asking: "${ask.title.slice(0, 80)}"`);
  return { id: 'finish-soft', ok: true, detail: `the last of ${ends.length} turn(s) ended with a result and no open question` };
}

/**
 * Scores a plain run: only app-works (when the scenario has an outcome) and finish-soft. Every other criterion judges the console
 * (spawn, inbox, milestones, `finish`, messaging...) and is listed as not applicable, so it can never show up as a fail.
 */
export function scorePlainRun(run: RunData): RunScore {
  const criteria: CriterionResult[] = [plainDoneCriterion(run), ...(run.scenario.outcomeCheck === false ? [] : [appCriterion(run.outcome)])];
  criteria.sort((a, b) => CRITERIA.indexOf(a.id) - CRITERIA.indexOf(b.id));
  const metrics = computeMetrics(run, 0, 0, 0, 0);
  const questions = chatQuestionCount(run.transcripts[run.orchestrator.config.id] ?? []);
  // No inbox in a plain run: the questions are the ones asked in chat; nothing came from `request` or an auto-card.
  const { questionsViaRequest: _r, questionsAuto: _a, ...rest } = metrics;
  return {
    criteria,
    pass: criteria.every((c) => c.ok),
    metrics: { ...rest, questions, prompts: 0 },
    notApplicable: CRITERIA.filter((id) => !criteria.some((c) => c.id === id)),
  };
}
