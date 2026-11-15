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

/** Which tools a top-level orchestrator gets: 'coordinator' is Read, Glob, Grep, Bash only (docs/efficiency-plan.md, decision 6); 'solo' (eval control arm) is the full list without the console's spawn and team tools. */
export type OrchestratorTools = 'full' | 'coordinator' | 'solo';
export const ORCHESTRATOR_TOOLS: readonly OrchestratorTools[] = ['full', 'coordinator', 'solo'];
/** Prompt cache lifetime of spawned workers. */
export type WorkerCacheTtl = '1h' | '5m';
export const WORKER_CACHE_TTLS: readonly WorkerCacheTtl[] = ['1h', '5m'];
/** Prompt cache lifetime of top-level agents (cycle 2). */
export type OrchestratorCacheTtl = '1h' | '5m';
export const ORCHESTRATOR_CACHE_TTLS: readonly OrchestratorCacheTtl[] = ['1h', '5m'];
/** `--effort` for top-level agents whose config has none. */
export type OrchestratorEffort = 'default' | 'low' | 'medium';
export const ORCHESTRATOR_EFFORTS: readonly OrchestratorEffort[] = ['default', 'low', 'medium'];
/** Opus advisor for a Sonnet orchestrator. */
export type OrchestratorAdvisor = 'off' | 'opus';
export const ORCHESTRATOR_ADVISORS: readonly OrchestratorAdvisor[] = ['off', 'opus'];
/** Model for new orchestrators (cycle 3); an agent's own model setting wins. */
export type OrchestratorModel = 'claude-opus-5-5' | 'claude-sonnet-5-5';
export const ORCHESTRATOR_MODELS: readonly OrchestratorModel[] = ['claude-opus-5-5', 'claude-sonnet-5-5'];
/** Independent check of the brief on the first finish (cycle 3). */
export type EvaluatorMode = 'off' | 'firstFinish';
export const EVALUATOR_MODES: readonly EvaluatorMode[] = ['off', 'firstFinish'];
/** `--effort` for workers whose config has none (cycle 3). */
export type WorkerEffort = 'default' | 'low' | 'medium';
export const WORKER_EFFORTS: readonly WorkerEffort[] = ['default', 'low', 'medium'];
/** Cycle 4: hard cap on live workers per orchestrator in the `spawn` handler; 0 is off. */
export type WorkerCap = 0 | 1 | 2 | 3 | 6;
export const WORKER_CAPS: readonly WorkerCap[] = [0, 1, 2, 3, 6];
/** Cycle 4: 'outline' puts a one-screen outline of a seeded work folder into the worker's brief. */
export type RepoDigestMode = 'off' | 'outline';
export const REPO_DIGEST_MODES: readonly RepoDigestMode[] = ['off', 'outline'];
/** Cycle 5: the model of build and test workers. 'auto' lets the orchestrator's `spawn` choose (default Sonnet). */
export type WorkerModelMode = 'auto' | 'sonnet' | 'haiku';
export const WORKER_MODEL_MODES: readonly WorkerModelMode[] = ['auto', 'sonnet', 'haiku'];
/** briefLimit: 0 is off, otherwise MIN..MAX characters of `spawn.task`. */
export const BRIEF_LIMIT_MIN = 300;
export const BRIEF_LIMIT_MAX = 4000;
/** gate: what runs the checks. */
export type GateMode = 'off' | 'report' | 'report+finish';
export const GATE_MODES: readonly GateMode[] = ['off', 'report', 'report+finish'];
export const GATE_COMMAND_MAX = 500;
/** ownership: a write outside `spawn.owns` is allowed (off), warned about, or denied. */
export type OwnershipMode = 'off' | 'warn' | 'block';
export const OWNERSHIP_MODES: readonly OwnershipMode[] = ['off', 'warn', 'block'];
/** workerMaxTurns: 0 is off, otherwise MIN..MAX. A single worker may also get its own cap from `spawn` (1..SPAWN_MAX_TURNS_MAX). */
export const WORKER_MAX_TURNS_MIN = 5;
export const WORKER_MAX_TURNS_MAX = 500;
export const SPAWN_MAX_TURNS_MAX = 500;

