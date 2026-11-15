import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONSOLE_SERVER,
  DEFAULT_MESSAGE_POLICY,
  DEFAULT_NOTIFICATIONS,
  MAX_RUNNING_SUBAGENTS,
  MESSAGE_POLICIES,
  BRIEF_LIMIT_MAX,
  BRIEF_LIMIT_MIN,
  GATE_COMMAND_MAX,
  GATE_MODES,
  ORCHESTRATOR_ADVISORS,
  EVALUATOR_MODES,
  ORCHESTRATOR_CACHE_TTLS,
  ORCHESTRATOR_MODELS,
  WORKER_EFFORTS,
  WORKER_CAPS,
  REPO_DIGEST_MODES,
  WORKER_MODEL_MODES,
  ORCHESTRATOR_EFFORTS,
  ORCHESTRATOR_TOOLS,
  OWNERSHIP_MODES,
  SPAWN_MAX_TURNS_MAX,
  SPAWN_MODELS,
  WEEKLY_CUTOFF_DEFAULT,
  WEEKLY_CUTOFF_MAX,
  WEEKLY_CUTOFF_MIN,
  WORKER_CACHE_TTLS,
  WORKER_MAX_TURNS_MAX,
  WORKER_MAX_TURNS_MIN,
  consoleToolName,
  cutoffLifts,
  cutoffPercent,
  cutoffRefusal,
  formatCutoffDate,
  pastCutoff,
  supportsFastMode,
} from '@console/shared';
import type {
  SpawnModel,
  TokenTools,
  AgentConfig,
  CompletionReport,
  CutoffState,
  FinishedInfo,
  GenerationInfo,
  NotificationSettings,
  MessagePolicy,
  Board,
  PermissionMode,
  AgentState,
  AgentStatus,
  AgentSummary,
  CreateAgentRequest,
  ExternalQueueItem,
  ImageInput,
  NewTranscriptItem,
  PauseAllResponse,
  ServerMessage,
  Settings,
  TranscriptItem,
  UpdateAgentResponse,
  UpdateSettingsRequest,
  UsageSummary,
  UsageWindow,
  UsageWindows,
} from '@console/shared';
import { ApiError, badRequest, notFound } from '../errors.js';
import { Journal } from '../journal.js';
import { ensureWorkspaceDir } from '../workspace.js';
import type { SessionRow, Store } from '../store.js';
import { parseNotifications, type AgentPatch } from '../validate.js';
import { buildSummaryReport, workedWith } from './finish.js';
import { externalizeImages, type Outgoing } from './input.js';
import { advisorModelFor, buildAgentSettings, buildLaunch, effectivePermissionMode, SOLO_PROMPT_LINE, type Launch, type LaunchLevers } from './launch.js';
import type { ParseOutput, TurnSummary } from './parser.js';
import { AgentProcess, type ProcessExit, type ProcessStatus } from './process.js';
import { DeltaBatcher } from './deltas.js';
import { REPORT_HOLD_MS, ReportBatcher, joinReports, shouldHold, type HeldReport } from './report-batch.js';
import { composePrompt } from '../console/protocol.js';
import { isBypass } from '../console/bypass.js';
import type { WorkerTurn } from '../console/nudges.js';
import type { AgentLite } from '../console/service.js';
import { buildEvaluatorPrompt, listWorkFiles, runEvaluator, type EvaluatorOutcome } from '../console/evaluator.js';
import { ROLE_DEFAULTS, effectiveRolePrompt } from './roles.js';
import { fallbackHandoffNote, formatContext, handoffAskText, handoffBlocker, handoffContinuationText, pickHandoffNote, shouldAskHandoff, type HandoffCheck } from './handoff.js';
import {
  CHECK_HELPER_MARKER,
  CHECK_HELPER_NAME,
  endedAtTurnLimit,
  formatFailureMessage,
  formatResultMessage,
  formatRoster,
  type TeamEntry,
  pickSubagentSprite,
  reportOutcome,
  subagentPrompt,
  type SpawnKind,
  taskHeadline,
  uniqueSubagentName,
  neutralizeResultText,
} from './subagent.js';

export const DEFAULT_HANDOFF_THRESHOLD = 100_000;
export const DEFAULT_MAX_CONCURRENT = 4;
/** Longest an external agent's `pending` long-poll waits. */
export const MAX_EXTERNAL_WAIT_MS = 25_000;

/**
 * Everything that is baked into a running process's command line or env. When this differs between the config
 * and the process, the process is outdated and the next message restarts it (same session, new flags).
 * `prompt` is the full appended prompt (role prompt + console protocol), `permissionMode` the global switch.
 */
export function launchSignature(config: AgentConfig, permissionMode: PermissionMode, prompt: string, levers?: unknown): string {
  return JSON.stringify([
    ...(levers === undefined ? [] : [levers]),
    config.model,
    config.effort,
    config.fallbackModel,
    config.fastMode && supportsFastMode(config.model),
    config.mode,
    prompt,
    effectivePermissionMode(permissionMode, config.spawnedBy != null),
    config.cwd,
  ]);
}

/** The console MCP server every agent gets (--mcp-config). */
export interface McpServerSpec {
  /** Executable, normally node. */
  command: string;
  /** Script and any loader flags. */
  args: string[];
  /** Base URL of this server, as the MCP process reaches it (http://127.0.0.1:<port>). */
  url: string;
}

/** What the manager asks of the console service; wired after construction because the service needs the manager too. */
export interface ConsoleHooks {
  /** Secret for one agent's console-mcp process. */
  tokenFor(agentId: string): string;
  /** The agent's process ended (stopped, crashed, or being restarted): its open permission prompts can never be answered. */
  onAgentStopped(agentId: string): void;
  /** The global switch was set to Bypass: permission prompts still waiting for the user are approved. */
  onBypassEnabled(): void;
  /** A quiet, already-handled note in the user's inbox history (e.g. a subagent's result that had nowhere to go). */
  systemNote(agentId: string, title: string, detail: string): void;
  /** A top-level agent's turn ended with nothing else queued for it; `text` is its final message (the console may turn a question in it into an inbox card). */
  onAgentIdle?(agentId: string, text: string): void;
  /** A worker's turn ended and `text` (its report, possibly empty) was delivered to its parent as `[result from <name>]`. */
  onWorkerResult?(workerId: string, parentId: string, text: string): void;
  /** A worker made a tool call (settings briefSchema, gate: the console records the files it wrote). */
  onWorkerToolCall?(workerId: string, name: string, input: Record<string, unknown>): void;
  /** A worker's tool call came back (setting ownership: the console counts the writes the owns-guard hook denied). */
  onWorkerToolResult?(workerId: string, ok: boolean, text: string): void;
  /** A top-level agent made a tool call (settings stallRule: the console notes whether the turn wrote a file). */
  onAgentToolCall?(agentId: string, name: string, input: Record<string, unknown>): void;
  /** A top-level agent's turn ended, whether or not anything else is queued for it; `text` is its final message (settings stallRule, claimGuard). */
  onAgentTurnEnd?(agentId: string, text: string): void;
  /**
   * A worker's turn ended with `text`. Null: deliver as is. `{ bounce }`: send that message to the worker instead and wait for its next
   * report. `{ text }`: deliver this text to the parent. May be a promise (the gate runs a command).
   */
  reviewWorkerReport?(workerId: string, parentId: string, text: string): { bounce: string } | { text: string } | Promise<{ bounce: string } | { text: string }> | null;
}

/** Tool that answers permission prompts when the global mode is not bypassPermissions. */
export const PERMISSION_PROMPT_TOOL = consoleToolName('approve');

export interface ManagerOptions {
  store: Store;
  dataDir: string;
  claudeExe: string;
  /** Arguments placed before the CLI flags (tests run a fake CLI through node). */
  exePrefixArgs?: readonly string[];
  readGuardHook: string;
  /**
   * Script of the PostToolUse hook that ends an agent's turn right after an accepted `finish` (see buildFinishStopHookSettings).
   * Null or omitted: no hook, so the agent writes a closing line after `finish` (the CONSOLE_FINISH_CLOSING_LINE=1 behaviour).
   */
  finishStopHook?: string | null;
  /** Text of server/prompts/caveman.md, read once at startup. Appended to worker prompts when tokenTools.caveman is on. Empty or omitted: nothing to append. */
  cavemanPrompt?: string;
  /** Full path of rtk.exe found at startup (resolveRtkExe), or null. The rtk hook is written only when this is set and tokenTools.rtk is on. */
  rtkPath?: string | null;
  /**
   * The CLI the one-shot evaluator (setting evaluator) runs, when it is not claudeExe: tests point it at a fake. Env CONSOLE_EVALUATOR_EXE does the same.
   * `evaluatorExePrefixArgs` go before its flags (default: none; with no evaluatorExe the evaluator uses claudeExe and exePrefixArgs).
   */
  evaluatorExe?: string;
  evaluatorExePrefixArgs?: readonly string[];
  /** Evaluator timeout in ms (default 120 s); tests shorten it. */
  evaluatorTimeoutMs?: number;
  /** Valid sprite ids (assets/sprites.json). */
  sprites: readonly string[];
  broadcast: (message: ServerMessage) => void;
  partialMessages?: boolean;
  /** Grace period between closing stdin and killing the process. */
  stopGraceMs?: number;
  /** Without it, agents start with no console tools (unit tests of the runtime). */
  mcpServer?: McpServerSpec;
  /** Eval control condition (see RuntimeOptions.plainAgents): also turns off the chat-question detector. Implies no mcpServer. */
  plainAgents?: boolean;
  now?: () => number;
  log?: (message: string) => void;
}

interface Runtime {
  config: AgentConfig;
  state: AgentState;
  error: string | null;
  proc: AgentProcess | null;
  session: SessionRow | null;
  contextTokens: number;
  contextWindow: number | null;
  updatedAt: string;
  lastLaunch: Launch | null;
  lastIncludesPrior: boolean | null;
  /** launchSignature of the config the current process was started with. */
  launched: string | null;
  /** Messages held back because a config change is waiting for the current turn to end. */
  deferred: Outgoing[];
  /** Set while a config-change restart is in flight. A newer `token` than the one stored cancels it. */
  restart: { token: number } | null;
  token: number;
  fastMode: { state: string; reason: string | null } | null;
  board: Board | null;
  /** Pause (one agent, or pause-all): the current turn finishes, then every incoming message goes to `held` until resume. */
  paused: boolean;
  /** The one queue for a paused agent, in arrival order. */
  held: Outgoing[];
  /** Set when the agent finished: it sits on the Completed shelf, its process is stopped and nothing is delivered to it. */
  finished: FinishedInfo | null;
  /** The agent called `finish`: its report waits for the current turn to end, then the process is stopped. */
  pendingFinish: { outcome: string; decisions: string[] } | null;
  /**
   * A worker that has a task or follow-up whose result has not been delivered to its parent yet. Set when a message is
   * sent to the worker, cleared (and persisted as result_sent) when its result, or a failure notice, is delivered.
   * Always false for agents the user made.
   */
  awaitingResult: boolean;
  /** Workers: results delivered to the parent so far (persisted as agents.reports). */
  reports: number;
  /** Workers: when the task or follow-up it is on was sent (ms, this.now); null when it owes nothing, or after a server restart. */
  workStartedAt: number | null;
  /** Tool calls seen since `workStartedAt` (the silent-worker nudge quotes it). */
  turnToolCalls: number;
  /** Workers: the text of the latest result delivered, kept for the retire report. Null before the first report and after a restart (the transcript is read then). */
  lastReport: string | null;
  /** Workers: when the latest result was delivered (ms, this.now); null before the first and after a restart. For the roster's "idle 2m". */
  lastReportAt: number | null;
  /**
   * Subagents: the parent's name as it was when the subagent was made (or first launched after a restart), used in its prompt.
   * Frozen on purpose: the prompt is part of the launch signature, and a parent that is renamed or deleted must not make a
   * subagent that is mid-turn look outdated (that would hold its messages until the turn ends).
   */
  parentName: string | null;
  /** Final text of the turn that just ended, kept until the process reports it is idle (nothing else queued). Null when the turn does not count (error, finish, subagent). */
  turnTail: string | null;
  /**
   * Threshold handoff in progress (agent/handoff.ts): the note was asked for at `askedAt` (the next turn end completes the handoff), or
   * the switch to the next generation is running (the old process is stopping, the new one starts with the note). Messages that
   * arrive meanwhile wait in `deferred` and reach the new generation.
   */
  handoff: { phase: 'asked'; askedAt: string; context: number } | { phase: 'switching' } | null;
  /** The current turn is the first one of a generation a handoff started (it reads the note): a worker's reply to it is not a report. Cleared when that turn ends. */
  handoffFirstTurn: boolean;
  /** A handoff started this generation and no turn boundary has passed since: that first boundary never asks for the next handoff. */
  handoffGrace: boolean;
  /** Tokens and cost summed over all generations. Loaded from the store on first use, then kept up to date at each turn end. */
  totals?: { tokensUsed: number; costUsd: number };
  /** The systemPrompt last broadcast in an agent.updated. Broadcasts leave the prompt out while it equals this. */
  sentPrompt?: string;
}

interface PendingMessage extends Outgoing {
  agentId: string;
}

export interface AgentInspection {
  pid: number | undefined;
  launch: Launch | null;
  cumulativeIncludesPrior: boolean | null;
}

/**
 * Owns every agent: config, lifecycle, the concurrency cap, persistence of what processes emit, and
 * broadcasting changes.
 *
 * Config changes (model, effort, fallback model, fast mode, token mode, role prompt) apply from the agent's NEXT
 * MESSAGE: a running process keeps the flags it was launched with, and when the next message finds it outdated
 * the manager stops it gracefully and starts a new one with `--resume <same session>` and the new flags (the
 * conversation is kept). A change made mid-turn applies after the current turn: messages sent in between are
 * held back until the turn ends. Name, sprite and handoff threshold take effect immediately.
 */
export class AgentManager {
  private readonly runtimes = new Map<string, Runtime>();
  private pending: PendingMessage[] = [];
  /** Per-worker --max-turns from `spawn { maxTurns }`; wins over the workerMaxTurns setting. In memory only. */
  private readonly workerTurnCaps = new Map<string, number>();
  /** The `owns` paths of each worker (from `spawn`); in memory only, like workerTurnCaps. */
  private readonly workerOwns = new Map<string, string[]>();
  /** The `kind` of each worker spawned as a reviewer or test writer (absent: a builder); in memory only, like workerTurnCaps. */
  private readonly workerKinds = new Map<string, SpawnKind>();
  /** Setting redFirstCheck: what the check of each worker's brief did before the worker started; in memory only. */
  private readonly startChecks = new Map<string, 'vacuous' | 'broken' | 'red'>();
  /** What the evaluator said about each orchestrator's first `finish` (setting evaluator); in memory, and also in data/agents/<id>/evaluator.json and as a timeline line. */
  private readonly evaluatorResults = new Map<string, EvaluatorOutcome & { at: string }>();
  private rtkMissingLogged = false;
  /** Setting reportBatch: worker reports held per parent while siblings still work, and one unref'd flush timer per parent; in memory only. */
  private readonly heldReports = { batch: new ReportBatcher(), timers: new Map<string, ReturnType<typeof setTimeout>>() };
  /** Streamed deltas leave in batches per agent (one /ws frame per ~40 ms, not per delta). */
  private readonly deltas = new DeltaBatcher((agentId, deltas) => this.opts.broadcast({ type: 'transcript.deltas', agentId, deltas }));
  /** "Past hour" token sums per agent ('*' = all agents), recomputed when that agent logs tokens or after USAGE_CACHE_MS. */
  private readonly hourCache = new Map<string, { at: number; tokens: number }>();
  /**
   * Pause-all is on. Set by pauseAll(), cleared when the user sends any message or by resumeAll(). It is not a separate
   * queue: pause-all sets the per-agent `paused` flag on every agent, and each agent's `held` list is the one queue.
   */
  private pauseAllActive = false;
  /** The agents pause-all paused. An agent the user paused on its own stays paused when a pause-all ends. */
  private readonly pausedByAll = new Set<string>();
  /**
   * The weekly cutoff (docs/autonomy-plan.md T2). Set when a rate_limit_event reports the weekly window at or above the
   * `weeklyCutoff` setting: every agent is stopped, the user's starts and messages and the agents' message/spawn tools are
   * refused, and what the console or an agent sends meanwhile waits in each agent's `held` list (like a pause-all, without
   * the paused flag). Cleared when a later event reads below the cutoff or the window's reset time has passed.
   */
  private cutoff: CutoffState | null = null;
  /** Wakes the manager at the cutoff's reset time, since no event arrives while everything is stopped. */
  private cutoffTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly store: Store;
  private readonly opts: ManagerOptions;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private windows: UsageWindows = { fiveHour: null, sevenDay: null, updatedAt: null };
  private consoleHooks: ConsoleHooks | null = null;
  private readonly journal: Journal;
  private shuttingDown = false;
  /** Long-polls of external agents (GET /api/console/pending) waiting for a message; woken when one is queued. */
  private readonly externalWaiters = new Map<string, Set<() => void>>();

