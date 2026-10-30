/**
 * Raw `claude -p --output-format stream-json --verbose` events, as measured in
 * docs/research/mcp-overhead.md (CLI 2.1.285). Only fields we use are typed; everything
 * else is left loose on purpose because the CLI adds fields between versions.
 */

export interface CliUsage {
  input_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  output_tokens: number;
  service_tier?: string;
  [key: string]: unknown;
}

export interface CliModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD: number;
  contextWindow: number;
  maxOutputTokens: number;
  canonicalModel?: string;
}

// ---- content blocks ----

export interface CliThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature?: string;
}

export interface CliTextBlock {
  type: 'text';
  text: string;
}

export interface CliToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
  caller?: { type: string };
}

export interface CliToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string | Array<{ type: string; text?: string; [key: string]: unknown }>;
  is_error?: boolean;
}

export type CliAssistantBlock = CliThinkingBlock | CliTextBlock | CliToolUseBlock;
export type CliUserBlock = CliTextBlock | CliToolResultBlock | CliImageBlock;

// ---- events ----

interface CliEventBase {
  session_id?: string;
  uuid?: string;
  /** null for the main loop; set for subagent events. */
  parent_tool_use_id?: string | null;
  timestamp?: string;
}

/** Emitted at the start of EVERY turn, not just process start. */
export interface CliSystemInit extends CliEventBase {
  type: 'system';
  subtype: 'init';
  model: string;
  permissionMode: string;
  tools: string[];
  mcp_servers: Array<{ name: string; status: string; source?: string }>;
  apiKeySource?: string;
  claude_code_version?: string;
  skills?: string[];
  slash_commands?: string[];
}

/** Each content block of one API response arrives as its own event sharing `message.id`. Dedupe by it. */
export interface CliAssistantEvent extends CliEventBase {
  type: 'assistant';
  message: {
    id: string;
    model: string;
    role: 'assistant';
    content: CliAssistantBlock[];
    usage: CliUsage;
    stop_reason?: string | null;
  };
  request_id?: string;
}

export interface CliUserEvent extends CliEventBase {
  type: 'user';
  message: { role: 'user'; content: string | CliUserBlock[] };
  /** True for echoes produced by --replay-user-messages. */
  isReplay?: boolean;
  tool_use_result?: unknown;
}

export interface CliResultEvent extends CliEventBase {
  type: 'result';
  subtype: string; // "success" | "error_max_turns" | ...
  is_error: boolean;
  result?: string;
  num_turns: number;
  stop_reason?: string | null;
  terminal_reason?: string;
  duration_ms?: number;
  duration_api_ms?: number;
  ttft_ms?: number;
  /** Per-turn usage, summed over all API calls of the turn (over-counts context). */
  usage: CliUsage;
  /** Cumulative for the whole process, keyed by model id. */
  modelUsage?: Record<string, CliModelUsage>;
  /** Cumulative for the whole process. */
  total_cost_usd?: number;
  permission_denials?: unknown[];
  /** Set to "compact" for the result of a /compact command. */
  local_command?: string;
  queued_turn_count?: number;
  result_index?: number;
}

export interface CliRateLimitWindow {
  /** 0..1 */
  utilization: number;
  resetsAt: number | string;
  [key: string]: unknown;
}

/** Emitted once per turn. Carries the real Max-plan usage windows. */
export interface CliRateLimitEvent extends CliEventBase {
  type: 'rate_limit_event';
  rate_limit_info?: {
    status?: string;
    unifiedWindows?: {
      five_hour?: CliRateLimitWindow;
      seven_day?: CliRateLimitWindow;
      [key: string]: CliRateLimitWindow | undefined;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CliSystemStatus extends CliEventBase {
  type: 'system';
  subtype: 'status';
  /** "compacting" while compacting, null when finished. */
  status: string | null;
  compact_result?: string;
}

export interface CliSystemCompactBoundary extends CliEventBase {
  type: 'system';
  subtype: 'compact_boundary';
  compact_metadata: {
    trigger: string; // "manual" | "auto"
    pre_tokens: number;
    post_tokens: number;
    cumulative_dropped_tokens?: number;
    duration_ms?: number;
    [key: string]: unknown;
  };
}

/** Other system events (thinking_tokens, commands_changed, ...): ignorable. */
export interface CliSystemOther extends CliEventBase {
  type: 'system';
  subtype: string;
  [key: string]: unknown;
}

/** Only emitted with --include-partial-messages. Wraps raw API streaming events (message_start, content_block_delta, ...). */
export interface CliStreamEvent extends CliEventBase {
  type: 'stream_event';
  event: {
    type: string;
    index?: number;
    message?: { id?: string; usage?: Partial<CliUsage> };
    content_block?: { type: string; [key: string]: unknown };
    delta?: { type: string; text?: string; thinking?: string; partial_json?: string; [key: string]: unknown };
    /** On message_delta: the final usage of the message (output_tokens is final here). */
    usage?: Partial<CliUsage>;
  };
}

export type CliEvent =
  | CliSystemInit
  | CliSystemStatus
  | CliSystemCompactBoundary
  | CliAssistantEvent
  | CliUserEvent
  | CliResultEvent
  | CliRateLimitEvent
  | CliStreamEvent;

/** What a parser may see: the known union plus unknown system subtypes. */
export type CliRawEvent = CliEvent | CliSystemOther;

/** Message written to the CLI's stdin in stream-json input mode. One JSON object per line. */
export interface CliImageBlock {
  type: 'image';
  source: { type: 'base64'; media_type: string; data: string };
}

export interface CliInputMessage {
  type: 'user';
  message: { role: 'user'; content: string | Array<CliTextBlock | CliImageBlock> };
}
