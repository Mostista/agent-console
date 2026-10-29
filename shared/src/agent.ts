/** Agent configuration and live status types. Later phases extend these. */

export type AgentRole = 'orchestrator' | 'governor' | 'worker';

/** Values accepted by the CLI's `--effort` flag. */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Token-overhead mode (BUILD-PLAN 2.1): full Claude Code, lean tool set, or experimental ultra-lean. */
export type AgentMode = 'off' | 'lean' | 'ultra';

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
  systemPrompt: string;
}

export type AgentState =
  | 'idle'
  | 'working'
  | 'waiting' // blocked on a request to the user
  | 'paused'
  | 'done'
  | 'error';

export interface AgentStatus {
  agentId: string;
  state: AgentState;
  /** Generation number, starting at 1; increments on each handoff. */
  generation: number;
  /** Current context size: input + cache_creation + cache_read of the last main-loop assistant event. */
  contextTokens: number;
  contextWindow: number | null;
  /** Tokens used across all generations (from result.modelUsage). */
  tokensUsed: number;
  costUsd: number;
  milestonesDone: number;
  milestonesTotal: number;
  pendingRequests: number;
  /** ISO timestamp of the last state change. */
  updatedAt: string;
}