  constructor(options: ManagerOptions) {
    this.opts = options;
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.journal = new Journal(options.store, options.broadcast, this.now);
    this.log = options.log ?? (() => undefined);

    // Crash recovery: processes recorded as running died with the previous server.
    const recovered = this.store.recoverAfterCrash(this.iso());
    if (recovered.length > 0) this.log(`recovered ${recovered.length} agent(s) left running by a previous server`);

    for (const row of this.store.listAgents()) {
      const session = this.store.latestSession(row.config.id) ?? null;
      this.runtimes.set(row.config.id, {
        config: row.config,
        state: row.state,
        error: row.error,
        proc: null,
        session,
        contextTokens: session?.contextTokens ?? 0,
        contextWindow: session?.contextWindow ?? null,
        updatedAt: this.iso(),
        lastLaunch: null,
        lastIncludesPrior: null,
        launched: null,
        deferred: [],
        restart: null,
        token: 0,
        fastMode: null,
        board: row.board,
        paused: false,
        held: [],
        finished: row.finished,
        pendingFinish: null,
        awaitingResult: row.config.spawnedBy != null && !row.resultSent && row.finished === null,
        reports: row.reports,
        workStartedAt: null,
        turnToolCalls: 0,
        lastReport: null,
        lastReportAt: null,
        parentName: null,
        turnTail: null,
        handoff: null,
        handoffFirstTurn: false,
        handoffGrace: false,
      });
    }

    const snap = this.store.latestUsageSnapshot();
    if (snap) {
      this.windows = {
        fiveHour: snap.fiveHourUtilization === null || !snap.fiveHourResetsAt ? null : { utilization: snap.fiveHourUtilization, resetsAt: snap.fiveHourResetsAt },
        sevenDay: snap.sevenDayUtilization === null || !snap.sevenDayResetsAt ? null : { utilization: snap.sevenDayUtilization, resetsAt: snap.sevenDayResetsAt },
        updatedAt: snap.ts,
      };
    }
    // A cutoff survives a restart: the last window on record is still past the cutoff and has not reset.
    const week = this.windows.sevenDay;
    const limit = this.getSettings().weeklyCutoff;
    if (week && pastCutoff(week, limit) && Date.parse(week.resetsAt) > this.now()) {
      this.cutoff = { utilization: week.utilization, cutoff: limit, resetsAt: week.resetsAt, since: this.windows.updatedAt ?? this.iso() };
      this.scheduleCutoffTimer();
    }
    ensureWorkspaceDir(this.getSettings().workspaceDir);
  }

  /** Connects the console service (tokens for console-mcp, cleanup when a process ends). */
  attachConsole(hooks: ConsoleHooks): void {
    this.consoleHooks = hooks;
  }

  // ---- settings ----

  getSettings(): Settings {
    const permission = this.store.getSetting('permissionMode');
    const workspace = this.store.getSetting('workspaceDir');
    const policy = this.store.getSetting('messagePolicy');
    const max = Number(this.store.getSetting('maxConcurrentAgents'));
    // CONSOLE_WEEKLY_CUTOFF is the default for a fresh data dir (verification runs that must use the whole window); the stored setting wins.
    const cutoff = Number(this.store.getSetting('weeklyCutoff') ?? process.env.CONSOLE_WEEKLY_CUTOFF);
    return {
      notifications: this.storedNotifications(),
      messagePolicy: MESSAGE_POLICIES.find((p) => p === policy) ?? DEFAULT_MESSAGE_POLICY,
      permissionMode: (permission as Settings['permissionMode'] | undefined) ?? 'bypassPermissions',
      workspaceDir: workspace ?? path.join(this.opts.dataDir, 'workspace'),
      maxConcurrentAgents: Number.isInteger(max) && max > 0 ? max : DEFAULT_MAX_CONCURRENT,
      weeklyCutoff: Number.isFinite(cutoff) && cutoff >= WEEKLY_CUTOFF_MIN && cutoff <= WEEKLY_CUTOFF_MAX ? cutoff : WEEKLY_CUTOFF_DEFAULT,
      teamActions: this.storedFlag('teamActions'),
      autoRevive: this.storedFlag('autoRevive'),
      rosterReminders: this.storedFlag('rosterReminders'),
      orchestratorTools: ORCHESTRATOR_TOOLS.find((t) => t === this.store.getSetting('orchestratorTools')) ?? 'coordinator',
      workerCacheTtl: WORKER_CACHE_TTLS.find((t) => t === this.store.getSetting('workerCacheTtl')) ?? '5m',
      workerMaxTurns: this.storedMaxTurns(),
      tokenTools: this.storedTokenTools(),
      tokenToolsStatus: { rtk: this.opts.rtkPath ? 'ready' : 'missing' },
      orchestratorCacheTtl: ORCHESTRATOR_CACHE_TTLS.find((t) => t === this.store.getSetting('orchestratorCacheTtl')) ?? '1h',
      orchestratorEffort: ORCHESTRATOR_EFFORTS.find((t) => t === this.store.getSetting('orchestratorEffort')) ?? 'low',
      orchestratorAdvisor: ORCHESTRATOR_ADVISORS.find((t) => t === this.store.getSetting('orchestratorAdvisor')) ?? 'off',
      boardAuto: this.storedFlag('boardAuto'),
      textFirstChecks: this.storedFlag('textFirstChecks'),
      briefLimit: this.storedBriefLimit(),
      briefSchema: this.storedFlag('briefSchema'),
      gate: GATE_MODES.find((t) => t === this.store.getSetting('gate')) ?? 'report',
      gateCommand: (this.store.getSetting('gateCommand') ?? '').trim().slice(0, GATE_COMMAND_MAX),
      ownership: OWNERSHIP_MODES.find((t) => t === this.store.getSetting('ownership')) ?? 'block',
      reviewWorkers: this.storedOff('reviewWorkers'),
      testWriter: this.storedOff('testWriter'),
      stallRule: this.storedFlag('stallRule'),
      claimGuard: this.storedFlag('claimGuard'),
      teamShapes: this.storedOff('teamShapes'),
      orchestratorModel: ORCHESTRATOR_MODELS.find((t) => t === this.store.getSetting('orchestratorModel')) ?? 'claude-sonnet-5-5',
      finishWaits: this.storedFlag('finishWaits'),
      reviewerRuns: this.storedFlag('reviewerRuns'),
      evaluator: EVALUATOR_MODES.find((t) => t === this.store.getSetting('evaluator')) ?? 'off',
      advisorPrompt: this.storedOff('advisorPrompt'),
      workerEffort: WORKER_EFFORTS.find((t) => t === this.store.getSetting('workerEffort')) ?? 'default',
      scalingRules: this.storedOff('scalingRules'),
      workerCap: WORKER_CAPS.find((c) => String(c) === this.store.getSetting('workerCap')) ?? 0,
      redFirstCheck: this.storedOff('redFirstCheck'),
      doneEvidence: this.storedOff('doneEvidence'),
      finishNudge: this.storedFlag('finishNudge'),
      workerWriteHint: this.storedOff('workerWriteHint'),
      workerCheckHint: this.storedOff('workerCheckHint'),
      briefReports: this.storedOff('briefReports'),
      verifyOnce: this.storedOff('verifyOnce'),
      lateRetire: this.storedOff('lateRetire'),
      reportBatch: this.storedOff('reportBatch'),
      briefAttach: this.storedOff('briefAttach'),
      leanTeam: this.storedOff('leanTeam'),
      longBashFix: this.storedOff('longBashFix'),
      workerLeanCode: this.storedOff('workerLeanCode'),
      repoDigest: REPO_DIGEST_MODES.find((t) => t === this.store.getSetting('repoDigest')) ?? 'off',
      workerModel: WORKER_MODEL_MODES.find((t) => t === this.store.getSetting('workerModel')) ?? 'auto',
    };
  }

  /** workerMaxTurns as saved: 0 (off) or WORKER_MAX_TURNS_MIN..MAX; anything else reads as off. */
  private storedMaxTurns(): number {
    const n = Number(this.store.getSetting('workerMaxTurns'));
    return Number.isInteger(n) && n >= WORKER_MAX_TURNS_MIN && n <= WORKER_MAX_TURNS_MAX ? n : 0;
  }

  /** briefLimit as saved: 0 (off) or BRIEF_LIMIT_MIN..MAX; anything else reads as off. */
  private storedBriefLimit(): number {
    const n = Number(this.store.getSetting('briefLimit'));
    return Number.isInteger(n) && n >= BRIEF_LIMIT_MIN && n <= BRIEF_LIMIT_MAX ? n : 0;
  }

  /** An on/off setting that is off until the user switches it on (reviewWorkers, testWriter, teamShapes). */
  private storedOff(key: string): boolean {
    return this.store.getSetting(key) === 'true';
  }

  /** The saved token savers; both off when nothing valid is stored. */
  private storedTokenTools(): TokenTools {
    try {
      const v = JSON.parse(this.store.getSetting('tokenTools') ?? 'null') as Partial<TokenTools> | null;
      return { caveman: v?.caveman === true, rtk: v?.rtk === true };
    } catch {
      return { caveman: false, rtk: false };
    }
  }

  /** The brief, gate and board switches (ConsoleAgents). */
  qualitySettings(): Pick<Settings, 'briefSchema' | 'gate' | 'gateCommand' | 'boardAuto' | 'briefLimit' | 'reviewWorkers' | 'testWriter' | 'stallRule' | 'claimGuard' | 'teamShapes' | 'finishWaits' | 'reviewerRuns' | 'evaluator' | 'workerCap' | 'redFirstCheck' | 'doneEvidence' | 'finishNudge' | 'workerWriteHint' | 'workerCheckHint' | 'briefReports' | 'verifyOnce' | 'lateRetire' | 'reportBatch' | 'briefAttach' | 'leanTeam' | 'repoDigest' | 'workerModel'> {
    const s = this.getSettings();
    return {
      briefSchema: s.briefSchema,
      gate: s.gate,
      gateCommand: s.gateCommand,
      boardAuto: s.boardAuto,
      briefLimit: s.briefLimit,
      reviewWorkers: s.reviewWorkers,
      testWriter: s.testWriter,
      stallRule: s.stallRule,
      claimGuard: s.claimGuard,
      teamShapes: s.teamShapes,
      finishWaits: s.finishWaits,
      reviewerRuns: s.reviewerRuns,
      evaluator: s.evaluator,
      workerCap: s.workerCap,
      redFirstCheck: s.redFirstCheck,
      doneEvidence: s.doneEvidence,
      finishNudge: s.finishNudge,
      workerWriteHint: s.workerWriteHint,
      workerCheckHint: s.workerCheckHint,
      briefReports: s.briefReports,
      verifyOnce: s.verifyOnce,
      lateRetire: s.lateRetire,
      reportBatch: s.reportBatch,
      briefAttach: s.briefAttach,
      leanTeam: s.leanTeam,
      repoDigest: s.repoDigest,
      workerModel: s.workerModel,
    };
  }

  /** The team switches (ConsoleAgents). */
  teamSettings(): Pick<Settings, 'teamActions' | 'autoRevive' | 'rosterReminders'> {
    const s = this.getSettings();
    return { teamActions: s.teamActions, autoRevive: s.autoRevive, rosterReminders: s.rosterReminders };
  }

  /** ConsoleAgents: a parent's message revived its retired worker. */
  reviveAgent(id: string, by: string): AgentSummary {
    return this.revive(id, by);
  }

  /** An on/off setting that is on until the user switches it off. */
  private storedFlag(key: 'teamActions' | 'autoRevive' | 'rosterReminders' | 'boardAuto' | 'textFirstChecks' | 'briefSchema' | 'stallRule' | 'claimGuard' | 'finishWaits' | 'reviewerRuns' | 'finishNudge'): boolean {
    return this.store.getSetting(key) !== 'false';
  }

  /** The saved notification preferences; the defaults when nothing valid is stored. */
  private storedNotifications(): NotificationSettings {
    const raw = this.store.getSetting('notifications');
    if (raw === undefined) return DEFAULT_NOTIFICATIONS;
    try {
      return parseNotifications(JSON.parse(raw));
    } catch {
      return DEFAULT_NOTIFICATIONS;
    }
  }

  /** Who agents may message (ConsoleAgents). */
  messagePolicy(): MessagePolicy {
    return this.getSettings().messagePolicy;
  }

  /** The global permission switch (ConsoleAgents). */
  permissionMode(): PermissionMode {
    return this.getSettings().permissionMode;
  }

  /**
   * Applies to processes started afterwards. A running process keeps its launch flags; the next message to an outdated
   * process restarts it on the same session, after the turn and never in the middle of one (see dispatch). A raised cap
   * drains the queue now.
   *
   * Switching to Bypass also approves the permission prompts already waiting: a blocked tool call keeps its turn open, so
   * without that the agent would never reach the turn boundary where it picks up the new flags. A prompt that a still-old
   * process raises later is approved by the console service as it arrives (the service reads the mode).
   */
  updateSettings(patch: UpdateSettingsRequest): Settings {
    if (patch.workspaceDir !== undefined) ensureWorkspaceDir(patch.workspaceDir);
    for (const [key, value] of Object.entries(patch)) this.store.setSetting(key, key === 'notifications' || key === 'tokenTools' ? JSON.stringify(value) : String(value));
    if (patch.permissionMode !== undefined && isBypass(patch.permissionMode)) this.consoleHooks?.onBypassEnabled();
    // A moved cutoff is measured against the last window on record at once: lowered under it, everything stops; raised above it, the cutoff lifts.
    if (patch.weeklyCutoff !== undefined) this.evaluateCutoff(null);
    this.drain();
    return this.getSettings();
  }

  // ---- weekly cutoff (docs/autonomy-plan.md T2) ----

  /**
   * True while the weekly cutoff is on. Checked at every gate (a start, a message, a spawn, the usage summary): no event arrives
   * while everything is stopped, so a cutoff whose reset time has passed is lifted here, and by the timer.
   */
  isCutOff(): boolean {
    if (this.cutoff && Date.parse(this.cutoff.resetsAt) <= this.now()) this.liftCutoff('the weekly window reset');
    return this.cutoff !== null;
  }

  /** The one line every refused start, message and spawn gets while cut off ("weekly cutoff: usage is at 97%, resets ..."); null otherwise. */
  cutoffRefusal(): string | null {
    if (!this.isCutOff() || !this.cutoff) return null;
    return cutoffRefusal(this.cutoff.utilization, this.cutoff.resetsAt);
  }

  /** Throws the 409 the user's side gets for a start or a message while cut off. */
  private refuseIfCutOff(): void {
    const refusal = this.cutoffRefusal();
    if (refusal) throw new ApiError(409, 'weekly_cutoff', refusal);
  }

