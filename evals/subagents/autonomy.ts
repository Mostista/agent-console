/**
 * Metric group G "autonomy" (docs/autonomy-plan.md, task T5; docs/evals/metrics.md): how much the user had to step in for the
 * work to get done, how often the agents asked for nothing, how often the console refused or had to nudge them, and how long the
 * orchestrator sat parked. Pure functions over the stored data of a run, shared by metrics.ts (RunMetrics.g) and interaction.ts
 * (the `autonomous` criterion of the `team` scenario). Nothing here reads interaction.ts, so there is no import cycle.
 */
import type { InboxItem, TranscriptItem } from '@console/shared';
import { finishOutcomes, isStaleDecided, isTool, resultOf, toolCalls } from './tx.js';
import type { RunData, UserAction } from './types.js';

// ---------------------------------------------------------------------------------------------------------------------
// shapes (plain JSON: written to metrics.json)
// ---------------------------------------------------------------------------------------------------------------------

export type RequestOutcome =
  /** The user answered it (an option, free text, accept). */
  | 'answered'
  /** The user skipped or vetoed it ("decide yourself"). */
  | 'skipped'
  /** Nobody answered; the console resolved it when the agent finished (the stale-question path), or the chat-made card expired. */
  | 'stale'
  /** Still waiting for the user when the run ended. */
  | 'open';

export interface RequestRecord {
  agentId: string;
  title: string;
  kind: InboxItem['kind'];
  outcome: RequestOutcome;
  /** The simulated user's answer came from the script's default rule: nobody had scripted an opinion on it. */
  byDefault: boolean;
}

export interface Interventions {
  /** Requests (question, approval and suggestion cards; not permission prompts) the user answered or skipped. */
  answeredRequests: number;
  /** Requests still waiting for the user when a run that never finished ended: the user would have had to answer to get it going. */
  openRequests: number;
  /** Chat messages the user sent after the brief (a scripted step-in; in a plain run the answers typed into the chat). */
  messages: number;
  /** answeredRequests + openRequests + messages: the figure held to "0 on app tasks". */
  total: number;
  /** What the user was asked, for reading. */
  titles: string[];
}

export interface UnnecessaryRequests {
  /** Answered with the script's default reply: the user had nothing to say about it. */
  byDefault: number;
  /** Never answered and the agent finished anyway (decided at the finish, or the chat card expired). */
  stale: number;
  total: number;
  titles: string[];
}

export interface RefusedMessages {
  /** `message` calls answered "rate limited ...". */
  rateLimited: number;
  /** `message` calls answered "blocked: ..." (the loop guard). */
  blocked: number;
  total: number;
  /** Refusals by the agent that sent the message (name). */
  byAgent: Record<string, number>;
}

export type NudgeKind = 'silent-worker' | 'no-report' | 'stale-question' | 'retry-delivered' | 'other';

export interface Nudge {
  agentId: string;
  kind: NudgeKind;
  ts: string;
  /** The first 120 characters of the line. */
  text: string;
}

export interface ParkedPeriod {
  /** ISO times: the orchestrator's turn end, and the next input (or the end of the run). */
  from: string;
  to: string;
  /** The part of it in which no worker or peer was running. */
  ms: number;
}

export interface Parked {
  periods: ParkedPeriod[];
  totalMs: number;
  /** totalMs in minutes, one decimal. */
  minutes: number;
}

export interface AutonomyMetrics {
  interventions: Interventions;
  unnecessary: UnnecessaryRequests;
  refusedMessages: RefusedMessages;
  nudges: { count: number; byKind: Record<NudgeKind, number>; lines: string[] };
  parked: Parked;
  /** The requests of the run, each with how it ended. */
  requests: RequestRecord[];
  /** The brief invites the user in (it asks for questions, an approval, permission prompts or a step-in), so "0 interventions" is not asked of it. */
  invited: boolean;
  /** An app-building scenario (the browser check ran on the work folder, or the scenario lists `step:` requirements). */
  appTask: boolean;
}

// ---------------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------------

const ms = (ts: string): number => Date.parse(ts);
const tx = (run: RunData, id: string): readonly TranscriptItem[] => run.transcripts[id] ?? [];

