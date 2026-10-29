/** Agent configuration and live status types. Later phases extend these. */

export type AgentRole = 'orchestrator' | 'governor' | 'worker';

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
  /** Explicit model id, e.g. "claude-haiku-5-5". Never an alias. */
  model: string;
  effort: EffortLevel;
  mode: AgentMode;
  /** Context size (tokens) at which the server starts a handoff to a new generation. */
  handoffThreshold: number;
  /** Sprite id from assets/sprites.json. */
  sprite: string;
  /** Role prompt: goes into --append-system-prompt (or into the short system prompt in ultra mode). */
  systemPrompt: string;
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
  /** Messages waiting for a free working slot (concurrency cap). */
  queued: number;
  /** Stderr tail or message when state is "error". */
  error: string | null;
  /** ISO timestamp of the last change. */
  updatedAt: string;
}

export interface AgentSummary {
  config: AgentConfig;
  status: AgentStatus;
}