  /** Measures the last weekly window on record against the setting; enters or lifts the cutoff. `agentId`: whose event it was (the inbox note is filed under it). */
  private evaluateCutoff(agentId: string | null): void {
    const week = this.windows.sevenDay;
    const limit = this.getSettings().weeklyCutoff;
    if (this.cutoff) {
      if (cutoffLifts(this.cutoff, week, limit, this.now())) this.liftCutoff(week && !pastCutoff(week, limit) ? `usage is at ${cutoffPercent(week.utilization)}%` : 'the weekly window reset');
      else if (week) this.cutoff = { ...this.cutoff, utilization: week.utilization, resetsAt: week.resetsAt, cutoff: limit };
      return;
    }
    if (week && pastCutoff(week, limit) && Date.parse(week.resetsAt) > this.now()) void this.enterCutoff(week, limit, agentId);
  }

  /**
   * The weekly window reached the cutoff: marks the console cut off (gates refuse from here on), stops every running agent now
   * (a process stop, not a pause at the turn boundary), and files one note in the inbox.
   */
  private async enterCutoff(week: UsageWindow, limit: number, agentId: string | null): Promise<void> {
    this.cutoff = { utilization: week.utilization, cutoff: limit, resetsAt: week.resetsAt, since: this.iso() };
    this.scheduleCutoffTimer();
    const pct = cutoffPercent(week.utilization);
    const when = formatCutoffDate(week.resetsAt);
    this.log(`weekly cutoff: usage is at ${pct}% (cutoff ${cutoffPercent(limit)}%): stopping every agent until ${when}`);
    this.emitUsage();
    // The note is written before the stops are awaited, so it is there as soon as the cutoff is (and never after a shutdown).
    const targets = this.runningTargets();
    const noteAgent = agentId ?? targets[0]?.config.id ?? this.runtimes.keys().next().value ?? null;
    if (noteAgent !== null && this.runtimes.has(noteAgent)) {
      const names = targets.map((rt) => rt.config.name);
      const who = names.length === 0 ? 'No agent was running.' : `Stopped ${names.length === 1 ? names[0] : `${names.length} agents (${names.join(', ')})`}.`;
      this.consoleHooks?.systemNote(
        noteAgent,
        `Weekly cutoff: usage is at ${pct}%, everything stopped`,
        `The weekly Max window reached ${pct}% (the cutoff is ${cutoffPercent(limit)}%). ${who} Starts, messages and spawns are refused until it resets ${when}; messages agents send meanwhile are held and delivered then.`,
      );
    }
    try {
      await this.stopTargets(targets);
    } catch (err) {
      this.log(`weekly cutoff: stopping failed: ${errText(err)}`);
    }
    if (!this.shuttingDown) this.emitUsage();
  }

  /** Ends the cutoff and delivers what was held for every agent that is not paused on its own. */
  private liftCutoff(reason: string): void {
    if (!this.cutoff) return;
    this.cutoff = null;
    if (this.cutoffTimer) clearTimeout(this.cutoffTimer);
    this.cutoffTimer = null;
    let released = 0;
    for (const rt of this.runtimes.values()) if (!rt.paused) released += this.releaseHeld(rt);
    this.log(`weekly cutoff lifted: ${reason}; ${released} held message(s) delivered`);
    this.emitUsage();
  }

  private scheduleCutoffTimer(): void {
    if (this.cutoffTimer) clearTimeout(this.cutoffTimer);
    this.cutoffTimer = null;
    if (!this.cutoff) return;
    // A timer cannot wait longer than about 24 days: it checks again then, and lifts the cutoff once the reset time has passed.
    const delay = Math.min(Math.max(0, Date.parse(this.cutoff.resetsAt) - this.now()) + 1000, 2_000_000_000);
    const timer = setTimeout(() => {
      this.cutoffTimer = null;
      if (this.isCutOff()) this.scheduleCutoffTimer();
    }, delay);
    timer.unref();
    this.cutoffTimer = timer;
  }

  // ---- agents ----

  listAgents(): AgentSummary[] {
    return [...this.runtimes.values()].map((rt) => this.summary(rt));
  }

  getAgent(id: string): AgentSummary {
    return this.summary(this.mustGet(id));
  }

  hasAgents(): boolean {
    return this.runtimes.size > 0;
  }

  hasAgent(id: string): boolean {
    return this.runtimes.has(id);
  }

  /** ConsoleAgents: the fields the console service reads on nearly every tool call, straight from the runtime (no summary, no totals). */
  agentLite(id: string): AgentLite | undefined {
    const rt = this.runtimes.get(id);
    return rt ? this.liteOf(rt) : undefined;
  }

  agentLites(): AgentLite[] {
    return [...this.runtimes.values()].map((rt) => this.liteOf(rt));
  }

  private liteOf(rt: Runtime): AgentLite {
    return {
      id: rt.config.id,
      name: rt.config.name,
      role: rt.config.role,
      reportsTo: rt.config.reportsTo,
      spawnedBy: rt.config.spawnedBy ?? null,
      finished: rt.finished !== null,
      state: rt.state,
      board: rt.board,
    };
  }

  /** Agent names are unique, compared without regard to case. `exceptId` is the agent being renamed. */
  private checkNameFree(name: string, exceptId: string | null): void {
    const key = name.trim().toLowerCase();
    for (const rt of this.runtimes.values()) {
      if (rt.config.id !== exceptId && rt.config.name.trim().toLowerCase() === key) {
        throw new ApiError(409, 'name_taken', `an agent named "${rt.config.name}" already exists, pick another name`);
      }
    }
  }

  createAgent(req: CreateAgentRequest): AgentSummary {
    // An external agent is normally an orchestrator: it spawns workers and gets their results.
    const role = req.role ?? (req.external ? 'orchestrator' : 'worker');
    const defaults = ROLE_DEFAULTS[role];
    this.checkNameFree(req.name, null);
    if (req.customRole && role !== 'none') throw badRequest('customRole can only be set on agents with the role "none"');
    const config: AgentConfig = {
      id: crypto.randomUUID(),
      name: req.name.trim(),
      role,
      customRole: role === 'none' ? (req.customRole ?? null) : null,
      // A new orchestrator starts on the setting orchestratorModel; an explicit model always wins, existing agents are untouched.
      model: req.model ?? (role === 'orchestrator' ? this.getSettings().orchestratorModel : defaults.model),
      effort: req.effort ?? null, // null: the launcher resolves it (setting orchestratorEffort / workerEffort, else medium)
      fallbackModel: req.fallbackModel ?? null,
      fastMode: req.fastMode ?? false,
      mode: req.mode ?? 'lean',
      handoffThreshold: req.handoffThreshold ?? DEFAULT_HANDOFF_THRESHOLD,
      sprite: req.sprite ?? defaults.sprite,
      // Empty means "use the role's default prompt" (effectiveRolePrompt), resolved at launch time.
      systemPrompt: req.systemPrompt ?? '',
      reportsTo: req.reportsTo ?? null,
      cwd: null,
      position: null,
      ...(req.external ? { external: true } : {}),
    };
    if (!this.opts.sprites.includes(config.sprite)) throw badRequest(`unknown sprite "${config.sprite}"`);
    this.checkReportsTo(config.id, config.reportsTo);
    const created = this.addAgent(config);
    if (config.external) this.writeExternalAccess(this.mustGet(config.id));
    return created;
  }

  /** Stores a validated config, creates its runtime and tells the UI. */
  private addAgent(config: AgentConfig): AgentSummary {
    this.store.insertAgent(config, this.iso());
    const rt: Runtime = {
      config,
      state: 'idle',
      error: null,
      proc: null,
      session: null,
      contextTokens: 0,
      contextWindow: null,
      updatedAt: this.iso(),
      lastLaunch: null,
      lastIncludesPrior: null,
      launched: null,
      deferred: [],
      restart: null,
      token: 0,
      fastMode: null,
      board: null,
      paused: this.pauseAllActive, // an agent created during a pause-all joins it
      held: [],
      finished: null,
      pendingFinish: null,
      awaitingResult: config.spawnedBy != null,
      reports: 0,
      workStartedAt: config.spawnedBy != null ? this.now() : null,
      turnToolCalls: 0,
      lastReport: null,
      lastReportAt: null,
      parentName: config.spawnedBy != null ? (this.runtimes.get(config.spawnedBy)?.config.name ?? null) : null,
      turnTail: null,
      handoff: null,
      handoffFirstTurn: false,
      handoffGrace: false,
    };
    if (rt.paused) this.pausedByAll.add(config.id);
    this.runtimes.set(config.id, rt);
    this.emitAgent(rt);
    return this.summary(rt);
  }

  // ---- workers: spawned subagents that stay alive after each report (docs/subagents-spec.md, docs/workers-spec.md) ----

  /** True for an agent a parent spawned (not one the user made). */
  isSubagent(id: string): boolean {
    return this.runtimes.get(id)?.config.spawnedBy != null;
  }

  /**
   * Names of the parent's workers that are mid-turn: spawned by it, not finished, and with a task or follow-up still to be
   * answered (not yet reported, or a turn still running or queued) and able to answer it (a stopped or crashed one has already
   * told the parent it failed). A worker that reported and is idle is not running.
   */
  runningSubagents(parentId: string): string[] {
    return [...this.runtimes.values()]
      .filter((rt) => rt.config.spawnedBy === parentId && rt.finished === null && rt.state !== 'stopped' && rt.state !== 'error' && (rt.awaitingResult || this.isActive(rt)))
      .map((rt) => rt.config.name);
  }

  /**
   * Every worker whose process is in a turn right now (its task or a follow-up; not one still queued for a slot), with when that
   * turn's message was sent and the tool calls since (ConsoleAgents, for the silent-worker nudge).
   */
  workersInTurn(): WorkerTurn[] {
    const out: WorkerTurn[] = [];
    for (const rt of this.runtimes.values()) {
      const parentId = rt.config.spawnedBy;
      if (parentId == null || rt.finished !== null || !rt.awaitingResult || !this.isActive(rt) || rt.workStartedAt === null) continue;
      out.push({ id: rt.config.id, name: rt.config.name, parentId, startedAt: rt.workStartedAt, toolCalls: rt.turnToolCalls });
    }
    return out;
  }

  /** ConsoleAgents (setting redFirstCheck): records what the check of the worker's brief did before it started, for the summary and the `team` output. */
  noteStartCheck(workerId: string, result: 'vacuous' | 'broken' | 'red'): void {
    const rt = this.runtimes.get(workerId);
    if (!rt) return;
    this.startChecks.set(workerId, result);
    this.emitAgent(rt);
  }

  /** The `team` tool: one entry per worker the agent spawned (retired ones included), in the order they were made. */
  teamOf(parentId: string): TeamEntry[] {
    return [...this.runtimes.values()]
      .filter((rt) => rt.config.spawnedBy === parentId)
      .map((rt) => {
        const working = this.isMidTurn(rt);
        const state: TeamEntry['state'] = rt.finished !== null ? 'retired' : working ? 'working' : rt.reports > 0 ? 'reported' : 'failed';
        const start = rt.workStartedAt;
        return {
          name: rt.config.name,
          state,
          reports: rt.reports,
          tokens: this.totalsOf(rt).tokensUsed,
          seconds: state === 'working' ? Math.max(0, Math.round((this.now() - (start ?? this.now())) / 1000)) : null,
          sinceReport: rt.lastReportAt === null ? null : Math.max(0, Math.round((this.now() - rt.lastReportAt) / 1000)),
          ...(this.startChecks.has(rt.config.id) ? { startCheck: this.startChecks.get(rt.config.id) } : {}),
        };
      });
  }

  /** A worker that owes its parent a result and can still produce it (mid-turn or queued); a stopped or crashed one has already told the parent it failed. */
  private isMidTurn(rt: Runtime): boolean {
    return rt.finished === null && rt.state !== 'stopped' && rt.state !== 'error' && (rt.awaitingResult || this.isActive(rt));
  }

  /**
   * The parent retires one of its workers (`team { retire }`, or `finish`): the process is stopped and it goes to the Completed shelf.
   * Its outcome is its last report, `failed: <reason>` when it errored, or `no report` when it never reported (source 'agent', worked
   * with the parent). `reason` is the journal line, default "Retired by <parent>". Throws a short ApiError for a worker that is not the
   * parent's, is mid-turn, or is retired already.
   */
  async retireWorker(parentId: string, childId: string, reason?: string): Promise<void> {
    const parent = this.mustGet(parentId);
    const rt = this.mustGet(childId);
    if (rt.config.spawnedBy !== parentId) throw badRequest(`${rt.config.name} is not your worker`);
    if (rt.finished !== null) throw new ApiError(409, 'finished', `${rt.config.name} already retired`);
    if (this.isMidTurn(rt)) throw new ApiError(409, 'working', `${rt.config.name} is still working`);
    const outcome =
      rt.state === 'error'
        ? `failed: ${firstLine(rt.error ?? '') || 'the turn failed'}`
        : rt.reports === 0
          ? 'no report'
          : reportOutcome(rt.lastReport ?? this.lastAssistantText(rt.config.id) ?? '');
    await this.completeFinish(rt, {
      outcome,
      decisions: [],
      source: 'agent',
      workedWith: this.parentAsPartner(rt),
      eventText: reason ?? `Retired by ${parent.config.name}`,
    });
  }

  /**
   * The parent finished: every worker of it that is not mid-turn is retired (see retireWorker), errored and never-reported ones
   * included. A worker that is mid-turn (the console refuses `finish` then) is left alone. Resolves with their names once they are on the shelf.
   */
  async retireWorkers(parentId: string): Promise<string[]> {
    const parent = this.runtimes.get(parentId);
    if (!parent) return [];
    const retired: string[] = [];
    const jobs: Promise<void>[] = [];
    for (const rt of [...this.runtimes.values()]) {
      if (rt.config.spawnedBy !== parentId || rt.finished !== null || this.isMidTurn(rt)) continue;
      retired.push(rt.config.name);
      jobs.push(this.retireWorker(parentId, rt.config.id).catch((err) => this.log(`[${rt.config.name}] retire failed: ${errText(err)}`)));
    }
    await Promise.all(jobs);
    return retired;
  }

  /**
   * The `spawn` tool: creates a worker of `parentId` (role worker, reports to and spawned by the parent, Sonnet by default or Haiku,
   * lean mode, the parent's working folder, an automatic sprite) and sends it `task` as its first message. The parent does not
   * have to be an orchestrator: spawning makes it one in the UI sense without changing its configured role.
   * Throws an ApiError with a short message when it cannot.
   */
  spawnSubagent(parentId: string, input: { name: string; task: string; model: SpawnModel; maxTurns?: number; owns?: string[]; kind?: SpawnKind }): AgentSummary {
    const parent = this.mustGet(parentId);
    if (parent.config.spawnedBy != null) throw badRequest('subagents cannot spawn');
    if (parent.finished) throw new ApiError(409, 'finished', `${parent.config.name} has finished`);
    this.refuseIfCutOff();
    const task = input.task.trim();
    if (task === '') throw badRequest('task is required');
    const modelId = SPAWN_MODELS[input.model];
    if (!modelId) throw badRequest(`model must be one of ${Object.keys(SPAWN_MODELS).join(', ')}`);
    if (this.runningSubagents(parentId).length >= MAX_RUNNING_SUBAGENTS) {
      throw new ApiError(409, 'too_many_subagents', `${MAX_RUNNING_SUBAGENTS} subagents are already running, wait for their results`);
    }
    const name = uniqueSubagentName(input.name, (n) => !this.nameFree(n));
    const siblings = [...this.runtimes.values()].filter((rt) => rt.config.spawnedBy === parentId).map((rt) => rt.config.sprite);
    const config: AgentConfig = {
      id: crypto.randomUUID(),
      name,
      role: 'worker',
      customRole: null,
      model: modelId,
      effort: input.model === 'haiku' ? 'low' : null, // a Haiku worker stays at low; others follow workerEffort, else medium
      fallbackModel: null,
      fastMode: false,
      mode: 'lean',
      handoffThreshold: DEFAULT_HANDOFF_THRESHOLD,
      sprite: pickSubagentSprite(this.opts.sprites, parent.config.sprite, siblings),
      systemPrompt: '',
      reportsTo: parentId,
      spawnedBy: parentId,
      // The parent's working folder: its own override, or null to follow the same global folder it does.
      cwd: parent.config.cwd,
      position: null,
    };
    if (input.maxTurns !== undefined) {
      if (!Number.isInteger(input.maxTurns) || input.maxTurns < 1 || input.maxTurns > SPAWN_MAX_TURNS_MAX) throw badRequest(`maxTurns must be a whole number from 1 to ${SPAWN_MAX_TURNS_MAX}`);
      this.workerTurnCaps.set(config.id, input.maxTurns);
    }
    if (input.owns && input.owns.length > 0) this.workerOwns.set(config.id, input.owns);
    if (input.kind === 'review' || input.kind === 'tests') this.workerKinds.set(config.id, input.kind);
    this.addAgent(config);
    this.journal.event(parentId, 'spawned', `Spawned ${name}: ${taskHeadline(task)}`, config.id);
    try {
      this.sendMessage(config.id, neutralizeResultText(task), { automated: true });
    } catch (err) {
      this.log(`[${name}] could not send the task: ${errText(err)}`);
    }
    return this.summary(this.mustGet(config.id));
  }

