import type { AgentPosition, FinishedInfo } from './graph.js';
import type { Board } from './inbox.js';

/** Agent configuration and live status types. */

/**
 * - orchestrator / worker / reviewer: the three real roles (each has a default role prompt on the server)
 * - none: no role; `customRole` holds an optional display name (e.g. "Scribe")
 */
export type AgentRole = 'orchestrator' | 'worker' | 'reviewer' | 'none';

/** Values accepted by the CLI's `--effort` flag. */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** 'lean': the short tool list and none of the user's CLAUDE.md, memory or git instructions (about 6K prompt tokens per request). 'off': full Claude Code (about 27K). */
export type AgentMode = 'off' | 'lean';

/** Global permission switch. Values accepted by the CLI's `--permission-mode`. */
export type PermissionMode = 'acceptEdits' | 'auto' | 'bypassPermissions' | 'manual' | 'dontAsk' | 'plan';

export interface AgentConfig {
  id: string;
  name: string;
  role: AgentRole;
  /** Display name for role "none"; null otherwise. */
  customRole: string | null;
  /** Explicit model id, e.g. "claude-haiku-5-5". Never an alias. */
  model: string;
  /** Null: medium. */
  effort: EffortLevel | null;
  /** Passed as --fallback-model: tried when the model is overloaded or unavailable. Null: none. */
  fallbackModel: string | null;
  /** Fast mode (Opus only). Ignored for models without supportsFastMode. */
  fastMode: boolean;
  mode: AgentMode;
  /** Context size (tokens) at which the server starts a handoff to a new generation. */
  handoffThreshold: number;
  /** The orchestrator this agent reports to (agent id), or null. An agent that is not itself an orchestrator is then that orchestrator's worker. */
  reportsTo: string | null;
  /** Sprite id from assets/sprites.json. */
  sprite: string;
  /** Working folder override (absolute path). Null: the global workspaceDir. Applies from the agent's next process start. */
  cwd: string | null;
  /** Role prompt: goes into --append-system-prompt. Empty: the server uses the role's default prompt. */
  systemPrompt: string;
  /** Where the user dragged it on the graph; null or missing: auto layout. */
  position?: AgentPosition | null;
  /**
   * Set for a worker: its parent, the orchestrator it works for. It stays alive after each report until the parent delivers. Set by
   * `spawn`, and for an agent the user made that is not an orchestrator and reports to one. Null or missing: a top-level agent.
   */
  spawnedBy?: string | null;
  /** True for an agent created by `spawn` (the "sub" tag, the automatic sprite and name). False or missing: the user made it. */
  spawned?: boolean;
}

/**
 * - idle: created, no process has ever been started
 * - starting: process spawned, nothing received yet
 * - working: from `send` until the matching `result` event
 * - waiting: process alive, between turns
 * - stopped: no process (stopped by the user, exited, or the server restarted)
 * - error: the process crashed; `error` holds the stderr tail
 */
export type AgentState = 'idle' | 'starting' | 'working' | 'waiting' | 'stopped' | 'error';

/**
 * Why a turn was cut short; the console continues it on the same session (pause: on Resume; limit: when the usage limit lifts;
 * outage: when Claude can be reached again, after a sign-out or a lost connection; restart: shortly after the server started
 * again; stall: at once; error: after a minute).
 */
export type InterruptCause = 'pause' | 'limit' | 'outage' | 'restart' | 'stall' | 'error';

/**
 * What an agent is really doing (AgentStatus.work):
 * - idle: never started
 * - queued: messages wait for it and it cannot take them yet (worker slot, end of a turn)
 * - starting / working: a turn is running
 * - ready: between turns, has talked before
 * - reported: a worker that delivered its result and owes none
 * - delivered: a top-level agent that handed in its report (`deliver`) and has taken up nothing since: it waits for the user
 * - asking: a worker waiting for its parent's answer to its question
 * - paused: paused by the user (on its own or the whole team)
 * - interrupted: a turn was cut short and waits to be continued (see `interrupted`)
 * - limit: Claude cannot be used right now (a usage limit, a sign-out, no connection: UsageSummary.limit says which) and the agent has work waiting
 * - stopped: the user stopped it
 * - error: it failed
 * - finished: on the Completed shelf
 */
export type WorkState =
  | 'idle'
  | 'queued'
  | 'starting'
  | 'working'
  | 'ready'
  | 'reported'
  | 'delivered'
  | 'asking'
  | 'paused'
  | 'interrupted'
  | 'limit'
  | 'stopped'
  | 'error'
  | 'finished';

export interface AgentStatus {
  agentId: string;
  state: AgentState;
  /** Generation number, starting at 1; increments on each handoff. */
  generation: number;
  sessionId: string | null;
  /** Current context size: input + cache_creation + cache_read of the last main-loop assistant message. */
  contextTokens: number;
  contextWindow: number | null;
  handoffThreshold: number;
  /** Tokens used across all generations (all four usage kinds, from result.modelUsage deltas). */
  tokensUsedTotal: number;
  /** Tokens used by the current generation only. */
  tokensThisGen: number;
  /** Estimated cost across all generations (not billing on a Max plan). */
  costUsd: number;
  /** Fast mode as reported by the CLI (`fast_mode_state` / `fast_mode_disabled_reason`); null until the first event. */
  fastMode: { state: string; reason: string | null } | null;
  /**
   * Messages stored for the agent that it has not read yet: waiting for a worker slot, a pause, a usage limit, the end of a turn
   * before a config-change restart, or written to the process and not yet taken up by it.
   */
  queued: number;
  /** Paused by the user on its own (the team pause is UsageSummary.teamPaused): a running turn is stopped and continued on Resume; messages wait. */
  paused: boolean;
  /** What the agent is really doing, for the status line. Derived by the server from everything below it. */
  work: WorkState;
  /** For 'interrupted': why (pause | limit | outage | restart | stall | error). Null otherwise. */
  interrupted: InterruptCause | null;
  /** The agent's board (its work items, the `board` tool); null until it adds some. */
  board: Board | null;
  /** Stderr tail or message when state is "error". */
  error: string | null;
  /** ISO timestamp of the last change. */
  updatedAt: string;
}

export interface AgentSummary {
  /** Over /ws, `agent.updated` leaves out `config.systemPrompt` unless the config changed; REST lists and snapshots always carry it. Merge, do not replace. */
  config: AgentConfig;
  status: AgentStatus;
  /**
   * Set when the agent finished: it sits on the Completed shelf instead of the graph. Null or missing: active. No agent finishes
   * itself: the user marks a top-level agent finished, a parent retires its workers.
   */
  finished?: FinishedInfo | null;
  /** Top-level agents: its latest delivery (the report of its last round). Null or missing: it has not delivered yet. */
  delivered?: FinishedInfo | null;
  /**
   * Orchestrators: how many rounds in a row it has started on its own (the console sent it on with its own next step) since the
   * user last wrote to it. 0 or missing: it is on the user's request. Never above Settings.autoRounds.
   */
  selfRound?: number;
  /**
   * Workers: true once the worker has delivered at least one result to its parent and is idle again
   * (not working on a follow-up). Missing: false. A worker stays alive after reporting until its parent delivers.
   */
  reported?: boolean;
  /** Workers: how many results (`[result from <name>]`) it has delivered so far. Missing: 0. */
  reports?: number;
  /**
   * Workers: true while it owes its parent a result (it was given a task or a follow-up, or it asked its parent a question, and has
   * not reported since). Only owing workers hold their parent's `deliver` up. Missing: false.
   */
  owes?: boolean;
}
