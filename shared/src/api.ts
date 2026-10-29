import type { AgentMode, AgentRole, AgentSummary, EffortLevel, PermissionMode } from './agent.js';
import type { TranscriptItem } from './transcript.js';

export interface CreateAgentRequest {
  name: string;
  role?: AgentRole;
  model?: string;
  effort?: EffortLevel;
  mode?: AgentMode;
  handoffThreshold?: number;
  sprite?: string;
  systemPrompt?: string;
}

/** `role` and `id` are immutable. */
export type UpdateAgentRequest = Partial<Omit<CreateAgentRequest, 'role'>>;

export interface UpdateAgentResponse {
  agent: AgentSummary;
  /** True when a launch-relevant field (model, effort, mode, systemPrompt) changed while a process is running; applies on the next process start. */
  appliesOnNextStart: boolean;
}

export interface SendMessageRequest {
  text: string;
}

export interface SendMessageResponse {
  /** True when the message is waiting for a free working slot rather than sent to the process. */
  queued: boolean;
  agent: AgentSummary;
}

export interface TranscriptResponse {
  items: TranscriptItem[];
  /** Highest seq stored for this agent (0 if none). Pass as `after` to poll. */
  lastSeq: number;
}

export interface Settings {
  permissionMode: PermissionMode;
  workspaceDir: string;
  /** Concurrency cap on agents that are starting or working. */
  maxConcurrentAgents: number;
}

export type UpdateSettingsRequest = Partial<Settings>;

export interface ApiErrorBody {
  error: { code: string; message: string };
}