  updateAgent(id: string, fullPatch: AgentPatch): UpdateAgentResponse {
    const rt = this.mustGet(id);
    const { position, ...patch } = fullPatch;
    if (patch.customRole && rt.config.role !== 'none') throw badRequest('customRole can only be set on agents with the role "none"');
    if (patch.reportsTo !== undefined) this.checkReportsTo(id, patch.reportsTo);
    if (patch.name !== undefined) this.checkNameFree(patch.name, id);
    if (position !== undefined) {
      // UI-only: saved and broadcast, never part of the launch signature, so a running process is not restarted.
      this.store.setPosition(id, position);
      rt.config = { ...rt.config, position };
    }
    if (Object.keys(patch).length > 0) {
      const next: AgentConfig = { ...rt.config, ...patch, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}) };
      this.store.updateAgentConfig(next);
      rt.config = next;
    }
    this.emitAgent(rt);
    return { agent: this.summary(rt), appliesOnNextMessage: this.isOutdated(rt) };
  }

  /** "Tidy up": forgets every dragged position, so the UI lays the graph out automatically again. Returns how many agents had one. */
  resetPositions(): number {
    const cleared = this.store.clearAllPositions();
    for (const rt of this.runtimes.values()) {
      if (rt.config.position == null) continue;
      rt.config = { ...rt.config, position: null };
      this.emitAgent(rt);
    }
    return cleared;
  }

  /** An agent can only report to an existing orchestrator other than itself. */
  private checkReportsTo(agentId: string, reportsTo: string | null | undefined): void {
    if (reportsTo === null || reportsTo === undefined) return;
    if (reportsTo === agentId) throw badRequest('an agent cannot report to itself');
    const boss = this.runtimes.get(reportsTo);
    if (!boss) throw badRequest(`reportsTo: no agent ${reportsTo}`);
    if (boss.config.role !== 'orchestrator') throw badRequest('reportsTo must be an orchestrator');
  }

  /** The agent's board (the `board` tool and its `milestones` alias). Persisted and pushed to the UI. */
  setBoard(id: string, board: Board): void {
    const rt = this.mustGet(id);
    rt.board = board;
    this.store.setBoard(id, board);
    this.emitAgent(rt);
  }

  // ---- messages ----

  /**
   * Sends text to the agent, starting its process lazily. A message to an already-working agent goes straight
   * to the CLI (which queues it). Otherwise it needs a free working slot; without one it waits in the queue.
   */
  sendMessage(id: string, text: string, options: { automated?: boolean; images?: ImageInput[] } = {}): { queued: boolean; agent: AgentSummary } {
    const rt = this.mustGet(id);
    if (rt.finished) {
      // Finished agents take nothing: the user must Revive first; the console service refuses agent messages before getting here.
      throw new ApiError(409, 'finished', options.automated ? `${rt.config.name} has finished` : `${rt.config.name} has finished: revive it first to continue the conversation`);
    }
    // A worker owes its parent a result for every message it is given (the task, a follow-up, or the user's own words).
    if (rt.config.spawnedBy != null && !rt.awaitingResult) {
      rt.awaitingResult = true;
      rt.workStartedAt = this.now();
      rt.turnToolCalls = 0;
      this.store.setResultSent(rt.config.id, false);
    }
    const msg: Outgoing = options.images && options.images.length > 0 ? { text, images: options.images } : { text };
    // Cut off: the user's own message is refused (nothing may start); what the console or an agent sends is held (route).
    if (options.automated !== true) this.refuseIfCutOff();
    if (options.automated !== true && this.pauseAllActive) this.resumeAll(); // the user spoke: a pause-all is over
    if (rt.paused) {
      // Paused: nothing reaches the agent (a message from an agent or the console must not wake an agent the user
      // stopped). The message waits in `held` and is delivered in order on resume.
      return this.hold(rt, msg, null);
    }
    return this.route(rt, msg);
  }

  /** Puts the message in the agent's `held` list (delivered in order when the pause or the cutoff ends) and shows that in its chat. */
  private hold(rt: Runtime, msg: Outgoing, detail: string | null): { queued: boolean; agent: AgentSummary } {
    rt.held.push(msg);
    this.record(rt, [{ kind: 'status', ts: this.iso(), status: 'held', ...(detail ? { detail } : {}) }]);
    this.emitAgent(rt);
    return { queued: true, agent: this.summary(rt) };
  }

  /** Hands a message to a running agent, starts it if a slot is free, or queues it for a slot. Held while the weekly cutoff is on. */
  private route(rt: Runtime, msg: Outgoing): { queued: boolean; agent: AgentSummary } {
    const id = rt.config.id;
    if (this.isCutOff()) return this.hold(rt, msg, 'weekly cutoff');
    if (rt.config.external) return this.queueForExternal(rt, msg);
    if (this.isActive(rt) || this.hasFreeSlot()) {
      this.dispatch(rt, msg);
      return { queued: false, agent: this.summary(rt) };
    }
    this.pending.push({ agentId: id, ...msg });
    this.emitAgent(rt);
    return { queued: true, agent: this.summary(rt) };
  }

  /** Drops the agent's queued messages and stops its process (graceful, then kill). */
  async stop(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    const hadQueue = this.pending.some((p) => p.agentId === id) || rt.held.length > 0 || rt.deferred.length > 0;
    this.pending = this.pending.filter((p) => p.agentId !== id);
    rt.held = []; // Stop drops everything that was waiting for the agent, including what a pause held back
    rt.deferred = [];
    rt.token++; // cancels a config-change restart that is still waiting for the old process to exit
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    else if (hadQueue) this.emitAgent(rt);
    else if (rt.state !== 'idle' && rt.state !== 'stopped') this.setState(rt, 'stopped', null);
    if (rt.awaitingResult && !rt.proc?.alive && !this.shuttingDown) {
      // A subagent stopped before its process ever started (it was still queued for a slot): nothing will come, tell the parent.
      if (rt.state === 'idle') this.setState(rt, 'stopped', null);
      this.subagentGaveUp(rt, 'it was stopped before it started');
    }
    return this.summary(rt);
  }

  /**
   * Stops every agent that is working, starting, queued, or waiting to restart. Returns how many and their names.
   * Idle agents (process alive between turns) are left alone: there is nothing to pause.
   */
  async pauseAll(): Promise<PauseAllResponse> {
    this.pauseAllActive = true;
    // Everyone is paused, so nothing an agent or the console sends meanwhile wakes anybody up.
    const newlyPaused: Runtime[] = [];
    for (const rt of this.runtimes.values()) {
      if (rt.finished || rt.paused) continue; // finished: nothing to pause (no process, takes no messages)
      rt.paused = true;
      this.pausedByAll.add(rt.config.id);
      newlyPaused.push(rt);
    }
    const targets = this.runningTargets();
    await this.stopTargets(targets);
    for (const rt of newlyPaused) if (this.runtimes.has(rt.config.id)) this.emitAgent(rt);
    return { stopped: targets.length, names: targets.map((rt) => rt.config.name) };
  }

  /** Every agent that is working, starting, queued, or waiting to restart: what pause-all and the weekly cutoff stop. */
  private runningTargets(): Runtime[] {
    return [...this.runtimes.values()].filter(
      (rt) => this.isActive(rt) || rt.restart !== null || rt.deferred.length > 0 || this.pending.some((p) => p.agentId === rt.config.id),
    );
  }

  /** Stops the agents (pause-all and the weekly cutoff). Each one keeps the messages it held: stop() alone drops them, as the user's Stop means to. */
  private async stopTargets(targets: Runtime[]): Promise<void> {
    const keptHeld = new Map(targets.map((rt) => [rt.config.id, rt.held] as const));
    await Promise.all(targets.map((rt) => this.stop(rt.config.id)));
    for (const [id, held] of keptHeld) {
      const rt = this.runtimes.get(id);
      if (rt) rt.held = [...held, ...rt.held]; // plus anything held for it while it was being stopped
    }
  }

  /**
   * Ends a pause-all: resumes the agents it paused and delivers what was held for them. Called when the user sends any
   * message and by the resume-all endpoint. Returns how many messages were released.
   */
  resumeAll(): number {
    this.pauseAllActive = false;
    let released = 0;
    for (const id of [...this.pausedByAll]) {
      const rt = this.runtimes.get(id);
      if (rt) released += this.release(rt);
    }
    this.pausedByAll.clear();
    return released;
  }

  /** True while a pause-all is on. */
  get isPaused(): boolean {
    return this.pauseAllActive;
  }

  // ---- menu actions: pause/resume, fresh session, working folder, duplicate, delete ----

  /**
   * Pause: the current turn (if any) finishes, then every incoming message (user and agent) is held, in order,
   * until resume(). Nothing is stopped. Messages already waiting in the queue are held too.
   */
  pause(id: string): AgentSummary {
    const rt = this.mustGet(id);
    if (rt.paused) return this.summary(rt);
    rt.paused = true;
    const queued = this.pending.filter((p) => p.agentId === id).map(({ agentId: _a, ...m }): Outgoing => m);
    this.pending = this.pending.filter((p) => p.agentId !== id);
    rt.held.push(...queued, ...rt.deferred);
    rt.deferred = [];
    this.emitAgent(rt);
    return this.summary(rt);
  }

  /** Delivers the held messages in the order they arrived (each through sendMessage, so the concurrency cap applies). */
  resume(id: string): AgentSummary {
    const rt = this.mustGet(id);
    this.pausedByAll.delete(id);
    if (this.pauseAllActive && this.pausedByAll.size === 0) this.pauseAllActive = false; // the last paused agent was resumed
    this.release(rt);
    return this.summary(rt);
  }

  /** Un-pauses one agent and delivers its held messages in order (through the concurrency cap). Returns how many. */
  private release(rt: Runtime): number {
    if (!rt.paused) return 0;
    rt.paused = false;
    const released = this.releaseHeld(rt);
    this.emitAgent(rt);
    return released;
  }

  /** Delivers the agent's held messages in order. Nothing moves while the weekly cutoff is on: they wait for it to lift. Returns how many. */
  private releaseHeld(rt: Runtime): number {
    if (this.cutoff !== null || rt.held.length === 0) return 0;
    const held = rt.held;
    rt.held = [];
    for (const m of held) this.route(rt, m);
    this.emitAgent(rt);
    return held.length;
  }

  /**
   * Clears the agent's memory: stops the process and starts a new session (next generation) with no note.
   * Settings stay. The old session's transcript stays readable. Held messages of a paused agent are kept.
   */
  async freshSession(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    const held = rt.held;
    await this.stop(id);
    rt.held = held;
    const old = rt.session;
    if (!old) return this.summary(rt); // never started: it is already fresh
    this.store.endSession(old.sessionId, 'fresh', this.iso());
    const next = { ...blankSession(id, crypto.randomUUID(), this.iso(), rt.config.model), gen: old.gen + 1 };
    this.store.createSession({ agentId: id, gen: next.gen, sessionId: next.sessionId, startedAt: next.startedAt, model: rt.config.model });
    rt.session = next;
    rt.contextTokens = 0;
    rt.contextWindow = null;
    rt.board = null;
    rt.fastMode = null;
    this.store.setBoard(id, null);
    this.record(rt, [{ kind: 'status', ts: this.iso(), status: 'fresh session', detail: 'memory cleared' }]);
    this.setState(rt, 'idle', null);
    return this.summary(rt);
  }

  /** Sets or clears (null) the agent's own working folder. A running process picks it up at its next message (restart on the same session). */
  setCwd(id: string, cwd: string | null): UpdateAgentResponse {
    const rt = this.mustGet(id);
    const next: AgentConfig = { ...rt.config, cwd };
    this.store.updateAgentConfig(next);
    rt.config = next;
    this.emitAgent(rt);
    return { agent: this.summary(rt), appliesOnNextMessage: this.isOutdated(rt) };
  }

  /** Clears every agent's folder override (used with a new global workspace folder). Returns how many had one. */
  clearAllCwd(): number {
    const cleared = this.store.clearAllCwd();
    for (const rt of this.runtimes.values()) {
      if (rt.config.cwd === null) continue;
      rt.config = { ...rt.config, cwd: null };
      this.emitAgent(rt);
    }
    return cleared;
  }

  /** A copy with the same config, a unique name ("<name> 2"), an empty chat and no memory. */
  duplicateAgent(id: string): AgentSummary {
    const c = this.mustGet(id).config;
    const copy = this.createAgent({
      name: this.uniqueName(c.name),
      role: c.role,
      customRole: c.customRole,
      model: c.model,
      effort: c.effort ?? undefined,
      fallbackModel: c.fallbackModel,
      fastMode: c.fastMode,
      mode: c.mode,
      handoffThreshold: c.handoffThreshold,
      sprite: c.sprite,
      systemPrompt: c.systemPrompt,
      // A subagent's boss is whoever spawned it, not necessarily an orchestrator; a copy is a normal agent with nobody above it.
      reportsTo: c.spawnedBy != null ? null : c.reportsTo,
      external: c.external,
    });
    return c.cwd ? this.setCwd(copy.config.id, c.cwd).agent : copy;
  }

  /**
   * Delete = archive: stops the process, hides the agent (rows stay, `archived_at` is set), expires its open
   * requests, and points the agents that reported to it at nobody.
   */
  async archiveAgent(id: string): Promise<void> {
    const rt = this.mustGet(id);
    await this.stop(id);
    rt.token++;
    rt.held = [];
    rt.paused = false;
    this.pausedByAll.delete(id);
    const nowIso = this.iso();
    const open = this.store.listInboxItems({ status: 'pending', agentId: id });
    this.store.archiveAgent(id, nowIso);
    this.store.expirePendingForAgent(id, nowIso);
    this.runtimes.delete(id);
    this.flushReports(id); // reports held for it (setting reportBatch): dropped, since it is gone
    this.deltas.discard(id);
    this.hourCache.delete(id);
    this.wakeExternal(id);
    for (const item of open) {
      const after = this.store.getInboxItem(item.id);
      if (after) this.opts.broadcast({ type: 'inbox.updated', item: after });
    }
    for (const other of this.runtimes.values()) {
      if (other.config.reportsTo !== id) continue;
      other.config = { ...other.config, reportsTo: null };
      this.store.updateAgentConfig(other.config);
      this.emitAgent(other);
    }
    this.opts.broadcast({ type: 'agent.removed', agentId: id });
  }

  // ---- finishing (phase 4) ----

  isFinished(id: string): boolean {
    return this.runtimes.get(id)?.finished != null;
  }

  /**
   * The agent called `finish`. Its current turn ends normally (the tool reply, a last sign-off), then the process is
   * stopped and the agent moves to the Completed shelf. An agent with no turn running finishes at once.
   * Throws 409 when it already finished.
   */
  requestFinish(id: string, input: { outcome: string; decisions: string[] }): void {
    const rt = this.mustGet(id);
    if (rt.finished) throw new ApiError(409, 'finished', `${rt.config.name} has already finished`);
    if (rt.pendingFinish) return;
    if (rt.proc?.alive && this.isActive(rt)) {
      rt.pendingFinish = input;
      return;
    }
    void this.completeFinish(rt, { ...input, source: 'agent' }).catch((err) => this.log(`[${rt.config.name}] finish failed: ${errText(err)}`));
  }

  /**
   * The user's "Mark as finished". A working agent needs `force`, which stops its current turn first (409 without it).
   * The report is the free summary (no tokens): the board, who it messaged, its last message.
   */
  async finishByUser(id: string, force: boolean): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    if (rt.finished) throw new ApiError(409, 'already_finished', `${rt.config.name} has already finished`);
    if (this.isActive(rt) && !force) {
      throw new ApiError(409, 'working', `${rt.config.name} is working: stop its current work and finish? (send force: true)`);
    }
    await this.stop(id); // also drops queued and held messages
    if (rt.finished) return this.summary(rt); // finished by its own `finish` call while we stopped it
    rt.pendingFinish = null;
    const report = buildSummaryReport({
      board: rt.board,
      workedWith: this.workedWithOf(id),
      lastText: this.lastAssistantText(id),
    });
    await this.completeFinish(rt, report);
    return this.summary(rt);
  }

  /** Back from the shelf: the same agent and session, stopped. The next user message resumes it with --resume. */
  revive(id: string, by?: string): AgentSummary {
    const rt = this.mustGet(id);
    if (!rt.finished) throw new ApiError(409, 'not_finished', `${rt.config.name} has not finished`);
    rt.finished = null;
    this.store.setFinished(id, null);
    this.journal.event(id, 'revived', by ? `Revived by ${by}` : 'Revived');
    if (rt.state === 'error') this.setState(rt, 'stopped', null);
    else this.emitAgent(rt);
    return this.summary(rt);
  }

  /** Archives every finished agent (history stays in the database). Returns how many. */
  async removeFinished(): Promise<number> {
    const ids = [...this.runtimes.values()].filter((rt) => rt.finished).map((rt) => rt.config.id);
    for (const id of ids) await this.archiveAgent(id);
    return ids.length;
  }

  /** Stops the process, drops what was waiting for the agent, expires its open requests and marks it finished. */
  private async completeFinish(
    rt: Runtime,
    report: Pick<CompletionReport, 'outcome' | 'decisions' | 'source'> & { workedWith?: CompletionReport['workedWith']; eventText?: string },
  ): Promise<void> {
    const id = rt.config.id;
    rt.pendingFinish = null;
    // An external agent's unfetched messages are dropped like the ones a process would never read.
    const hadQueue =
      this.pending.some((p) => p.agentId === id) || rt.held.length > 0 || rt.deferred.length > 0 || (rt.config.external === true && this.store.takeExternal(id, this.iso()).length > 0);
    await this.stop(id);
    if (rt.finished || !this.runtimes.has(id)) return;
    rt.paused = false;
    this.pausedByAll.delete(id);

    const nowIso = this.iso();
    const open = this.store.listInboxItems({ status: 'pending', agentId: id });
    this.store.expirePendingForAgent(id, nowIso);
    for (const item of open) {
      const after = this.store.getInboxItem(item.id);
      if (after) this.opts.broadcast({ type: 'inbox.updated', item: after });
    }

    const start = this.store.firstStartedAt(id) ?? (rt.config.external ? this.store.getAgent(id)?.createdAt : undefined);
    const info: FinishedInfo = {
      at: nowIso,
      durationMs: Math.max(0, this.now() - (start ? Date.parse(start) : this.now())),
      tokens: this.totalsOf(rt).tokensUsed,
      report: { outcome: report.outcome, workedWith: report.workedWith ?? this.workedWithOf(id), decisions: report.decisions, source: report.source },
    };
    rt.finished = info;
    this.store.setFinished(id, info);
    this.record(rt, [{ kind: 'status', ts: nowIso, status: 'finished', ...(hadQueue ? { detail: 'messages waiting for it were dropped' } : {}) }]);
    this.journal.event(id, 'finished', report.eventText ?? (report.source === 'agent' ? `Finished: ${firstLine(report.outcome)}` : 'Marked as finished'));
    this.emitAgent(rt);
    this.flushReports(id); // reports held for it (setting reportBatch): an inbox note each, as for a result that arrives after the finish
  }

  /** The distinct agents this one messaged or was messaged by, from the message log. */
  private workedWithOf(id: string): CompletionReport['workedWith'] {
    return workedWith(this.store.messagePartners(id), (other) => this.runtimes.get(other)?.config.name ?? this.store.getAgent(other)?.config.name ?? null);
  }

  /** The agent's last top-level assistant message, or null. Looks at the last 200 stored items. */
  private lastAssistantText(id: string): string | null {
    const items = this.store.listTranscriptBefore(id, Number.MAX_SAFE_INTEGER, 200);
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === 'assistant_text' && !item.parentToolUseId && item.text.trim() !== '') return item.text;
    }
    return null;
  }

  /** Agent-to-agent messages between `a` and `b` (both directions; all of a's when b is null), newest first. */
  messages(a: string, b: string | null, limit: number) {
    return this.store.listAgentMessages(a, b, limit);
  }

  /** An agent's timeline, newest first. Throws 404 for an unknown agent. */
  timeline(agentId: string, limit: number) {
    this.mustGet(agentId);
    return this.store.listTimeline(agentId, limit);
  }

  /**
   * The handoff chain (the gen pill's popover): one entry per generation, oldest first. A generation is "ended" only when it was
   * left for good (a handoff, a fresh session); a stopped or crashed process of the current generation does not end it, since the
   * next message resumes the same session. The current generation reports the live context size.
   */
  generations(agentId: string): GenerationInfo[] {
    const rt = this.mustGet(agentId);
    return this.store.listSessions(agentId).map((s) => {
      const current = rt.session?.sessionId === s.sessionId;
      const reason = s.reason === 'handoff' || s.reason === 'fresh' ? s.reason : null;
      return {
        gen: s.gen,
        sessionId: s.sessionId,
        startedAt: s.startedAt,
        endedAt: !current && reason ? s.endedAt : null,
        reason: current ? null : reason,
        contextTokens: current ? rt.contextTokens : s.contextTokens,
        tokensUsed: current ? (rt.session?.tokensUsed ?? s.tokensUsed) : s.tokensUsed,
      };
    });
  }

  /** "<name> 2", "<name> 3", ... the first that no live agent uses. */
  uniqueName(base: string): string {
    const stem = base.replace(/ \d+$/, '');
    for (let n = 2; ; n++) {
      const name = `${stem.slice(0, 55)} ${n}`;
      if (this.nameFree(name)) return name;
    }
  }

  private nameFree(name: string, exceptId?: string): boolean {
    const key = name.trim().toLowerCase();
    return ![...this.runtimes.values()].some((rt) => rt.config.id !== exceptId && rt.config.name.trim().toLowerCase() === key);
  }

  async shutdown(): Promise<void> {
    this.deltas.flush();
    this.shuttingDown = true; // processes stopped now are not failures: subagents must not report to parents that are going down too
    if (this.cutoffTimer) clearTimeout(this.cutoffTimer);
    this.cutoffTimer = null;
    for (const timer of this.heldReports.timers.values()) clearTimeout(timer);
    this.heldReports.timers.clear();
    for (const id of this.heldReports.batch.parents()) this.heldReports.batch.drop(id); // in memory only, like the pending queue
    for (const id of [...this.externalWaiters.keys()]) this.wakeExternal(id);
    this.pending = [];
    for (const rt of this.runtimes.values()) {
      rt.token++;
      rt.deferred = [];
    }
    await Promise.all([...this.runtimes.values()].map((rt) => (rt.proc?.alive ? rt.proc.stop(this.opts.stopGraceMs) : undefined)));
  }

  transcript(id: string, after: number, limit: number, before: number | null = null): { items: TranscriptItem[]; lastSeq: number } {
    this.mustGet(id);
    const items = before === null ? this.store.listTranscript(id, after, limit) : this.store.listTranscriptBefore(id, before, limit);
    return { items, lastSeq: this.store.lastSeq(id) };
  }

  /** For tests and the smoke script: how the current process was launched. */
  inspect(id: string): AgentInspection {
    const rt = this.mustGet(id);
    return { pid: rt.proc?.pid, launch: rt.lastLaunch, cumulativeIncludesPrior: rt.lastIncludesPrior };
  }

  // ---- usage ----

  usage(): UsageSummary {
    return {
      pastHourTokens: this.pastHour('*'),
      windows: this.windows,
      cutoff: this.isCutOff() ? this.cutoff : null,
      perAgent: [...this.runtimes.values()].map((rt) => {
        const totals = this.totalsOf(rt);
        return {
          agentId: rt.config.id,
          name: rt.config.name,
          tokensUsedTotal: totals.tokensUsed,
          tokensThisGen: rt.session?.tokensUsed ?? 0,
          costUsd: totals.costUsd,
          pastHourTokens: this.pastHour(rt.config.id),
        };
      }),
    };
  }

  /** Past-hour tokens for one agent or '*'. A query runs only for an agent whose token records changed (or when the cached value is old). */
  private pastHour(key: string): number {
    const now = this.now();
    const hit = this.hourCache.get(key);
    if (hit && now - hit.at < USAGE_CACHE_MS) return hit.tokens;
    const tokens = this.store.tokensSince(now - 3_600_000, key === '*' ? undefined : key);
    this.hourCache.set(key, { at: now, tokens });
    return tokens;
  }

  // ---- external agents (docs/external-agent.md) ----

  isExternal(id: string): boolean {
    return this.runtimes.get(id)?.config.external === true;
  }

  /** Throws a clear 409 when the agent is external: it has no process to start, stop, restart or hand off. `what` is the refused action. */
  refuseIfExternal(id: string, what: string): void {
    const rt = this.mustGet(id);
    if (rt.config.external) {
      throw new ApiError(409, 'external_agent', `${rt.config.name} is an external agent: it has no process, so it cannot be ${what}. It is driven over HTTP with its agent token (docs/external-agent.md)`);
    }
  }

  private mustExternal(id: string): Runtime {
    const rt = this.mustGet(id);
    if (!rt.config.external) throw new ApiError(409, 'not_external', `${rt.config.name} is not an external agent`);
    return rt;
  }

  /**
   * The external agent's console token (the one console-mcp would get), also written to <dataDir>/agents/<id>/mcp.json as for any
   * agent. Tokens live in memory only: after a server restart this issues a new one.
   */
  externalToken(id: string): string {
    const rt = this.mustExternal(id);
    if (!this.consoleHooks) throw new ApiError(503, 'console_unavailable', 'the console service is not attached');
    this.writeExternalAccess(rt);
    return this.consoleHooks.tokenFor(id);
  }

  private writeExternalAccess(rt: Runtime): void {
    this.writeMcpConfig(rt, path.join(this.opts.dataDir, 'agents', rt.config.id), false);
  }

  /**
   * Instead of a process's stdin: appends the text to the agent's queue (persisted), shows it in its chat like a delivered user
   * message, and wakes a waiting long-poll. Images cannot travel over this channel: a note says how many were left out.
   */
  private queueForExternal(rt: Runtime, msg: Outgoing): { queued: boolean; agent: AgentSummary } {
    const id = rt.config.id;
    const dropped = msg.images?.length ?? 0;
    const note = dropped > 0 ? `[console: ${dropped} attached image${dropped === 1 ? '' : 's'} could not be delivered to an external agent]` : '';
    const text = [msg.text, note].filter((t) => t !== '').join('\n');
    const item = this.store.enqueueExternal(id, this.iso(), text);
    this.record(rt, [{ kind: 'user_message', ts: item.ts, text }]);
    this.emitAgent(rt);
    this.wakeExternal(id);
    return { queued: false, agent: this.summary(rt) };
  }

  private wakeExternal(id: string): void {
    const waiters = this.externalWaiters.get(id);
    if (!waiters) return;
    this.externalWaiters.delete(id);
    for (const wake of waiters) wake();
  }

  /**
   * GET /api/console/pending: the messages queued for an external agent, oldest first, marked delivered. Waits up to `waitMs`
   * (at most MAX_EXTERNAL_WAIT_MS) for one to arrive when there is none. If `aborted()` is true when the wait ends (the caller
   * hung up), nothing is taken, so no message is lost to a dead connection.
   */
  async externalPending(id: string, waitMs: number, aborted: () => boolean = () => false): Promise<ExternalQueueItem[]> {
    const rt = this.mustExternal(id);
    const take = () => {
      const items = this.store.takeExternal(id, this.iso());
      if (items.length > 0) this.emitAgent(rt);
      return items;
    };
    const first = take();
    const ms = Math.min(Math.max(0, Number.isFinite(waitMs) ? waitMs : 0), MAX_EXTERNAL_WAIT_MS);
    if (first.length > 0 || ms === 0 || this.shuttingDown) return first;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.externalWaiters.get(id)?.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      const set = this.externalWaiters.get(id) ?? new Set<() => void>();
      set.add(done);
      this.externalWaiters.set(id, set);
    });
    return aborted() || !this.runtimes.has(id) ? [] : take();
  }

  /** POST /api/console/say: the external agent writes a chat message; it appears in its panel like any assistant text. */
  externalSay(id: string, text: string): void {
    const rt = this.mustExternal(id);
    this.record(rt, [{ kind: 'assistant_text', ts: this.iso(), messageId: `ext-${crypto.randomUUID()}`, blockIndex: 0, text }]);
  }

  // ---- internals: scheduling ----

  private isActive(rt: Runtime): boolean {
    return rt.state === 'starting' || rt.state === 'working';
  }

  private activeCount(): number {
    return [...this.runtimes.values()].filter((rt) => this.isActive(rt)).length;
  }

  private hasFreeSlot(): boolean {
    return this.activeCount() < this.getSettings().maxConcurrentAgents;
  }

  /** Sends queued messages, oldest first, to agents that are active or can take a free slot. */
  private drain(): void {
    if (this.pending.length === 0 || this.cutoff !== null) return;
    const order = [...new Set(this.pending.map((p) => p.agentId))];
    for (const agentId of order) {
      const rt = this.runtimes.get(agentId);
      if (!rt) continue;
      if (!this.isActive(rt) && !this.hasFreeSlot()) continue;
      const mine = this.pending.filter((p) => p.agentId === agentId);
      this.pending = this.pending.filter((p) => p.agentId !== agentId);
      for (const { agentId: _a, ...m } of mine) this.dispatch(rt, m);
    }
  }

  /** True when a live process was launched with a config that differs from the agent's current one. */
  private isOutdated(rt: Runtime): boolean {
    return rt.proc !== null && rt.proc.alive && rt.launched !== null && rt.launched !== this.signature(rt);
  }

  private signature(rt: Runtime): string {
    // The spawn kinds are part of the MCP config, so a change to them relaunches a top-level agent too (its prompt may not change: a custom prompt, or a plain worker).
    const kinds = rt.config.spawnedBy == null ? this.spawnKinds() : [];
    // The long-command hook is part of the agent's settings file (setting longBashFix): switching it relaunches the agent like the levers do.
    const longBash = this.getSettings().longBashFix ? '|longBash' : '';
    return launchSignature(rt.config, this.getSettings().permissionMode, this.fullPrompt(rt), this.leversOf(rt)) + (kinds.length > 0 ? `|kinds:${kinds.join(',')}` : '') + longBash;
  }

  /** The spawn kinds switched on besides build (reviewWorkers -> review, testWriter -> tests): listed in the orchestrator's MCP server as CONSOLE_KINDS. */
  private spawnKinds(): string[] {
    const q = this.qualitySettings();
    return [...(q.reviewWorkers ? ['review'] : []), ...(q.testWriter ? ['tests'] : [])];
  }

  /**
   * The token levers that apply to this agent (docs/efficiency-plan.md, decision 6). A worker's own turn cap (from `spawn`) wins over the
   * setting; it is kept in memory only, so after a server restart the setting applies again.
   */
  private leversOf(rt: Runtime): LaunchLevers {
    const s = this.getSettings();
    const worker = rt.config.spawnedBy != null;
    return {
      worker,
      orchestrator: !worker && rt.config.role === 'orchestrator',
      orchestratorTools: s.orchestratorTools,
      workerCacheTtl: s.workerCacheTtl,
      orchestratorCacheTtl: s.orchestratorCacheTtl,
      orchestratorEffort: s.orchestratorEffort,
      workerEffort: s.workerEffort,
      maxTurns: worker ? (this.workerTurnCaps.get(rt.config.id) ?? s.workerMaxTurns) : 0,
      ...(worker && this.workerKinds.get(rt.config.id) === 'review' ? { toolProfile: 'readonly' as const } : {}),
      ...(worker && s.ownership !== 'off' && this.workerOwns.has(rt.config.id) ? { owns: { mode: s.ownership, paths: this.workerOwns.get(rt.config.id)! } } : {}),
    };
  }

  /** rtk.exe for the hook, or null (setting off, or not found; the miss is logged once). */
  private rtkForHook(): string | null {
    if (!this.getSettings().tokenTools.rtk) return null;
    if (this.opts.rtkPath) return this.opts.rtkPath;
    if (!this.rtkMissingLogged) {
      this.rtkMissingLogged = true;
      this.log('tokenTools.rtk is on but rtk.exe was not found on PATH (set RTK_PATH or install rtk): the Bash hook is skipped');
    }
    return null;
  }

  /** Role prompt plus the console protocol note (only when the agent gets console tools). */
  private fullPrompt(rt: Runtime): string {
    if (rt.config.spawnedBy != null) {
      // A subagent gets the short Claude-style note (plus a prompt the user typed for it), never the protocol note: its only console tool is `request`.
      rt.parentName ??= this.runtimes.get(rt.config.spawnedBy)?.config.name ?? this.store.getAgent(rt.config.spawnedBy)?.config.name ?? null;
      const terse = this.getSettings().tokenTools.caveman ? this.opts.cavemanPrompt : undefined;
      return subagentPrompt(rt.config.systemPrompt, rt.parentName, terse, this.getSettings().briefSchema, this.workerKinds.get(rt.config.id) ?? 'build', this.getSettings().reviewerRuns, this.getSettings().doneEvidence, {
        writeHint: this.getSettings().workerWriteHint,
        checkHint: this.getSettings().workerCheckHint,
        briefReports: this.getSettings().briefReports,
        leanCode: this.getSettings().workerLeanCode,
      });
    }
    const s = this.getSettings();
    const role = effectiveRolePrompt(rt.config, {
      textFirstChecks: s.textFirstChecks,
      teamShapes: s.teamShapes,
      ownership: s.ownership !== 'off',
      reviewWorkers: s.reviewWorkers,
      testWriter: s.testWriter,
      advisorPrompt: s.orchestratorAdvisor === 'opus' && s.advisorPrompt,
      scalingRules: s.scalingRules,
      verifyOnce: s.verifyOnce,
      lateRetire: s.lateRetire,
      briefAttach: s.briefAttach,
      leanTeam: s.leanTeam,
      checkHint: s.workerCheckHint,
    });
    const solo = s.orchestratorTools === 'solo' && rt.config.role === 'orchestrator' ? `

${SOLO_PROMPT_LINE}` : '';
    if (!this.opts.mcpServer) return role + solo;
    const boss = rt.config.reportsTo ? this.runtimes.get(rt.config.reportsTo) : undefined;
    return composePrompt(role, boss?.config.name ?? null) + solo;
  }

  /**
   * Writes the agent's --mcp-config file (the console server with this agent's id and secret).
   * The file holds the agent's console token, so it lives at <dataDir>/agents/<id>/mcp.json: under data/, never in the
   * workspace directory that agents work in and share. It is owner-only where the OS supports modes.
   */
  private writeMcpConfig(rt: Runtime, agentDir: string, withApprove: boolean): string | null {
    const spec = this.opts.mcpServer;
    if (!spec || !this.consoleHooks) return null;
    const subagent = rt.config.spawnedBy != null;
    // The spawn kinds that are on (reviewWorkers -> review, testWriter -> tests): the MCP server lists `kind` only for these, so the
    // orchestrator is never offered a kind the console refuses (cycle 3 block A). Read at launch, like the playbook lines.
    const kinds = subagent ? [] : this.spawnKinds();
    // A subagent's server (CONSOLE_SUBAGENT=1) lists only `request`, routed to its parent (docs/autonomy-plan.md T3), plus `approve`
    // when a person answers prompts. --strict-mcp-config stays, so nothing else is picked up.
    const file = path.join(agentDir, 'mcp.json');
    const config = {
      mcpServers: {
        [CONSOLE_SERVER]: {
          type: 'stdio',
          command: spec.command,
          args: spec.args,
          env: {
            AGENT_ID: rt.config.id,
            CONSOLE_URL: spec.url,
            AGENT_TOKEN: this.consoleHooks.tokenFor(rt.config.id),
            // The permission prompt tool is only listed (and only costs tokens) when a person must answer prompts.
            ...(withApprove ? { CONSOLE_APPROVE: '1' } : {}),
            ...(subagent ? { CONSOLE_SUBAGENT: '1' } : {}),
            ...(kinds.length > 0 ? { CONSOLE_KINDS: kinds.join(',') } : {}),
          },
        },
      },
    };
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
    return file;
  }

  private dispatch(rt: Runtime, msg: Outgoing): void {
    // A restart or a handoff is in flight, or the process is mid-turn with an outdated config: hold the message until the
    // turn has ended, then restart and send (flushDeferred). During a handoff that means the new generation gets it.
    if (rt.restart || rt.handoff || (this.isOutdated(rt) && this.isActive(rt))) {
      rt.deferred.push(msg);
      this.emitAgent(rt);
      return;
    }
    if (this.isOutdated(rt)) {
      this.restartAndSend(rt, [msg]);
      return;
    }
    this.ensureProcess(rt).send(msg.text, msg.images);
  }

  /** Sends held-back messages once the turn has ended (restarting first when the config changed meanwhile). */
  private flushDeferred(rt: Runtime): void {
    if (rt.deferred.length === 0 || rt.restart || rt.handoff) return;
    const texts = rt.deferred;
    rt.deferred = [];
    if (this.isOutdated(rt)) this.restartAndSend(rt, texts);
    else {
      const proc = this.ensureProcess(rt);
      for (const m of texts) proc.send(m.text, m.images);
      this.emitAgent(rt);
    }
  }

  /** Graceful stop, then a new process on the same session (`--resume`) with the current flags. */
  private restartAndSend(rt: Runtime, texts: Outgoing[]): void {
    const old = rt.proc;
    if (!old) return;
    const token = rt.token;
    rt.restart = { token };
    this.log(`[${rt.config.name}] config changed: restarting on the same session`);
    void (async () => {
      try {
        await old.stop(this.opts.stopGraceMs);
        if (rt.token !== token) return; // stopped or shut down meanwhile
        const proc = this.ensureProcess(rt);
        for (const m of texts) proc.send(m.text, m.images);
      } catch (err) {
        this.setState(rt, 'error', err instanceof Error ? err.message : String(err));
      } finally {
        if (rt.restart?.token === token) rt.restart = null;
      }
      if (rt.token === token) this.flushDeferred(rt);
    })();
  }

  // ---- internals: process lifecycle ----

  private ensureProcess(rt: Runtime): AgentProcess {
    if (rt.proc?.alive) return rt.proc;

    const settings = this.getSettings();
    if (rt.config.cwd) fs.mkdirSync(rt.config.cwd, { recursive: true });
    else ensureWorkspaceDir(settings.workspaceDir);
    const agentId = rt.config.id;

    // A session that never reached system/init has no conversation file to resume: start it fresh.
    let session = rt.session;
    const resume = session !== null && session.confirmed;
    if (session === null) {
      session = { ...blankSession(agentId, crypto.randomUUID(), this.iso(), rt.config.model) };
      this.store.createSession({ agentId, gen: 1, sessionId: session.sessionId, startedAt: session.startedAt, model: rt.config.model });
      rt.session = session;
    } else if (resume) {
      this.store.reopenSession(session.sessionId);
    }

    const lean = rt.config.mode !== 'off';
    const agentDir = path.join(this.opts.dataDir, 'agents', agentId);
    const settingsPath = path.join(agentDir, 'settings.json');
    const agentSettings = buildAgentSettings({
      mode: rt.config.mode,
      model: rt.config.model,
      fastMode: rt.config.fastMode,
      readGuardHook: this.opts.readGuardHook,
      // Only agents that have the console's finish tool (no subagents, no plain control agents).
      finishStopHook: this.opts.plainAgents || rt.config.spawnedBy != null ? null : this.opts.finishStopHook,
      rtkPath: this.rtkForHook(),
      advisorModel: advisorModelFor(settings.orchestratorAdvisor, rt.config.model, rt.config.spawnedBy != null),
      ownsGuardHook: this.leversOf(rt).owns ? path.join(path.dirname(this.opts.readGuardHook), 'owns-guard-hook.mjs') : null,
      // Command files go next to mcp.json, under data/agents/<id>/ (outside the shared workspace).
      longBashHook: this.getSettings().longBashFix ? { script: path.join(path.dirname(this.opts.readGuardHook), 'long-bash-hook.mjs'), dir: path.join(agentDir, 'bash') } : null,
    });
    if (agentSettings) {
      fs.mkdirSync(agentDir, { recursive: true });
      fs.writeFileSync(settingsPath, JSON.stringify(agentSettings, null, 2));
    }
    const hookLogDir = path.join(this.opts.dataDir, 'logs', agentId, 'hooks');
    if (lean) fs.mkdirSync(hookLogDir, { recursive: true });
    const mcpConfigPath = this.writeMcpConfig(rt, agentDir, settings.permissionMode !== 'bypassPermissions');

    const launch = buildLaunch(
      {
        model: rt.config.model,
        effort: rt.config.effort,
        mode: rt.config.mode,
        rolePrompt: this.fullPrompt(rt),
        fallbackModel: rt.config.fallbackModel,
        sessionId: session.sessionId,
        resume,
        settingsPath: agentSettings ? settingsPath : null,
        hookLogDir: lean ? hookLogDir : null,
        mcpConfigPath,
        // Only when a person must answer: in Bypass nothing prompts, so the tool is not even registered as the prompt handler.
        permissionPromptTool: mcpConfigPath && settings.permissionMode !== 'bypassPermissions' ? PERMISSION_PROMPT_TOOL : null,
        allowedTools: mcpConfigPath ? [`mcp__${CONSOLE_SERVER}`] : [],
        levers: this.leversOf(rt),
      },
      {
        claudeExe: this.opts.claudeExe,
        exePrefixArgs: this.opts.exePrefixArgs,
        permissionMode: effectivePermissionMode(settings.permissionMode, rt.config.spawnedBy != null),
        workspaceDir: rt.config.cwd ?? settings.workspaceDir,
        partialMessages: this.opts.partialMessages,
      },
    );
    rt.lastLaunch = launch;
    rt.launched = this.signature(rt);
    rt.lastIncludesPrior = null;

    const sessionId = session.sessionId;
    const baseline = session.cumTokens > 0 ? { costUsd: session.cumCost, tokens: session.cumTokens } : null;
    // `proc` is assigned right after construction; handlers only run later, from I/O callbacks.
    let proc!: AgentProcess;
    proc = new AgentProcess({
      launch,
      logFile: path.join(this.opts.dataDir, 'logs', agentId, `${sessionId}.jsonl`),
      baseline,
      now: this.now,
      log: (m) => this.log(`[${rt.config.name}] ${m}`),
      handlers: {
        onOutput: (out) => {
          if (rt.proc === proc) this.onOutput(rt, sessionId, out);
        },
        onStatus: (status) => {
          if (rt.proc === proc) this.onProcessStatus(rt, status);
        },
        onExit: (exit) => {
          if (rt.proc === proc) this.onProcessExit(rt, sessionId, proc, exit);
        },
      },
    });
    rt.proc = proc;
    rt.error = null;
    this.setState(rt, 'starting', null);
    this.record(rt, [{ kind: 'status', ts: this.iso(), status: resume ? 'resumed' : 'started', detail: rt.config.model }]);
    if (rt.restart === null) this.journal.event(agentId, 'started', resume ? 'Started again (resumed the conversation)' : 'Started');
    return proc;
  }

  private onProcessStatus(rt: Runtime, status: ProcessStatus): void {
    // Terminal states are handled in onProcessExit, together with the exit details.
    if (status === 'starting' || status === 'working' || status === 'waiting') {
      this.setState(rt, status, null);
      if (status === 'waiting') {
        // A handoff ask or switch takes the turn boundary: what is queued for the agent waits for the new generation.
        const handingOff = this.handoffStep(rt);
        if (!handingOff) this.flushDeferred(rt);
        this.drain();
        if (!handingOff) this.announceIdle(rt);
      }
    }
  }

  // ---- threshold handoff (docs/autonomy-plan.md T4; the rules and texts are in agent/handoff.ts) ----

  /**
   * At a turn end: completes a handoff whose note was asked for at the previous turn end, or asks for one when the context is at or
   * past the threshold. Returns true when the boundary was used for the handoff (the ask was sent, or the switch is running), so the
   * caller leaves deferred and queued messages for the new generation.
   */
  private handoffStep(rt: Runtime): boolean {
    const firstTurn = rt.handoffGrace;
    rt.handoffGrace = false;
    if (rt.handoff?.phase === 'switching') return true;
    const check: HandoffCheck = {
      contextTokens: rt.contextTokens,
      handoffThreshold: rt.config.handoffThreshold,
      finished: rt.finished !== null || rt.pendingFinish !== null,
      external: rt.config.external === true,
      paused: rt.paused,
      restarting: rt.restart !== null,
      processAccepting: rt.proc?.accepting === true,
      firstTurnAfterHandoff: firstTurn,
    };
    if (rt.handoff?.phase === 'asked') {
      const ask = rt.handoff;
      rt.handoff = null; // the ask is consumed either way; a blocked agent is asked again at a later turn end
      const blocker = handoffBlocker(check);
      if (blocker !== null) {
        this.log(`[${rt.config.name}] handoff dropped after the ask: ${blocker}`);
        return false;
      }
      this.switchGeneration(rt, ask);
      return true;
    }
    if (!shouldAskHandoff(check) || !rt.proc) return false;
    const hasConsoleTools = !this.opts.plainAgents && this.opts.mcpServer !== undefined && rt.config.spawnedBy == null;
    rt.handoff = { phase: 'asked', askedAt: this.iso(), context: rt.contextTokens };
    rt.turnTail = null; // the turn that just ended is not announced: the ask is what reaches the agent next
    try {
      rt.proc.send(handoffAskText({ hasConsoleTools, contextTokens: rt.contextTokens, threshold: rt.config.handoffThreshold }));
    } catch (err) {
      rt.handoff = null;
      this.log(`[${rt.config.name}] could not ask for the handoff note: ${errText(err)}`);
      return false;
    }
    this.journal.event(rt.config.id, 'handoff', `Asked for a handoff note: context ${formatContext(rt.contextTokens)} is past ${formatContext(rt.config.handoffThreshold)}`);
    this.emitAgent(rt);
    return true;
  }

  /**
   * The turn after the ask ended: takes the note (saved with `handoff_note` since the ask, else the last reply, else a fallback built
   * from the milestones), ends the session with reason `handoff`, starts generation N+1 on a new session id with the milestones kept,
   * and sends the note as its first message. Like a config-change restart, the agent never shows as stopped in between; messages
   * that arrive meanwhile are deferred and follow the note.
   */
  private switchGeneration(rt: Runtime, ask: { askedAt: string; context: number }): void {
    const old = rt.proc;
    const oldSession = rt.session;
    if (!old || !oldSession) return;
    const id = rt.config.id;
    const picked = pickHandoffNote(this.store.latestHandoffNote(id), ask.askedAt, this.lastAssistantText(id));
    const note = picked?.text ?? fallbackHandoffNote(rt.board);
    const nextGen = oldSession.gen + 1;
    const token = rt.token;
    rt.restart = { token }; // the exit handler treats the stop as a restart (the session is ended with reason 'handoff')
    rt.handoff = { phase: 'switching' };
    rt.turnTail = null;
    this.log(`[${rt.config.name}] handoff: context ${formatContext(ask.context)}, gen ${nextGen} starts with ${picked ? (picked.source === 'note' ? 'the saved note' : 'the reply as its note') : 'a fallback note (none was written)'}`);
    void (async () => {
      try {
        await old.stop(this.opts.stopGraceMs);
        if (rt.token !== token) return; // stopped, archived or shut down meanwhile
        const nowIso = this.iso();
        this.store.endSession(oldSession.sessionId, 'handoff', nowIso);
        // The status line closes the old generation's transcript; the new generation's "started" line follows.
        this.record(rt, [{ kind: 'status', ts: nowIso, status: 'handoff', detail: `context ${formatContext(ask.context)} · gen ${nextGen} continues on a new session` }]);
        const next = { ...blankSession(id, crypto.randomUUID(), nowIso, rt.config.model), gen: nextGen };
        this.store.createSession({ agentId: id, gen: next.gen, sessionId: next.sessionId, startedAt: next.startedAt, model: rt.config.model });
        rt.session = next;
        rt.contextTokens = 0;
        rt.contextWindow = null;
        rt.fastMode = null;
        this.journal.event(id, 'handoff', `Handed off to gen ${nextGen} at ${formatContext(ask.context)} context (${picked ? (picked.source === 'note' ? 'note saved' : 'note from the reply') : 'no note: milestones only'})`);
        rt.handoffFirstTurn = true;
        rt.handoffGrace = true;
        this.ensureProcess(rt).send(handoffContinuationText(nextGen, note));
        this.emitAgent(rt);
      } catch (err) {
        this.setState(rt, 'error', errText(err));
      } finally {
        if (rt.restart?.token === token) rt.restart = null;
        if (rt.handoff?.phase === 'switching') rt.handoff = null;
      }
      if (rt.token === token) this.flushDeferred(rt);
    })();
  }

  /** The agent is idle after a turn (no message waiting for it): the console may turn a question in its last message into an inbox card. */
  private announceIdle(rt: Runtime): void {
    const text = rt.turnTail;
    rt.turnTail = null;
    if (!text || this.opts.plainAgents || rt.finished || rt.pendingFinish || rt.paused) return;
    if (rt.deferred.length > 0 || rt.held.length > 0 || this.pending.some((p) => p.agentId === rt.config.id)) return; // something else is about to reach the agent
    try {
      this.consoleHooks?.onAgentIdle?.(rt.config.id, text);
    } catch (err) {
      this.log(`[${rt.config.name}] chat question card failed: ${errText(err)}`);
    }
  }

  private onProcessExit(rt: Runtime, sessionId: string, proc: AgentProcess, exit: ProcessExit): void {
    rt.proc = null;
    this.consoleHooks?.onAgentStopped(rt.config.id);
    const crashed = proc.status === 'error';
    const nowIso = this.iso();
    if (!crashed && exit.requested && rt.restart !== null && rt.restart.token === rt.token) {
      // Config-change restart or handoff: the new process follows right away, so the agent never shows as stopped.
      this.store.endSession(sessionId, rt.handoff?.phase === 'switching' ? 'handoff' : 'restart', nowIso);
      return;
    }
    rt.deferred = [];
    rt.pendingFinish = null; // it died before its turn ended: a crash does not finish an agent
    rt.handoff = null; // a handoff that was asked for (or under way) dies with the process; the next turn end asks again if the context is still past the threshold
    rt.handoffFirstTurn = false;
    rt.handoffGrace = false;
    if (crashed) {
      const message = exit.stderrTail || `claude exited unexpectedly (code ${exit.code ?? exit.signal ?? 'unknown'})`;
      this.store.endSession(sessionId, 'crashed', nowIso);
      this.record(rt, [{ kind: 'error', ts: nowIso, message }]);
      this.journal.event(rt.config.id, 'error', `Crashed: ${firstLine(message)}`);
      this.setState(rt, 'error', message);
    } else {
      this.store.endSession(sessionId, exit.requested ? 'stopped' : 'exited', nowIso);
      this.record(rt, [{ kind: 'status', ts: nowIso, status: 'stopped' }]);
      this.setState(rt, 'stopped', null);
    }
    if (rt.awaitingResult && !this.shuttingDown) {
      // A subagent that died or was stopped before its first turn ended: no result will come, so the parent is told.
      const reason = crashed ? lastLine(exit.stderrTail) || `claude exited unexpectedly (code ${exit.code ?? exit.signal ?? 'unknown'})` : exit.requested ? 'it was stopped before it finished' : 'it exited before it finished';
      this.subagentGaveUp(rt, reason);
    }
    this.drain();
  }

  private onOutput(rt: Runtime, sessionId: string, out: ParseOutput): void {
    const agentId = rt.config.id;
    let changed = out.init !== undefined;
    this.deltas.add(agentId, out.deltas);
    // One transaction per stdout chunk for everything it writes (items, token records, context, turn totals).
    this.store.transaction(() => {
    if (out.init && rt.session && !rt.session.confirmed) {
      rt.session.confirmed = true;
      this.store.confirmSession(sessionId);
    }
    if (out.items.length > 0) this.record(rt, out.items);
    for (const item of out.items) {
      if (item.kind === 'tool_result' && !item.ok && rt.config.spawnedBy != null) this.consoleHooks?.onWorkerToolResult?.(agentId, item.ok, item.preview);
      if (item.kind !== 'tool_call') continue;
      rt.turnToolCalls++;
      if (rt.config.spawnedBy != null) this.consoleHooks?.onWorkerToolCall?.(agentId, item.name, item.input);
      else this.consoleHooks?.onAgentToolCall?.(agentId, item.name, item.input);
    }
    for (const r of out.tokenRecords) this.store.upsertTokenRecord(agentId, sessionId, r);
    if (out.tokenRecords.length > 0) {
      this.hourCache.delete('*');
      this.hourCache.delete(agentId);
    }

    if (out.fastMode && (rt.fastMode?.state !== out.fastMode.state || rt.fastMode?.reason !== out.fastMode.reason)) {
      rt.fastMode = out.fastMode;
      changed = true;
    }
    if (out.context !== undefined || out.contextWindow !== undefined) {
      if (out.context !== undefined) rt.contextTokens = out.context;
      if (out.contextWindow !== undefined) rt.contextWindow = out.contextWindow;
      this.store.setSessionContext(sessionId, rt.contextTokens, rt.contextWindow);
      changed = true;
    }
    if (out.turnEnded && rt.session) {
      const t = out.turnEnded;
      const totals = this.totalsOf(rt); // loaded before the write below, so the delta is not counted twice
      totals.tokensUsed += t.tokensDelta;
      totals.costUsd += t.costDeltaUsd;
      this.store.addSessionUsage(sessionId, {
        tokensDelta: t.tokensDelta,
        costDelta: t.costDeltaUsd,
        cumTokens: t.cumulative.tokens,
        cumCost: t.cumulative.costUsd,
      });
      rt.session.tokensUsed += t.tokensDelta;
      rt.session.costUsd += t.costDeltaUsd;
      rt.session.cumTokens = t.cumulative.tokens;
      rt.session.cumCost = t.cumulative.costUsd;
      rt.lastIncludesPrior = t.cumulativeIncludesPrior;
      changed = true;
    }
    });
    if (out.turnEnded) this.deltas.flush(agentId); // nothing streamed lags behind the end of a turn
    if (out.rateLimit) {
      this.updateWindows(agentId, out.rateLimit.fiveHour, out.rateLimit.sevenDay);
      this.evaluateCutoff(agentId);
    }
    if (changed) this.emitAgent(rt);
    if (out.turnEnded || out.rateLimit) this.emitUsage();
    if (out.turnEnded) {
      // Remember what the turn said; announceIdle hands it to the console once the process reports nothing else is queued.
      const counts = !out.turnEnded.isError && !rt.pendingFinish && !rt.awaitingResult && rt.config.spawnedBy == null && !rt.finished && rt.handoff === null;
      rt.turnTail = counts ? out.turnEnded.resultText.trim() || (this.lastAssistantText(agentId) ?? '').trim() : null;
      if (counts && rt.turnTail !== null) {
        try {
          this.consoleHooks?.onAgentTurnEnd?.(agentId, rt.turnTail);
        } catch (err) {
          this.log(`[${rt.config.name}] turn-end hook failed: ${errText(err)}`);
        }
      }
    }
    if (out.turnEnded && rt.pendingFinish) {
      // The agent called `finish` and its turn is over: stop the process (no more tokens) and move it to the shelf.
      const pending = rt.pendingFinish;
      void this.completeFinish(rt, { ...pending, source: 'agent' }).catch((err) => this.log(`[${rt.config.name}] finish failed: ${errText(err)}`));
    }
    // A worker's reply to the handoff ask (its note) and to the continuation message (reading the note) are not results for the parent.
    const noteTurn = rt.handoffFirstTurn;
    if (out.turnEnded) rt.handoffFirstTurn = false;
    if (out.turnEnded && rt.config.spawnedBy != null && !rt.finished && rt.handoff?.phase !== 'asked' && !noteTurn) this.onSubagentTurnEnded(rt, out.turnEnded);
  }

  // ---- internals: worker reports ----

  /**
   * A turn of a worker has ended (the task, or a follow-up). Success: its final text goes to the parent as `[result from <name>]`,
   * it counts as a report, and the worker stays alive and idle (the parent's `finish` retires it). Error: the parent hears it
   * failed and the worker stays in the error state.
   */
  private onSubagentTurnEnded(rt: Runtime, turn: TurnSummary): void {
    const id = rt.config.id;
    const name = rt.config.name;
    // --max-turns ended the turn: the CLI reports it as an error result, but the worker did work and the parent should get it as a report with a note.
    const atLimit = endedAtTurnLimit(turn.subtype, turn.terminalReason);
    if (turn.isError && !atLimit) {
      this.markReported(rt);
      const reason = firstLine(turn.resultText) || 'the turn failed';
      this.journal.event(id, 'error', `Failed: ${reason}`);
      this.reportToParent(rt, formatFailureMessage(name, reason), `Failed: ${reason}`, true);
      // It stays on the graph in the error state (nothing is running, the user can look at it, a new message resumes it).
      void this.stop(id)
        .then(() => {
          if (this.runtimes.get(id) === rt && !rt.finished) this.setState(rt, 'error', reason);
        })
        .catch((err) => this.log(`[${name}] stop after a failed turn: ${errText(err)}`));
      return;
    }
    const text = turn.resultText.trim() || (this.lastAssistantText(id) ?? '').trim();
    // The console may check the report first (settings briefSchema, gate): bounce it back to the worker once, or add to what the parent reads.
    let review: ReturnType<NonNullable<ConsoleHooks['reviewWorkerReport']>> = null;
    try {
      if (rt.config.spawnedBy) review = this.consoleHooks?.reviewWorkerReport?.(id, rt.config.spawnedBy, text) ?? null;
    } catch (err) {
      this.log(`[${name}] report review failed: ${errText(err)}`);
    }
    if (review === null) {
      this.deliverReport(rt, text, text, atLimit);
      return;
    }
    // The worker still owes its report while the review runs, so its parent cannot finish meanwhile.
    const settle = (r: { bounce: string } | { text: string } | null): void => {
      if (this.runtimes.get(id) !== rt || rt.finished || rt.state === 'stopped' || rt.state === 'error') return;
      if (r && 'bounce' in r) {
        try {
          this.sendMessage(id, r.bounce, { automated: true });
          return;
        } catch (err) {
          this.log(`[${name}] could not bounce its report: ${errText(err)}`);
        }
      }
      this.deliverReport(rt, text, r && 'text' in r ? r.text : text, atLimit);
    };
    if (review instanceof Promise) {
      review.then(settle, (err: unknown) => {
        this.log(`[${name}] report review failed: ${errText(err)}`);
        settle(null);
      });
    } else settle(review);
  }

  /** Delivers a worker's report: counts it, tells the parent (`shown` is what the parent reads, `text` what the worker wrote). */
  private deliverReport(rt: Runtime, text: string, shown: string, atLimit: boolean): void {
    const id = rt.config.id;
    const name = rt.config.name;
    this.markReported(rt);
    rt.reports++;
    rt.lastReport = text;
    rt.lastReportAt = this.now();
    this.store.setReports(id, rt.reports);
    const status = this.status(rt);
    let message = formatResultMessage(name, shown, { tokens: status.tokensUsedTotal, context: status.contextTokens, turns: rt.reports }, atLimit);
    const parentId = rt.config.spawnedBy;
    if (parentId && this.getSettings().reportBatch) {
      // Setting reportBatch: the roster goes on the batch's message (flushReports), not on each report.
      const now = this.now();
      const report: HeldReport = { childId: id, childName: name, message, logText: text, failed: false, heldAt: now };
      // Siblings that still owe the parent a result (given a task or follow-up, not reported yet, able to answer). Unlike
      // runningSubagents/teamOf, a sibling whose process is still closing the turn it just reported in does not count.
      const othersWorking = [...this.runtimes.values()].filter(
        (o) => o !== rt && o.config.spawnedBy === parentId && o.finished === null && o.state !== 'stopped' && o.state !== 'error' && o.awaitingResult,
      ).length;
      const parentLive = this.runtimes.get(parentId)?.finished === null;
      const { batch, timers } = this.heldReports;
      this.emitAgent(rt); // `reported` / `reports` changed
      if (shouldHold({ enabled: parentLive, failed: false, othersWorking, oldestHeldAt: batch.oldest(parentId), now })) {
        batch.hold(parentId, report);
        if (!timers.has(parentId)) {
          const timer = setTimeout(() => {
            timers.delete(parentId);
            this.flushReports(parentId);
          }, REPORT_HOLD_MS);
          timer.unref();
          timers.set(parentId, timer);
        }
        return;
      }
      this.flushReports(parentId, report);
      return;
    }
    if (parentId && this.getSettings().rosterReminders) {
      // The reporting worker's process may not have gone idle yet: it has just reported, so the roster says so.
      const roster = formatRoster(this.teamOf(parentId).map((e) => (e.name === name ? { ...e, state: 'reported' as const, seconds: null, sinceReport: 0 } : e)));
      if (roster !== '') message += `
${roster}`;
    }
    const delivered = this.reportToParent(rt, message, text, false);
    this.emitAgent(rt); // `reported` / `reports` changed
    if (delivered && rt.config.spawnedBy) {
      try {
        this.consoleHooks?.onWorkerResult?.(id, rt.config.spawnedBy, text);
      } catch (err) {
        this.log(`[${name}] report hook failed: ${errText(err)}`);
      }
    }
  }

  /** A worker that will never produce the result it owes (crashed, stopped, deleted before it finished): the parent is told, once. */
  private subagentGaveUp(rt: Runtime, reason: string): void {
    this.markReported(rt);
    this.reportToParent(rt, formatFailureMessage(rt.config.name, reason), `Failed: ${reason}`, true);
  }

  private markReported(rt: Runtime): void {
    rt.awaitingResult = false;
    rt.workStartedAt = null;
    this.store.setResultSent(rt.config.id, true);
  }

  private parentAsPartner(rt: Runtime): CompletionReport['workedWith'] {
    const parentId = rt.config.spawnedBy;
    if (!parentId) return [];
    const name = this.runtimes.get(parentId)?.config.name ?? this.store.getAgent(parentId)?.config.name;
    return name ? [{ agentId: parentId, name }] : [];
  }

  /**
   * Delivers a subagent's result (or failure notice) to its parent as a normal message: queued while the parent is mid-turn,
   * a new turn when it is idle. Logged like an agent message, so the graph edge lights up and both timelines show it.
   * A parent that has finished gets nothing; the user gets a short inbox note instead. A parent that was deleted: dropped.
   * True when the parent got the message.
   */
  private reportToParent(child: Runtime, message: string, logText: string, failed: boolean): boolean {
    const parentId = child.config.spawnedBy;
    if (failed && parentId && this.heldReports.batch.held(parentId).length > 0) {
      // Setting reportBatch: a failure notice is never held; the reports held for the parent go in the same message, before it.
      return this.flushReports(parentId, { childId: child.config.id, childName: child.config.name, message, logText, failed: true, heldAt: this.now() });
    }
    const parent = parentId ? this.runtimes.get(parentId) : undefined;
    if (!parent) {
      this.log(`[${child.config.name}] its parent is gone: the result was dropped`);
      return false;
    }
    const childName = child.config.name;
    if (parent.finished) {
      const shown = oneLineText(logText);
      this.consoleHooks?.systemNote(
        parent.config.id,
        `${childName} ${failed ? 'failed' : 'finished'} after ${parent.config.name} had finished`,
        `${shown.length > 300 ? `${shown.slice(0, 299)}…` : shown} (the whole text is in ${childName}'s chat)`,
      );
      return false;
    }
    try {
      this.sendMessage(parent.config.id, message, { automated: true });
    } catch (err) {
      this.log(`[${childName}] could not deliver its result to ${parent.config.name}: ${errText(err)}`);
      return false;
    }
    this.journal.message(child.config.id, parent.config.id, logText);
    this.journal.event(parent.config.id, 'message_received', failed ? `${childName} failed` : `Result from ${childName}`, child.config.id);
    this.journal.event(child.config.id, 'message_sent', `Reported to ${parent.config.name}`, parent.config.id);
    return true;
  }

  /**
   * Setting reportBatch: delivers the reports held for the parent, then `extra`, as ONE message (the roster line once, at the end),
   * with the journal lines once per report and the console hook once per result, in arrival order, after the send. A finished
   * parent gets nothing (one inbox note per report, as in reportToParent); a deleted one: dropped. Clears the parent's hold timer.
   * True when the parent got the message.
   */
  private flushReports(parentId: string, extra?: HeldReport): boolean {
    const { batch, timers } = this.heldReports;
    const timer = timers.get(parentId);
    if (timer) clearTimeout(timer);
    timers.delete(parentId);
    const all = batch.take(parentId);
    if (extra) all.push(extra);
    if (all.length === 0) return false;
    const names = all.map((r) => r.childName).join(', ');
    const parent = this.runtimes.get(parentId);
    if (!parent) {
      this.log(`[${names}] the parent is gone: ${all.length} result(s) dropped`);
      return false;
    }
    if (parent.finished) {
      for (const r of all) {
        const shown = oneLineText(r.logText);
        this.consoleHooks?.systemNote(
          parentId,
          `${r.childName} ${r.failed ? 'failed' : 'finished'} after ${parent.config.name} had finished`,
          `${shown.length > 300 ? `${shown.slice(0, 299)}…` : shown} (the whole text is in ${r.childName}'s chat)`,
        );
      }
      return false;
    }
    const results = all.filter((r) => !r.failed);
    let roster = '';
    if (results.length > 0 && this.getSettings().rosterReminders) {
      // A worker in the batch may not have gone idle yet: it has reported, so the roster says so.
      const reported = new Set(results.map((r) => r.childName));
      roster = formatRoster(
        this.teamOf(parentId).map((e) => (reported.has(e.name) && e.state !== 'retired' ? { ...e, state: 'reported' as const, seconds: null, sinceReport: e.sinceReport ?? 0 } : e)),
      );
    }
    try {
      this.sendMessage(parentId, joinReports(all, roster), { automated: true });
    } catch (err) {
      this.log(`[${names}] could not deliver ${all.length} result(s) to ${parent.config.name}: ${errText(err)}`);
      return false;
    }
    for (const r of all) {
      this.journal.message(r.childId, parentId, r.logText);
      this.journal.event(parentId, 'message_received', r.failed ? `${r.childName} failed` : `Result from ${r.childName}`, r.childId);
      this.journal.event(r.childId, 'message_sent', `Reported to ${parent.config.name}`, parentId);
    }
    for (const r of results) {
      try {
        this.consoleHooks?.onWorkerResult?.(r.childId, parentId, r.logText);
      } catch (err) {
        this.log(`[${r.childName}] report hook failed: ${errText(err)}`);
      }
    }
    return true;
  }

  /** Setting reportBatch: flushes every parent whose oldest held report has waited REPORT_HOLD_MS (what the hold timers do; for tests with a fake clock). */
  flushDueReports(now: number): void {
    for (const parentId of this.heldReports.batch.parents()) {
      const oldest = this.heldReports.batch.oldest(parentId);
      if (oldest !== null && now - oldest >= REPORT_HOLD_MS) this.flushReports(parentId);
    }
  }

  private updateWindows(agentId: string, fiveHour: UsageWindows['fiveHour'], sevenDay: UsageWindows['sevenDay']): void {
    const same = (a: UsageWindows['fiveHour'], b: UsageWindows['fiveHour']) => a?.utilization === b?.utilization && a?.resetsAt === b?.resetsAt;
    const ts = this.iso();
    const changed = !same(fiveHour, this.windows.fiveHour) || !same(sevenDay, this.windows.sevenDay);
    this.windows = { fiveHour, sevenDay, updatedAt: ts };
    if (!changed) return;
    this.store.insertUsageSnapshot({
      ts,
      agentId,
      fiveHourUtilization: fiveHour?.utilization ?? null,
      fiveHourResetsAt: fiveHour?.resetsAt ?? null,
      sevenDayUtilization: sevenDay?.utilization ?? null,
      sevenDayResetsAt: sevenDay?.resetsAt ?? null,
    });
  }

  // ---- internals: state, persistence, broadcast ----

  private record(rt: Runtime, items: NewTranscriptItem[]): void {
    const sessionId = rt.session?.sessionId ?? '';
    // Big pasted images are kept as files so the database and the transcript pages stay small.
    const kept = externalizeImages(items, path.join(this.opts.dataDir, 'agents', rt.config.id, 'images'));
    const stored = this.store.appendItems(rt.config.id, sessionId, kept);
    if (stored.length > 0) {
      this.deltas.flush(rt.config.id); // streamed text must not arrive after the final item that replaces it
      this.opts.broadcast({ type: 'transcript.appended', agentId: rt.config.id, items: stored });
    }
  }

  private setState(rt: Runtime, state: AgentState, error: string | null): void {
    rt.state = state;
    rt.error = error;
    this.store.setAgentState(rt.config.id, state, error);
    this.emitAgent(rt);
  }

  private summary(rt: Runtime): AgentSummary {
    const worker = rt.config.spawnedBy != null;
    return {
      config: { ...rt.config, position: rt.config.position ?? null },
      status: this.status(rt),
      finished: rt.finished,
      // A worker that has delivered a result and is idle again (nothing owed, no turn running).
      reported: worker && rt.reports > 0 && !rt.awaitingResult && !this.isActive(rt) && rt.state !== 'error',
      reports: worker ? rt.reports : 0,
      ...(this.startChecks.has(rt.config.id) ? { startCheck: this.startChecks.get(rt.config.id) } : {}),
    };
  }

  private totalsOf(rt: Runtime): { tokensUsed: number; costUsd: number } {
    return (rt.totals ??= this.store.agentTotals(rt.config.id));
  }

  private status(rt: Runtime): AgentStatus {
    const totals = this.totalsOf(rt);
    return {
      agentId: rt.config.id,
      state: rt.state,
      generation: rt.session?.gen ?? 1,
      sessionId: rt.session?.sessionId ?? null,
      contextTokens: rt.contextTokens,
      contextWindow: rt.contextWindow,
      handoffThreshold: rt.config.handoffThreshold,
      tokensUsedTotal: totals.tokensUsed,
      tokensThisGen: rt.session?.tokensUsed ?? 0,
      costUsd: totals.costUsd,
      fastMode: rt.fastMode,
      queued: this.pending.filter((p) => p.agentId === rt.config.id).length + rt.deferred.length + rt.held.length + (rt.config.external ? this.store.countExternal(rt.config.id) : 0),
      paused: rt.paused,
      board: rt.board,
      error: rt.error,
      updatedAt: rt.updatedAt,
    };
  }

  private emitAgent(rt: Runtime): void {
    rt.updatedAt = this.iso();
    const agent = this.summary(rt);
    // The role prompt can be long and changes rarely: it travels with the first broadcast and after an edit, not with every status change.
    if (rt.sentPrompt === rt.config.systemPrompt) {
      const { systemPrompt: _omit, ...config } = agent.config;
      this.opts.broadcast({ type: 'agent.updated', agent: { ...agent, config: config as AgentConfig } });
    } else {
      rt.sentPrompt = rt.config.systemPrompt;
      this.opts.broadcast({ type: 'agent.updated', agent });
    }
  }

  private emitUsage(): void {
    this.opts.broadcast({ type: 'usage.updated', usage: this.usage() });
  }

  /**
   * ConsoleAgents (setting reviewerRuns): writes server/hooks/console-check.mjs into the agent's work folder, with the console repo's root filled in
   * so the helper can find Playwright there. Idempotent: an identical copy is left alone, an older copy of ours (first line carries the marker) is
   * overwritten, any other file of that name is not touched (returns false).
   */
  installCheckHelper(id: string): boolean {
    const dir = this.workingDir(id);
    const src = path.join(path.dirname(this.opts.readGuardHook), CHECK_HELPER_NAME);
    const repoRoot = path.resolve(path.dirname(this.opts.readGuardHook), '..', '..');
    const text = fs.readFileSync(src, 'utf8').replace('const REPO_ROOT = null;', `const REPO_ROOT = ${JSON.stringify(repoRoot)};`);
    const dest = path.join(dir, CHECK_HELPER_NAME);
    if (fs.existsSync(dest)) {
      const current = fs.readFileSync(dest, 'utf8');
      if (current === text) return true;
      if (current.split(/\r?\n/, 1)[0]?.trim() !== CHECK_HELPER_MARKER) return false;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dest, text);
    return true;
  }

  /**
   * ConsoleAgents (setting briefAttach): the text of the agent's most recent message from the user. The transcript stores no `automated` flag, so
   * a console or agent line is told apart by its text: those all start with '[' ("[console]", "[result from", "[request from", "[message from").
   * Null when there is none.
   */
  lastUserRequest(id: string): string | null {
    let before = this.store.lastSeq(id) + 1;
    while (before > 1) {
      const page = this.store.listTranscriptBefore(id, before, 200);
      if (page.length === 0) break;
      for (let i = page.length - 1; i >= 0; i--) {
        const item = page[i]!;
        if (item.kind === 'user_message' && item.text.trim() !== '' && !item.text.trimStart().startsWith('[')) return item.text;
      }
      before = page[0]!.seq;
    }
    return null;
  }

  /** The user's original request: the agent's first user message that is not a console or worker message. Empty when there is none. */
  private originalRequest(id: string): string {
    for (const item of this.store.listTranscript(id, 0, 200)) {
      if (item.kind === 'user_message' && item.text.trim() !== '' && !/^\s*\[(console|result from)/i.test(item.text)) return item.text;
    }
    return '';
  }

  /** What the evaluator (setting evaluator) said about this agent's first `finish`, or undefined. */
  evaluatorResult(id: string): (EvaluatorOutcome & { at: string }) | undefined {
    return this.evaluatorResults.get(id);
  }

  /**
   * ConsoleAgents (setting evaluator = 'firstFinish'): runs the one-shot evaluator process in the agent's work folder and records the verdict:
   * in memory (evaluatorResult), in data/agents/<id>/evaluator.json, in the server log and as a timeline line "Evaluator: fail, 2 misses, $0.042, 41s".
   * Never rejects.
   */
  async runEvaluator(id: string, input: { outcome: string; decisions: string[]; board: Board | null; gateOutput: string | null }): Promise<EvaluatorOutcome | null> {
    try {
      const cwd = this.workingDir(id);
      const prompt = buildEvaluatorPrompt({ request: this.originalRequest(id), board: input.board, decisions: input.decisions, outcome: input.outcome, files: listWorkFiles(cwd), gateOutput: input.gateOutput });
      const exe = this.opts.evaluatorExe ?? process.env.CONSOLE_EVALUATOR_EXE;
      const outcome = await runEvaluator(
        prompt,
        exe
          ? { exe, exePrefixArgs: this.opts.evaluatorExePrefixArgs, cwd, timeoutMs: this.opts.evaluatorTimeoutMs }
          : { exe: this.opts.claudeExe, exePrefixArgs: this.opts.exePrefixArgs, cwd, timeoutMs: this.opts.evaluatorTimeoutMs },
        this.now,
      );
      const record = { ...outcome, at: this.iso() };
      this.evaluatorResults.set(id, record);
      const name = this.runtimes.get(id)?.config.name ?? id;
      const line = `Evaluator: ${outcome.verdict}, ${outcome.misses.length} miss${outcome.misses.length === 1 ? '' : 'es'}, $${outcome.costUsd.toFixed(3)}, ${Math.round(outcome.durationMs / 1000)}s${outcome.status === 'ok' ? '' : ` (${outcome.status})`}`;
      this.log(`[${name}] ${line}${outcome.misses.length > 0 ? `: ${outcome.misses.map((m) => m.requirement).join('; ')}` : ''}`);
      this.journal.event(id, 'request', line);
      try {
        const dir = path.join(this.opts.dataDir, 'agents', id);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'evaluator.json'), JSON.stringify(record, null, 2));
      } catch (err) {
        this.log(`could not write evaluator.json: ${errText(err)}`);
      }
      return outcome;
    } catch (err) {
      this.log(`evaluator failed for ${id}: ${errText(err)}`);
      return null;
    }
  }

  /** The folder the agent works in: its own working folder, else the shared workspace. Throws 404 for an unknown agent. */
  workingDir(id: string): string {
    return this.mustGet(id).config.cwd ?? this.getSettings().workspaceDir;
  }

  private mustGet(id: string): Runtime {
    const rt = this.runtimes.get(id);
    if (!rt) throw notFound(`agent ${id}`);
    return rt;
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }
}

function blankSession(agentId: string, sessionId: string, startedAt: string, model: string): SessionRow {
  return {
    agentId, gen: 1, sessionId, startedAt, endedAt: null, reason: null, model, confirmed: false,
    tokensUsed: 0, costUsd: 0, cumTokens: 0, cumCost: 0, contextTokens: 0, contextWindow: null,
  };
}

/** A cached past-hour token sum is trusted this long unless the agent logged tokens meanwhile. */
const USAGE_CACHE_MS = 30_000;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Last non-empty line of a text (the end of a stderr tail is where the reason is), cut to a short length. */
function lastLine(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const line = lines[lines.length - 1] ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

function oneLineText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function firstLine(text: string): string {
  const line = (text.split('\n').find((l) => l.trim() !== '') ?? '').trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
