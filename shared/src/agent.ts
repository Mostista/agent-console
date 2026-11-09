import type { AgentPosition, FinishedInfo } from './graph.js';
import type { Board } from './inbox.js';

/** Agent configuration and live status types. Later phases extend these. */

/**
 * - orchestrator / worker / reviewer: the three real roles (each has a default role prompt on the server)
 * - none: no role; `customRole` holds an optional display name (e.g. "Scribe")
 * - governor: internal, for the periodic team review (phase 5); never offered in pickers
 */
export type AgentRole = 'orchestrator' | 'worker' | 'reviewer' | 'none' | 'governor';

/** Values accepted by the CLI's `--effort` flag. */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Token-overhead mode (BUILD-PLAN 2.1): full Claude Code, lean tool set, or experimental ultra-lean. */
export type AgentMode = 'off' | 'lean' | 'ultra';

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
  /** Null: the agent has no effort of its own; the launcher uses the setting orchestratorEffort / workerEffort, else medium. */
  effort: EffortLevel | null;
  /** Passed as --fallback-model: tried when the model is overloaded or unavailable. Null: none. */
  fallbackModel: string | null;
  /** Fast mode (Opus only). Ignored for models without supportsFastMode. */
  fastMode: boolean;
  mode: AgentMode;
  /** Context size (tokens) at which the server starts a handoff to a new generation. */
  handoffThreshold: number;
  /** The orchestrator this agent reports to (agent id), or null. Decides where its requests and messages go. */
  reportsTo: string | null;
  /** Sprite id from assets/sprites.json. */
  sprite: string;
  /** Working folder override (absolute path). Null: the global workspaceDir. Applies from the agent's next process start. */
  cwd: string | null;
  /** Role prompt: goes into --append-system-prompt (or into the short system prompt in ultra mode). Empty: the server uses the role's default prompt. */
  systemPrompt: string;
  /** Where the user dragged it on the graph; null or missing: auto layout (phase 4). */
  position?: AgentPosition | null;
  /** Set for a worker (subagent): the agent that spawned it. It stays alive after each report until the parent finishes (docs/workers-spec.md). Null or missing: created by the user. */
  spawnedBy?: string | null;
  /**
   * An external agent has no CLI process: something outside the console (a Claude Code session, a script) drives it over HTTP with
   * its agent token, the same endpoints console-mcp calls (docs/external-agent.md). What the console would write to its stdin is
   * queued instead and fetched with GET /api/console/pending. Missing or false: a normal agent.
   */
  external?: boolean;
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

export interface AgentStatus {
  agentId: string;
  state: AgentState;
  /** Generation number, starting at 1; increments on each handoff (phase 6). */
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
  /** Messages waiting for a free working slot (concurrency cap) or for the current turn to end before a config-change restart. */
  queued: number;
  /** Paused by the user: the current turn finishes, then every incoming message is held until Resume. */
  paused: boolean;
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
  /** Set when the agent finished: it sits on the Completed shelf instead of the graph. Null or missing: active (phase 4). */
  finished?: FinishedInfo | null;
  /**
   * Workers (docs/workers-spec.md): true once the worker has delivered at least one result to its parent and is idle again
   * (not working on a follow-up). Missing: false. A worker stays alive after reporting until its parent finishes.
   */
  reported?: boolean;
  /** Workers: how many results (`[result from <name>]`) it has delivered so far. Missing: 0. */
  reports?: number;
  /**
   * Setting redFirstCheck: what the console found when it ran the worker's brief `check` before the worker started. 'vacuous': it
   * passed with no work done; 'broken': it could not run; 'red': it failed, as it should. Missing: not run.
   */
  startCheck?: 'vacuous' | 'broken' | 'red';
}
