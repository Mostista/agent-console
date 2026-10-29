/** One Max-plan usage window from `rate_limit_event.rate_limit_info.unifiedWindows`. */
export interface UsageWindow {
  /** 0..1 */
  utilization: number;
  /** ISO timestamp. */
  resetsAt: string;
}

export interface UsageWindows {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  /** ISO timestamp of the latest rate_limit_event, or null if none has been seen. */
  updatedAt: string | null;
}

export interface AgentUsage {
  agentId: string;
  name: string;
  tokensUsedTotal: number;
  tokensThisGen: number;
  costUsd: number;
  /** input-side + output tokens of requests in the past hour. */
  pastHourTokens: number;
}

export interface UsageSummary {
  /** Sum over all agents of per-request (input + cache_creation + cache_read + output) in the past hour. */
  pastHourTokens: number;
  windows: UsageWindows;
  perAgent: AgentUsage[];
}
