import type { AgentMode, AgentRole, AgentSummary, EffortLevel, PermissionMode } from './agent.js';
import type { NotificationSettings } from './graph.js';
import type { ImageInput } from './attachments.js';
import type { TranscriptItem } from './transcript.js';

export interface CreateAgentRequest {
  name: string;
  role?: AgentRole;
  /** Only with role "none". */
  customRole?: string | null;
  model?: string;
  effort?: EffortLevel;
  fallbackModel?: string | null;
  fastMode?: boolean;
  mode?: AgentMode;
  handoffThreshold?: number;
  sprite?: string;
  systemPrompt?: string;
  /** Agent id of an orchestrator, or null. */
  reportsTo?: string | null;
  /** An external agent: no process, driven over HTTP with its token (docs/external-agent.md). Create-only. */
  external?: boolean;
}

/** The answer to creating an agent. `token` is only set for an external agent (and GET /api/agents/:id/token gives it again). */
export type CreateAgentResponse = AgentSummary & { token?: string };

/** One message in an external agent's queue: what the console would have written to the agent's stdin. */
export interface ExternalQueueItem {
  seq: number;
  /** ISO timestamp of when it was queued. */
  ts: string;
  text: string;
}

export interface ExternalPendingResponse {
  items: ExternalQueueItem[];
}

export interface ExternalTokenResponse {
  agentId: string;
  token: string;
}

/** `role` and `id` are immutable. */
export type UpdateAgentRequest = Partial<Omit<CreateAgentRequest, 'role'>>;

export interface UpdateAgentResponse {
  agent: AgentSummary;
  /** True when a launch-relevant field changed while a process is running: the next message restarts it (same session) with the new flags. */
  appliesOnNextMessage: boolean;
}

export interface SendMessageRequest {
  /** May be empty when images are attached. */
  text: string;
  /** Sent to the model as image content blocks in the same user message. */
  images?: ImageInput[];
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

/** Who agents may message with the `message` tool: any agent, their own team, or only the orchestrator they report to. */
export type MessagePolicy = 'anyone' | 'team' | 'orchestrator';
export const MESSAGE_POLICIES: readonly MessagePolicy[] = ['anyone', 'team', 'orchestrator'];
export const DEFAULT_MESSAGE_POLICY: MessagePolicy = 'anyone';

export interface Settings {
  permissionMode: PermissionMode;
  /** Who agents may message. Unset in the store means 'anyone'. */
  messagePolicy: MessagePolicy;
  workspaceDir: string;
  /** Concurrency cap on agents that are starting or working. */
  maxConcurrentAgents: number;
  /**
   * Fraction of the weekly Max window (WEEKLY_CUTOFF_MIN..WEEKLY_CUTOFF_MAX, default WEEKLY_CUTOFF_DEFAULT) at which the console
   * stops every agent and refuses starts, messages and spawns until the window resets (docs/autonomy-plan.md T2).
   */
  weeklyCutoff: number;
  /** Orchestrators may retire their own workers with `team { retire }` (docs/efficiency-plan.md). Default on. */
  teamActions: boolean;
  /** A parent's `message` to its retired worker revives it first. Default on. */
  autoRevive: boolean;
  /** The one-line roster after worker reports, spawn replies and finish refusals, and the idle-team nudge. Default on. */
  rosterReminders: boolean;
  /** Desktop notification preferences (phase 4). Missing: DEFAULT_NOTIFICATIONS. */
  notifications?: NotificationSettings;
}

export type UpdateSettingsRequest = Partial<Settings>;

export interface PauseAllResponse {
  /** Number of agents that were working, starting or had queued messages, and are now stopped. */
  stopped: number;
  names: string[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

/** Header the web app sends on every change it makes (create, edit, stop, answer...). The value comes from GET /api/session. */
export const USER_SECRET_HEADER = 'x-console-secret';

export interface SessionResponse {
  /** Per-run secret for the browser UI. Only served to same-origin browser requests. */
  secret: string;
}

export interface ResumeResponse {
  /** Messages that agents sent while everything was paused and that are now delivered. */
  released: number;
}
