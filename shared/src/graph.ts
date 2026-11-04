/**
 * Phase 4 contract: graph positions, finishing and completion reports, the agent-to-agent message log,
 * the per-agent timeline and notification settings. See docs/phase4-spec.md for the user's decisions.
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
 */

export interface AgentPosition {
  x: number;
  y: number;
}

/** The report format the user approved: Outcome / Worked with / Decisions worth knowing, plus a meta line. */
export interface CompletionReport {
  /** What the agent did, in a few plain sentences. */
  outcome: string;
  /** Agents it collaborated with, pre-filled from the message log. */
  workedWith: { agentId: string; name: string }[];
  /** Short bullet points; may be empty. */
  decisions: string[];
  /** 'agent': written by the agent through the `finish` tool. 'summary': built by the console for free (milestones, messages, last reply). */
  source: 'agent' | 'summary';
}

export interface FinishedInfo {
  /** ISO time it finished. */
  at: string;
  /** Wall time from its first start to finishing, in ms. */
  durationMs: number;
  /** Tokens used across all generations when it finished. */
  tokens: number;
  report: CompletionReport;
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
 * One generation of an agent, for the "Handoff chain" popover behind the gen pill (docs/autonomy-plan.md T4).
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
  /** An agent finished (shows its outcome line). */
  finished: NotificationRule;
  /** Any new non-blocking request (question, suggestion). */
  anyRequest: NotificationRule;
  /** An agent crashed, or the 5-hour / weekly Max usage is near its limit. */
  errors: NotificationRule;
  /** Every `milestoneEvery` milestones, counted team-wide or per agent. */
  milestones: NotificationRule & { every: number; scope: 'team' | 'agent' };
  /** 'away': only when the console is not the visible, focused tab. 'always': also while looking at it. */
  when: 'away' | 'always';
}

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  waiting: { enabled: true, sound: true },
  finished: { enabled: true, sound: false },
  anyRequest: { enabled: false, sound: false },
  errors: { enabled: false, sound: false },
  milestones: { enabled: false, sound: false, every: 5, scope: 'team' },
  when: 'away',
};

/** Subagents (docs/subagents-spec.md). The `spawn` tool's model choice, mapped server-side to explicit ids. */
/** Workers are Haiku or Sonnet only (the user's rule); the orchestrator itself can be any model. */
export type SpawnModel = 'haiku' | 'sonnet';
export const SPAWN_MODELS: Record<SpawnModel, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
};
/** The model a worker gets when `spawn` names none (docs/workers-spec.md). Its effort is medium (Haiku: low). */
export const DEFAULT_SPAWN_MODEL: SpawnModel = 'sonnet';
/** Most subagents one parent may have running at once. */
export const MAX_RUNNING_SUBAGENTS = 6;
/** Prefix of the message that carries a subagent's result to its parent: `[result from <name>]\n<text>`. */
export const RESULT_PREFIX = '[result from ';
/** Longest result text delivered to the parent; longer results are cut with a note. */
export const MAX_RESULT_CHARS = 8000;
