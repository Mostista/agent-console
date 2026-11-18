import type { AgentMode, AgentRole, AgentSummary, EffortLevel, PermissionMode } from './agent.js';
import type { NotificationSettings } from './graph.js';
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
}

/** `role` and `id` are immutable. */
export type UpdateAgentRequest = Partial<Omit<CreateAgentRequest, 'role'>>;

export interface UpdateAgentResponse {
  agent: AgentSummary;
  /** True when a launch-relevant field changed while a process is running: the next message restarts it (same session) with the new flags. */
  appliesOnNextMessage: boolean;
}

export interface SendMessageResponse {
  /** True when the message is stored and waits: for a worker slot, a pause, a usage limit or the end of the current turn. */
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

/** The model and effort a spawned worker starts with until the user picks others in Settings. */
export const DEFAULT_WORKER_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_WORKER_EFFORT: EffortLevel = 'medium';
/** How many workers may be starting or working at once until the user picks another number. */
export const DEFAULT_MAX_CONCURRENT = 8;

/** Everything the user can change in the Settings page. Behaviour that is not listed here has no switch. */
export interface Settings {
  permissionMode: PermissionMode;
  messagePolicy: MessagePolicy;
  workspaceDir: string;
  /** Caps workers (agents with a parent) that are starting or working; the rest wait for a slot. Agents you talk to always run. */
  maxConcurrentAgents: number;
  /**
   * Fraction of the weekly Max window (WEEKLY_CUTOFF_MIN..WEEKLY_CUTOFF_MAX) at which the console stops starting turns
   * until the window resets.
   */
  weeklyCutoff: number;
  /** The model every spawned worker runs on: the id of a model in MODELS. */
  workerModel: string;
  /** `--effort` of every spawned worker. */
  workerEffort: EffortLevel;
  /**
   * How many rounds in a row an orchestrator starts on its own: after it delivers, the console sends it on with its own next step
   * this many times, then it waits for the user. Every message from the user starts the count again. 0: it always waits.
   * AUTO_ROUNDS_MIN..AUTO_ROUNDS_MAX.
   */
  autoRounds: number;
  /** Desktop notification preferences. Missing: DEFAULT_NOTIFICATIONS. */
  notifications?: NotificationSettings;
}

export const AUTO_ROUNDS_MIN = 0;
export const AUTO_ROUNDS_MAX = 10;
export const DEFAULT_AUTO_ROUNDS = 3;

export type UpdateSettingsRequest = Partial<Settings>;

export interface PauseAllResponse {
  /** Number of agents whose running turn was interrupted (they continue on Resume all). */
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
  /** Messages that were held while everything was paused and are now delivered. */
  released: number;
}