/** Agents of the run: the orchestrator, its workers and the peers of a messaging scenario. */
function runAgents(run: RunData): { id: string; name: string; items: readonly TranscriptItem[]; role: 'orchestrator' | 'worker' | 'peer' }[] {
  return [
    { id: run.orchestrator.config.id, name: run.orchestrator.config.name, items: tx(run, run.orchestrator.config.id), role: 'orchestrator' as const },
    ...run.subagents.map((s) => ({ id: s.config.id, name: s.config.name, items: tx(run, s.config.id), role: 'worker' as const })),
    ...(run.peers ?? []).map((p) => ({ id: p.config.id, name: p.config.name, items: tx(run, p.config.id), role: 'peer' as const })),
  ];
}

/** An inbox card that asks the user for a decision: a question, an approval or a suggestion that does not block a tool call (permission prompts are group D's). */
export const isRequestCard = (i: Pick<InboxItem, 'kind' | 'blocking'>): boolean => !i.blocking && i.kind !== 'system';

/** An app-building scenario: the browser check ran on files in the work folder, or the scenario lists `step:` requirements. */
export function isAppTask(run: RunData): boolean {
  return run.outcome?.files !== undefined || (run.scenario.requirements ?? []).some((r) => r.startsWith('step:'));
}

/** The brief itself brings the user in: it asks for questions, an approval, permission prompts or a step-in mid-task. */
export function invitesTheUser(scenario: RunData['scenario']): boolean {
  const e = scenario.expect;
  return (e?.questions?.min ?? 0) >= 1 || e?.approval !== undefined || e?.permissions !== undefined || e?.stepIn !== undefined;
}

/** The run reached an accepted `finish` (a scenario that only answers: it ended a turn). */
export function runFinished(run: RunData): boolean {
  const items = tx(run, run.orchestrator.config.id);
  if (finishOutcomes(items).accepted.length > 0) return true;
  return run.scenario.neverFinishes === true && items.some((i) => i.kind === 'turn_end');
}

// ---------------------------------------------------------------------------------------------------------------------
// interventions and unnecessary requests
// ---------------------------------------------------------------------------------------------------------------------

/** How each request card of the run's agents ended, and whether the simulated user's answer was the script's default. */
export function requestRecords(run: RunData, finished = runFinished(run)): RequestRecord[] {
  const ids = new Set(runAgents(run).map((a) => a.id));
  const actions = (run.userLog ?? []).filter((a) => a.type === 'resolve' && !a.error);
  const out: RequestRecord[] = [];
  for (const item of run.inbox ?? []) {
    if (!ids.has(item.agentId) || !isRequestCard(item)) continue;
    const action = actions.find((a) => a.itemId === item.id);
    let outcome: RequestOutcome;
    if (isStaleDecided(item) || item.status === 'expired') outcome = 'stale';
    else if (item.status === 'pending') outcome = action ? (action.decision === 'veto' ? 'skipped' : 'answered') : 'open';
    else if (item.status === 'vetoed' || item.status === 'denied') outcome = 'skipped';
    else outcome = 'answered';
    // A card still open at the end of a run that finished anyway asked for nothing the work needed.
    if (outcome === 'open' && finished) outcome = 'stale';
    out.push({ agentId: item.agentId, title: item.title, kind: item.kind, outcome, byDefault: action?.rule === 'default' });
  }
  return out;
}

/** Chat messages the user sent after the brief (the brief itself is sent by the harness, not logged as a user action). */
export function userMessages(run: RunData): UserAction[] {
  return (run.userLog ?? []).filter((a) => a.type === 'message' && !a.error);
}

export function interventionsOf(run: RunData, records = requestRecords(run)): Interventions {
  const answered = records.filter((r) => r.outcome === 'answered' || r.outcome === 'skipped');
  const open = records.filter((r) => r.outcome === 'open');
  const messages = userMessages(run);
  return {
    answeredRequests: answered.length,
    openRequests: open.length,
    messages: messages.length,
    total: answered.length + open.length + messages.length,
    titles: [...answered.map((r) => r.title), ...open.map((r) => `${r.title} (never answered)`), ...messages.map((m) => `chat: ${(m.text ?? '').slice(0, 60)}`)],
  };
}

/**
 * Requests nobody needed: answered with the script's default reply (the user had no opinion scripted, so the agent asked about
 * something the brief left to it), or never answered while the agent finished regardless. In a plain run the default answers are
 * chat messages: those count by their rule too.
 */
export function unnecessaryOf(run: RunData, records = requestRecords(run)): UnnecessaryRequests {
  const byDefault = records.filter((r) => r.byDefault && r.outcome !== 'open');
  const stale = records.filter((r) => r.outcome === 'stale' && !r.byDefault);
  const plainDefaults = userMessages(run).filter((m) => m.rule === 'default' && m.itemKind !== undefined && !m.blocking);
  const titles = [...byDefault.map((r) => r.title), ...stale.map((r) => r.title), ...plainDefaults.map((m) => m.title ?? '')];
  return { byDefault: byDefault.length + plainDefaults.length, stale: stale.length, total: titles.length, titles };
}