/** Third-party token savers (docs/token-tools.md). */
export interface TokenTools {
  /** Caveman terse-style text appended to worker prompts. */
  caveman: boolean;
  /** rtk PreToolUse Bash hook in the per-agent settings file (only when rtk.exe was found). */
  rtk: boolean;
}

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
  /** Tools of top-level orchestrators. Default 'coordinator'. */
  orchestratorTools: OrchestratorTools;
  /** '5m' sets CLAUDE_CODE_PROMPT_CACHE_TTL=5m for spawned workers. Default '5m'. */
  workerCacheTtl: WorkerCacheTtl;
  /** `--max-turns` for spawned workers; 0 is off (default). */
  workerMaxTurns: number;
  /** Default both off. */
  tokenTools: TokenTools;
  /** '5m' sets CLAUDE_CODE_PROMPT_CACHE_TTL=5m for top-level agents too. Default '1h'. */
  orchestratorCacheTtl: OrchestratorCacheTtl;
  /** `--effort` for top-level agents whose config has none. Default 'default' (none). */
  orchestratorEffort: OrchestratorEffort;
  /** Opus advisor for a Sonnet orchestrator, if the CLI exposes it headless. Default 'off'. */
  orchestratorAdvisor: OrchestratorAdvisor;
  /** `spawn { items }` sets owner and `doing`; `finish` closes; no solo board turns. Default on. */
  boardAuto: boolean;
  /** Playbook: check the app with text or DOM first, at most one small screenshot. Default on. */
  textFirstChecks: boolean;
  /** Soft cap on `spawn.task` characters; 0 is off (default), otherwise BRIEF_LIMIT_MIN..BRIEF_LIMIT_MAX. */
  briefLimit: number;
  /**
   * The typed report: workers report under Done, Verified, Files, Open, For siblings; a missing Verified gets one bounce, and the
   * console parses the report. The structured `spawn` fields (goal/owns/given/done/check) reach the worker whatever this says. Default on.
   */
  briefSchema: boolean;
  /** Runs the brief's `check` on report and `gateCommand` on finish. Default 'report'. */
  gate: GateMode;
  /** Team-level command run on `finish` when `gate` is 'report+finish'. Up to GATE_COMMAND_MAX characters; default empty. */
  gateCommand: string;
  /** A write outside `spawn.owns` warns or is denied. Default 'block'. */
  ownership: OwnershipMode;
  /** `spawn { kind: 'review' }`: a read-only reviewer. Default off. */
  reviewWorkers: boolean;
  /** `spawn { kind: 'tests' }`: writes an acceptance script from the brief and contract only. Default off. */
  testWriter: boolean;
  /** Two orchestrator turns with no board, file or worker change get one nudge. Default on. */
  stallRule: boolean;
  /** Orchestrator chat claiming done while a worker is working gets one nudge. Default on. */
  claimGuard: boolean;
  /** `team { shapes: true }` returns the three team shapes. Default off. */
  teamShapes: boolean;
  /** Model for new orchestrators; an agent's own model wins. Default 'claude-sonnet-5-5'. */
  orchestratorModel: OrchestratorModel;
  /** A finish while own workers are running answers 'waiting' instead of an error. Default on. */
  finishWaits: boolean;
  /** A reviewer gets the check command and a headless page check; PASS without a run becomes FIX. Default on. */
  reviewerRuns: boolean;
  /** 'firstFinish': a fresh read-only Sonnet process checks the brief against the files on the first finish. Default 'off'. */
  evaluator: EvaluatorMode;
  /** With the advisor on, the playbook asks for one advisor call before the plan and one before finish. Default off. */
  advisorPrompt: boolean;
  /** `--effort` for workers whose config has none. Default 'default' (none). */
  workerEffort: WorkerEffort;
  /** Playbook: a short scaling table (do it yourself, one worker, two or three workers). Default off. */
  scalingRules: boolean;
  /** Hard cap on an orchestrator's live workers (0, 1, 2, 3 or 6); `spawn` past it starts nobody. 0 is off (default). */
  workerCap: WorkerCap;
  /** On `spawn`, the console runs the brief's `check` once before the worker starts and reports a vacuous or broken one. Default off. */
  redFirstCheck: boolean;
  /** With the typed report on, a report must show one evidence line per `done` bullet; a miss bounces once. Default off. */
  doneEvidence: boolean;
  /** A top-level agent with no workers that ends a working turn without calling `finish`, with nothing running and no question open, gets one console line asking it to finish or say what it waits for. On by default since cycle 4 (docs/evals/cycle4.md: finish called in 5 of 5 runs against 1 of 6). */
  finishNudge: boolean;
  /** Workers are told to create files with the Write tool, never through a Bash heredoc (long heredocs fail and the file is written twice). Off by default (cycle 5). */
  workerWriteHint: boolean;
  /** Build workers get the console's page check helper in the work folder and are told to use it instead of looking for a browser or writing test scripts. Off by default (cycle 5). */
  workerCheckHint: boolean;
  /** Workers end with a short report (what was done, what was verified, what is open) instead of the five-heading one. Off by default (cycle 5). */
  briefReports: boolean;
  /** The playbook tells the orchestrator to check the finished whole once and not to re-check what a worker reported as verified. Off by default (cycle 5). */
  verifyOnce: boolean;
  /** The playbook tells the orchestrator to retire its workers in one `team` call at the end instead of one by one as they report. Off by default (cycle 5). */
  lateRetire: boolean;
  /** Worker reports are held until every running worker of the same parent has reported, then delivered as one message, so the parent wakes once. Off by default (cycle 5). */
  reportBatch: boolean;
  /** The console appends the user's request to every brief, and the playbook tells the orchestrator to write only what is specific to the worker's piece. Off by default (cycle 5). */
  briefAttach: boolean;
  /** The playbook tells the orchestrator to group the pieces into as few workers as keeps their files disjoint (two for up to eight small pieces, at most three) instead of one worker per piece. Off by default (cycle 5). */
  leanTeam: boolean;
  /** A Bash command too long for Git Bash on Windows (its runtime cuts a quoted argument at 8,186 characters, so the command fails and is sent again) is moved into a file by a PreToolUse hook and sourced from there. Off by default (cycle 5). */
  longBashFix: boolean;
  /** Workers are told to write the smallest code that meets the brief (worker-built apps were 1.1 to 1.9 times the size of the same app built by one agent). Off by default (cycle 5). */
  workerLeanCode: boolean;
  /** 'outline': a seeded work folder gets a one-screen outline in the worker's brief. Default 'off'. */
  repoDigest: RepoDigestMode;
  /** 'sonnet' or 'haiku' forces that model for every build and tests worker, whatever the orchestrator passed to `spawn`; review workers keep the orchestrator's choice. 'auto' (default) lets the orchestrator choose. Cycle 5. */
  workerModel: WorkerModelMode;
  /** Read-only: whether rtk.exe was found at startup. Not accepted by PATCH. */
  tokenToolsStatus?: { rtk: 'ready' | 'missing' };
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
