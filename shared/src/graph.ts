/**
 * The graph's contract: graph positions, deliveries, finishing and their reports, the agent-to-agent message log,
 * the timelines and notification settings.
 *
 * HTTP routes (all user routes need the per-run UI secret, like the others):
 * - PATCH /api/agents/:id          `{ position: AgentPosition | null }` is accepted with the other config fields; null clears it (auto layout)
 * - POST  /api/agents/positions/reset            clears every saved position ("Tidy up")
 * - POST  /api/agents/:id/finish   `FinishAgentRequest` → `{ agent: AgentSummary }`; the user's "Mark as finished"
 * - POST  /api/agents/:id/revive   → `{ agent: AgentSummary }`; back on the graph, same session (full --resume)
 * - POST  /api/shelf/remove-all    archives every finished agent → `{ removed: number }`
 *   (removing one finished agent is the existing DELETE /api/agents/:id)
 * - GET   /api/messages?a=<id>&b=<id>&limit=50   → `{ messages: AgentMessageRecord[] }` newest first, both directions
 * - GET   /api/agents/:id/timeline?limit=200      → `{ events: TimelineEvent[] }` newest first
 * - GET   /api/timeline?limit=200                 → `{ events: TimelineEvent[] }` of every agent, newest first (limit 1..500)
 */

import type { PageCheck, ReportFile } from './changes.js';

export interface AgentPosition {
  x: number;
  y: number;
}

/**
 * The report format the user approved: Outcome / Worked with / Decisions worth knowing, plus a meta line. An agent hands one in with
 * every `deliver` (the end of a round; it stays on the graph); the console builds one when the user marks an agent finished.
 */
export interface CompletionReport {
  /** What the agent did, in a few plain sentences. */
  outcome: string;
  /** Agents it collaborated with, pre-filled from the message log. */
  workedWith: { agentId: string; name: string }[];
  /** Short bullet points; may be empty. */
  decisions: string[];
  /** 'agent': written by the agent through the `deliver` tool. 'summary': built by the console for free (milestones, messages, last reply). */
  source: 'agent' | 'summary';
  /** Files the agent and its workers changed since its previous report, newest first, at most MAX_REPORT_FILES. Absent on reports from before this was recorded. */
  files?: ReportFile[];
  /** How many files changed in all (`files` may be cut). */
  filesTotal?: number;
  /** The changed pages the console opened itself when the agent called `deliver`. Absent when no page changed or the user marked it finished. */
  checks?: PageCheck[];
  /** Changed pages beyond MAX_PAGE_CHECKS that were not opened. */
  pagesNotChecked?: number;
  /**
   * What the agent would do next, the most valuable step first, each one plain sentence (at most MAX_NEXT_STEPS). Absent or empty:
   * it found nothing worth doing. An orchestrator goes on with the first one on its own while Settings.autoRounds allows it.
   */
  next?: string[];
}

/** Most next steps a report carries, and the longest one. */
export const MAX_NEXT_STEPS = 3;
export const MAX_NEXT_STEP_CHARS = 240;

/**
 * A report with its figures. Two things carry one:
 * - a delivery (an agent's `deliver`): `durationMs` is the round, from the first message it took up after its previous report;
 *   `tokens` is what the agent and the workers it spawned used in that time.
 * - a finished agent (the user's "Mark as finished", or a worker retired by its parent): `durationMs` is from its first start,
 *   `tokens` is everything it used.
 */
export interface FinishedInfo {
  /** ISO time of the report. */
  at: string;
  durationMs: number;
  tokens: number;
  report: CompletionReport;
  /** Deliveries: true when the console sent the agent on with its own next step right after it. Missing: it rested. */
  continued?: boolean;
}

export interface FinishAgentRequest {
  /** Required when the agent is working: stop the current turn first. Without it a working agent gets 409. */
  force?: boolean;
}

/** One agent-to-agent `message`, logged when it is delivered. */
export interface AgentMessageRecord {
  id: string;
  from: string;
  to: string;
  /** ISO time. */
  at: string;
  /** The message text, capped at 2000 chars. */
  text: string;
}

export type TimelineKind =
  | 'started'
  | 'milestone'
  | 'message_sent'
  | 'message_received'
  | 'request'
  | 'handoff'
  | 'finished'
  | 'delivered'
  | 'revived'
  | 'spawned'
  | 'error';

export interface TimelineEvent {
  id: string;
  agentId: string;
  /** ISO time. */
  at: string;
  kind: TimelineKind;
  /** One plain line, e.g. "Reached milestone 3 of 5: Draft intro" or "Messaged writer". */
  text: string;
  /** The other agent for message events. */
  otherAgentId?: string;
}

/**
 * One generation of an agent, for the "Handoff chain" popover behind the gen pill.
 * GET /api/agents/:id/generations → `{ generations: GenerationInfo[] }`, oldest first; the last one is the current generation.
 */
export interface GenerationInfo {
  gen: number;
  sessionId: string;
  /** ISO time the generation's first process started. */
  startedAt: string;
  /** ISO time it ended for good (a handoff or a fresh session), or null while it is the current generation. */
  endedAt: string | null;
  /** Why it ended: 'handoff' (context past the threshold), 'fresh' (the user cleared the memory); null while current. */
  reason: 'handoff' | 'fresh' | null;
  /** Context size at the handoff (or now, for the current generation). */
  contextTokens: number;
  /** Tokens this generation used. */
  tokensUsed: number;
}

export interface NotificationRule {
  enabled: boolean;
  sound: boolean;
}

export interface NotificationSettings {
  /** A blocking request: the agent waits on the user. */
  waiting: NotificationRule;
  /** An agent delivered a result, or finished (shows its outcome line). */
  finished: NotificationRule;
  /** Any new non-blocking request (question, suggestion). */
  anyRequest: NotificationRule;
  /** An agent crashed, Claude is signed out, or the 5-hour / weekly Max usage is near its limit. */
  errors: NotificationRule;
  /** Every `milestoneEvery` milestones, counted team-wide or per agent. */
  milestones: NotificationRule & { every: number; scope: 'team' | 'agent' };
  /** 'away': only when the console is not the visible, focused tab. 'always': also while looking at it. */
  when: 'away' | 'always';
}

/** A question nobody sees and a failure nobody hears about leave a team waiting: both notify unless the user switches them off. */
export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  waiting: { enabled: true, sound: true },
  finished: { enabled: true, sound: false },
  anyRequest: { enabled: true, sound: false },
  errors: { enabled: true, sound: false },
  milestones: { enabled: false, sound: false, every: 5, scope: 'team' },
  when: 'away',
};

/** Prefix of the message that carries a worker's result to its parent: `[result from <name>]\n<text>`. */
export const RESULT_PREFIX = '[result from ';
/** Longest result text delivered to the parent; longer results are cut with a note. */
export const MAX_RESULT_CHARS = 8000;