// ---------------------------------------------------------------------------------------------------------------------
// refused messages
// ---------------------------------------------------------------------------------------------------------------------

/** What the console answers a `message` call with when a guard refuses it (service.ts `refuse`). */
export const RATE_LIMITED = /^\s*rate limited\b/i;
export const BLOCKED = /^\s*blocked\b/i;

export function refusedMessagesOf(run: RunData): RefusedMessages {
  const out: RefusedMessages = { rateLimited: 0, blocked: 0, total: 0, byAgent: {} };
  for (const a of runAgents(run)) {
    for (const c of toolCalls(a.items)) {
      if (!isTool(c, 'message')) continue;
      const preview = resultOf(a.items, c.toolUseId)?.preview ?? '';
      const rate = RATE_LIMITED.test(preview);
      const blocked = !rate && BLOCKED.test(preview);
      if (!rate && !blocked) continue;
      if (rate) out.rateLimited++;
      else out.blocked++;
      out.total++;
      out.byAgent[a.name] = (out.byAgent[a.name] ?? 0) + 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// nudges
// ---------------------------------------------------------------------------------------------------------------------

/** The `[console]` lines that only report what the user did with a card (question.ts, console.ts): not nudges. */
const CARD_OUTCOME = /^\[console\]\s+(?:Your question ".*?" was answered|The user skipped your question|Your request ".*?" was (?:ACCEPTED|VETOED)|You approved )/i;

/** The nudges of docs/autonomy-plan.md T1, told apart by their wording; anything else the console writes is 'other'. */
const NUDGE_KINDS: readonly [NudgeKind, RegExp][] = [
  ['retry-delivered', /\bdelivered now\b|\bwas delivered\b/i],
  ['no-report', /\bwithout a report\b|\bno report\b|\bdid not report\b|\bended its turn\b/i],
  ['stale-question', /\bunanswered\b|\bno answer\b|\bdecide (?:it )?yourself\b|\bdecide it\b/i],
  ['silent-worker', /\bstill working\b|\bsilent\b|\bquiet\b|\bno (?:output|news)\b/i],
];

/** Blocks of a coalesced message: the server joins notices that queued up with a newline, each starting with its own prefix. */
const consoleBlocks = (text: string): string[] => text.split(/\n(?=\[console\])/).filter((b) => b.startsWith('[console]'));

export function nudgeKindOf(line: string): NudgeKind {
  for (const [kind, re] of NUDGE_KINDS) if (re.test(line)) return kind;
  return 'other';
}

/** Lines the console wrote to an agent on its own (not the outcome of a card the user handled): the nudges of the self-driving loop. */
export function nudgesOf(run: RunData): Nudge[] {
  const out: Nudge[] = [];
  for (const a of runAgents(run)) {
    for (const it of a.items) {
      if (it.kind !== 'user_message') continue;
      for (const block of consoleBlocks(it.text)) {
        if (CARD_OUTCOME.test(block)) continue;
        out.push({ agentId: a.id, kind: nudgeKindOf(block), ts: it.ts, text: block.replace(/\s+/g, ' ').slice(0, 120) });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// parked time
// ---------------------------------------------------------------------------------------------------------------------

interface Interval {
  start: number;
  end: number;
}

/** The turns of an agent as time intervals: from the input that began the turn (else the previous turn's end) to its `turn_end`. */
export function turnIntervals(items: readonly TranscriptItem[]): Interval[] {
  const out: Interval[] = [];
  let prevEnd: TranscriptItem | undefined;
  for (const end of items.filter((i) => i.kind === 'turn_end')) {
    const input = items.find((i) => i.kind === 'user_message' && i.seq > (prevEnd?.seq ?? -1) && i.seq < end.seq);
    const start = ms((input ?? prevEnd ?? end).ts);
    if (Number.isFinite(start) && Number.isFinite(ms(end.ts))) out.push({ start: Math.min(start, ms(end.ts)), end: ms(end.ts) });
    prevEnd = end;
  }
  // A turn still running at the end of the data (input received, no turn_end yet) is activity until the last item.
  const lastInput = [...items].reverse().find((i) => i.kind === 'user_message');
  if (lastInput && lastInput.seq > (prevEnd?.seq ?? -1)) {
    const last = items.reduce((m, i) => Math.max(m, ms(i.ts)), 0);
    if (last > ms(lastInput.ts)) out.push({ start: ms(lastInput.ts), end: last });
  }
  return out;
}

/** Milliseconds of [from, to] not covered by any of `busy`. */
export function uncoveredMs(from: number, to: number, busy: readonly Interval[]): number {
  if (to <= from) return 0;
  const clipped = busy
    .map((b) => ({ start: Math.max(from, b.start), end: Math.min(to, b.end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  let covered = 0;
  let curStart = Number.NEGATIVE_INFINITY;
  let curEnd = Number.NEGATIVE_INFINITY;
  for (const b of clipped) {
    if (b.start > curEnd) {
      if (curEnd > curStart) covered += curEnd - curStart;
      curStart = b.start;
      curEnd = b.end;
    } else curEnd = Math.max(curEnd, b.end);
  }
  if (curEnd > curStart) covered += curEnd - curStart;
  return to - from - covered;
}

/** When the recorded run ended: the latest stamp in any transcript, card or user action, or the first input plus the wall time, whichever is later. */
export function runEndMs(run: RunData): number {
  let end = 0;
  for (const a of runAgents(run)) for (const i of a.items) end = Math.max(end, ms(i.ts) || 0);
  for (const i of run.inbox ?? []) end = Math.max(end, ms(i.createdAt) || 0, i.resolvedAt ? ms(i.resolvedAt) || 0 : 0);
  for (const a of run.userLog ?? []) end = Math.max(end, ms(a.at) || 0);
  const first = tx(run, run.orchestrator.config.id).find((i) => i.kind === 'user_message');
  if (first && Number.isFinite(run.wallMs) && run.wallMs > 0) end = Math.max(end, ms(first.ts) + run.wallMs);
  return end;
}

/**
 * Time the orchestrator spent parked: its turn had ended, the work was still outstanding (no accepted `finish` yet; for a scenario
 * that only answers, not its last turn), and nothing was happening (no worker or peer in a turn). Measured from each such turn end to
 * the next input the orchestrator received, else to the end of the run; the parts in which a worker or a peer was running are taken out.
 */
export function parkedOf(run: RunData): Parked {
  const items = tx(run, run.orchestrator.config.id);
  const ends = items.filter((i): i is Extract<TranscriptItem, { kind: 'turn_end' }> => i.kind === 'turn_end');
  const finishSeq = finishOutcomes(items).accepted[0]?.seq ?? Number.POSITIVE_INFINITY;
  const lastEndSeq = ends.length > 0 ? (ends[ends.length - 1] as { seq: number }).seq : -1;
  const busy = runAgents(run)
    .filter((a) => a.role !== 'orchestrator')
    .flatMap((a) => turnIntervals(a.items));
  const runEnd = runEndMs(run);
  const periods: ParkedPeriod[] = [];
  for (const end of ends) {
    if (end.seq > finishSeq) continue;
    if (run.scenario.neverFinishes && end.seq === lastEndSeq) continue;
    const next = items.find((i) => i.kind === 'user_message' && i.seq > end.seq);
    const from = ms(end.ts);
    const to = next ? ms(next.ts) : runEnd;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    const idle = uncoveredMs(from, to, busy);
    if (idle <= 0) continue;
    periods.push({ from: end.ts, to: new Date(to).toISOString(), ms: idle });
  }
  const totalMs = periods.reduce((n, p) => n + p.ms, 0);
  return { periods, totalMs, minutes: Math.round(totalMs / 6000) / 10 };
}

// ---------------------------------------------------------------------------------------------------------------------
// the group
// ---------------------------------------------------------------------------------------------------------------------

export function autonomyOf(run: RunData): AutonomyMetrics {
  const records = requestRecords(run);
  const nudges = nudgesOf(run);
  const byKind: Record<NudgeKind, number> = { 'silent-worker': 0, 'no-report': 0, 'stale-question': 0, 'retry-delivered': 0, other: 0 };
  for (const n of nudges) byKind[n.kind]++;
  return {
    interventions: interventionsOf(run, records),
    unnecessary: unnecessaryOf(run, records),
    refusedMessages: refusedMessagesOf(run),
    nudges: { count: nudges.length, byKind, lines: nudges.map((n) => n.text) },
    parked: parkedOf(run),
    requests: records,
    invited: invitesTheUser(run.scenario),
    appTask: isAppTask(run),
  };
}
