import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AUTO_ROUNDS_MAX,
  AUTO_ROUNDS_MIN,
  CONSOLE_SERVER,
  DEFAULT_AUTO_ROUNDS,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_MESSAGE_POLICY,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_WORKER_EFFORT,
  DEFAULT_WORKER_MODEL,
  MESSAGE_POLICIES,
  WEEKLY_CUTOFF_DEFAULT,
  WEEKLY_CUTOFF_MAX,
  WEEKLY_CUTOFF_MIN,
  consoleToolName,
  cutoffLifts,
  cutoffPercent,
  findModel,
  formatCutoffDate,
  isOutage,
  pastCutoff,
  supportsFastMode,
} from '@console/shared';
import type {
  AgentChangesResponse,
  AgentConfig,
  CompletionReport,
  FileDiffResponse,
  PageCheck,
  EffortLevel,
  FinishedInfo,
  GenerationInfo,
  InterruptCause,
  NotificationSettings,
  MessagePolicy,
  OutageKind,
  Board,
  PermissionMode,
  AgentState,
  AgentStatus,
  AgentSummary,
  CreateAgentRequest,
  ImageInput,
  MessageSource,
  NewTranscriptItem,
  PauseAllResponse,
  ServerMessage,
  Settings,
  TranscriptItem,
  UpdateAgentResponse,
  UpdateSettingsRequest,
  UsageLimit,
  UsageSummary,
  UsageWindows,
} from '@console/shared';
import { ApiError, badRequest, notFound } from '../errors.js';
import { Journal } from '../journal.js';
import { ensureWorkspaceDir } from '../workspace.js';
import { repoRoot } from '../config.js';
import { clip } from '../text.js';
import type { MessageOrigin, QueueRow, SessionRow, Store } from '../store.js';
import { parseNotifications, type AgentPatch } from '../validate.js';
import { buildSummaryReport, workedWith } from './finish.js';
import { changedFiles, diffOf, editsOf, isScratch, pagesToCheck, reportFiles, type RawEdit } from './changes.js';
import { externalizeImages } from './input.js';
import { buildAgentSettings, buildLaunch, effectivePermissionMode, type Launch, type LaunchLevers } from './launch.js';
import { outageKind, usageLimitKind, type ParseOutput, type TurnSummary } from './parser.js';
import { defaultProbes, type OutageProbes } from './probes.js';
import { AgentProcess, type ProcessExit, type ProcessStatus } from './process.js';
import { DeltaBatcher } from './deltas.js';
import { REPORT_HOLD_MS, ReportBatcher, joinReports, shouldHold, type HeldReport } from './report-batch.js';
import { composePrompt } from '../console/protocol.js';
import { isBypass } from '../console/bypass.js';
import { formatClock } from '../console/nudges.js';
import type { AgentLite, AskingWorker } from '../console/service.js';
import { ROLE_DEFAULTS, effectiveRolePrompt } from './roles.js';
import { fallbackHandoffNote, formatContext, handoffAskText, handoffBlocker, handoffContinuationText, pickHandoffNote, shouldAskHandoff, type HandoffCheck } from './handoff.js';
import {
  formatFailureMessage,
  formatResultMessage,
  formatRoster,
  ownsConflict,
  ownsKey,
  type TeamEntry,
  pickWorkerSprite,
  reportOutcome,
  workerPrompt,
  taskHeadline,
  uniqueWorkerName,
  neutralizeResultText,
} from './worker.js';
import { teamState, workState, type WorkInput } from './work-state.js';

export type { MessageOrigin } from '../store.js';

/** What the agent's `deliver` carries to the report: its words, its next steps, and what the console saw when it opened the changed pages. */
export interface DeliveryInput {
  outcome: string;
  decisions: string[];
  /** What it would do next, most valuable first (validated by the service); empty: nothing worth doing. */
  next: string[];
  checks?: PageCheck[];
  pagesNotChecked?: number;
}

/**
 * The line the console sends an orchestrator on with after an accepted delivery: `round` of `limit` rounds on its own, and its first
 * next step (given a final full stop when it has no end punctuation).
 */
export function continueText(round: number, limit: number, step: string): string {
  const s = step.trim();
  const ended = /[.!?…]$/.test(s) ? s : `${s}.`;
  return `${CONTINUE_PREFIX}round ${round} of ${limit}: ${ended} Deliver again when it is done and checked.`;
}

/** How every continue line starts: a waiting one is found by it and withdrawn when the user writes first. */
export const CONTINUE_PREFIX = '[console] Delivered: the user has your report. Go on by yourself, ';

export const DEFAULT_HANDOFF_THRESHOLD = 100_000;
const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** A working process that printed nothing (and has no tool call inside its own time) for this long is stalled. */
export const STALL_MS = 10 * 60_000;
/** After a server start, agents that were mid-turn are continued this long later (unless the team is paused first). */
export const RESTART_GRACE_MS = 20_000;
/** A turn that failed with an API error (or a process that crashed mid-turn) is continued this long later, once per task. */
export const ERROR_RETRY_MS = 60_000;
/** A worker whose process has been idle between turns this long is stopped quietly; its next message resumes the session. */
export const IDLE_WORKER_STOP_MS = 5 * 60_000;
/** A plan limit is tried again this long after its reset time. */
export const LIMIT_SLACK_MS = 60_000;
/** A plan limit whose reset time is unknown is tried again after this long. */
export const LIMIT_FALLBACK_MS = 30 * 60_000;
/** When a usage limit lifts, the agents it interrupted are continued this far apart (top-level agents first). */
export const LIMIT_CONTINUE_GAP_MS = 2000;
/** While Claude cannot be reached (signed out, offline), the console checks this often whether it is back. */
export const OUTAGE_CHECK_MS = 30_000;
/** A sign-out that lasted OUTAGE_SLOW_AFTER_MS is checked this often from then on (the user is away; the check spawns the CLI). */
export const OUTAGE_SLOW_CHECK_MS = 5 * 60_000;
export const OUTAGE_SLOW_AFTER_MS = 10 * 60_000;

/** The `<why>` of the line an interrupted agent is continued with. */
const INTERRUPT_WHY: Record<InterruptCause, string> = {
  pause: 'the user paused you',
  limit: 'the usage limit was reached',
  outage: 'Claude could not be reached',
  restart: 'the console restarted',
  stall: 'no output for 10 minutes',
  error: 'the API returned an error',
};

/** The same causes as the timeline says them. */
const INTERRUPT_NOTE: Record<InterruptCause, string> = {
  pause: 'it was paused',
  limit: 'the usage limit was reached',
  outage: 'Claude could not be reached',
  restart: 'the console restarted',
  stall: 'no output for 10 minutes',
  error: 'the API returned an error',
};

/** The line an interrupted agent is continued with, on the same session. */
export function interruptedLine(cause: InterruptCause, doing: string): string {
  return `[console] You were interrupted (${INTERRUPT_WHY[cause]}) while ${doing}. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.`;
}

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
  /** A quiet, already-handled note in the user's inbox history (e.g. a worker's result that had nowhere to go). */
  systemNote(agentId: string, title: string, detail: string): void;
  /** A top-level agent's turn ended with nothing else queued for it; `text` is its final message (the console may turn a question in it into an inbox card). */
  onAgentIdle?(agentId: string, text: string): void;
  /** A worker's turn ended and `text` (its report, possibly empty) was delivered to its parent as `[result from <name>]`. */
  onWorkerResult?(workerId: string, parentId: string, text: string): void;
  /** A worker made a tool call (the console records the files it wrote). */
  onWorkerToolCall?(workerId: string, name: string, input: Record<string, unknown>): void;
  /** A worker's failed tool call came back (the console counts the writes the owns-guard hook denied). */
  onWorkerToolResult?(workerId: string, ok: boolean, text: string): void;
  /** A top-level agent made a tool call (the console counts the calls of the turn). */
  onAgentToolCall?(agentId: string, name: string, input: Record<string, unknown>): void;
  /** A top-level agent's turn ended, whether or not anything else is queued for it; `text` is its final message (the deliver nudge). */
  onAgentTurnEnd?(agentId: string, text: string): void;
  /**
   * A worker's turn ended with `text`. Null: deliver as is. `{ bounce }`: send that message to the worker instead and wait for its next
   * report. `{ text }`: deliver this text to the parent.
   */
  reviewWorkerReport?(workerId: string, parentId: string, text: string): { bounce: string } | { text: string } | null;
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
   * Script of the PostToolUse hook that ends a top-level agent's turn right after an accepted `deliver` (see buildDeliverStopHookSettings).
   * Null or omitted: no hook, so the agent writes a closing line after `deliver`.
   */
  deliverStopHook?: string | null;
  /** The page check helper the prompts name (server/hooks/console-check.mjs). Default: console-check.mjs next to the read guard. */
  checkHelper?: string;
  /** Valid sprite ids (assets/sprites.json). */
  sprites: readonly string[];
  broadcast: (message: ServerMessage) => void;
  partialMessages?: boolean;
  /** Grace period between closing stdin and killing the process. */
  stopGraceMs?: number;
  /** Without it, agents start with no console tools (unit tests of the runtime). */
  mcpServer?: McpServerSpec;
  now?: () => number;
  log?: (message: string) => void;
  /** How the console finds out that a sign-out or a lost connection is over. Default: `claude auth status` and a DNS lookup (probes.ts). */
  probes?: OutageProbes;
}

/** Who a taken-up message is from, for the transcript: the stored row's sender, or the console when no row was written for it. */
export function messageSource(row: Pick<QueueRow, 'origin' | 'fromId'> | undefined, nameOf: (agentId: string) => string | null): MessageSource {
  if (!row) return { origin: 'console' };
  if (row.origin === 'user' || row.fromId === null) return { origin: row.origin };
  const name = nameOf(row.fromId);
  return { origin: row.origin, agentId: row.fromId, ...(name === null ? {} : { name }) };
}

/** How a message reaches an agent: who it is from, and its pasted images. */
export interface SendOptions {
  origin: MessageOrigin;
  /** The agent that wrote it (parent and agent messages). */
  fromId?: string | null;
  images?: ImageInput[];
  /**
   * A user message that asks and does not direct (the "status?" button): it is not collected as a request and the count of rounds
   * the agent has gone on by itself stays where it is.
   */
  aside?: boolean;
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
  /** Set while a config-change restart (or a handoff's switch) is in flight. A newer `token` than the one stored cancels it. */
  restart: { token: number } | null;
  token: number;
  fastMode: { state: string; reason: string | null } | null;
  board: Board | null;
  /** Paused by the user on its own (persisted). Its messages wait in the queue until Resume. */
  paused: boolean;
  /** Every stored message for the agent (agent_queue), oldest first. A row leaves when the CLI echoes it (it took it up). */
  queue: QueueRow[];
  /**
   * What was written to the current process and not echoed yet, in write order: a queue row id, or null for a line the manager wrote
   * directly (the handoff ask and continuation, the interrupted line). Echoes come in write order, so the head is the next echo.
   */
  inFlight: Array<number | null>;
  /** A turn cut short that waits to be continued on the same session (persisted), and what it was doing. */
  interrupted: InterruptCause | null;
  interruptedDoing: string | null;
  /** Continue the interrupted turn as soon as the process that is stopping has exited (a Resume that came during the stop). */
  continueOnExit: boolean;
  /** API errors and mid-turn crashes since the last successful turn end: the first is retried, the second is a failure. */
  failures: number;
  /** Stalls since the last successful turn end: the first is restarted, the second is a failure. */
  stalls: number;
  /**
   * The user's own Stop ended its work (persisted). It holds: only a message from the user starts it again; messages from the console
   * and from agents are stored and wait. Cleared when the user writes to it, resumes, revives it or starts a fresh session.
   */
  stoppedByUser: boolean;
  /** The next exit is the quiet stop of an idle worker: nothing goes in the chat. */
  quietStop: boolean;
  /** When the process last went idle between turns (ms, this.now); null while a turn runs or without a process. */
  idleSince: number | null;
  /** Workers: the files it owns (from `spawn`, persisted). */
  owns: string[] | null;
  /** The user's messages since the agent's last report (persisted). */
  userRequests: string[];
  /**
   * A worker waiting for its parent's answer to its question (persisted with the question's title): until the parent's next message, or
   * the user's, its turn ends deliver no report. `since` is when it asked (ms, this.now; the server start for a mark made before it).
   */
  asked: { title: string | null; since: number } | null;
  /** Set when the agent finished: it sits on the Completed shelf, its process is stopped and nothing is delivered to it. */
  finished: FinishedInfo | null;
  /** The agent called `deliver` mid-turn: its report waits for the current turn to end. */
  pendingDelivery: DeliveryInput | null;
  /** Top-level agents: its latest delivery (persisted). */
  delivered: FinishedInfo | null;
  /** When the round in progress began: the first stored message it took up after its last report (ms, this.now; persisted). Null: none since. */
  roundStartedAt: number | null;
  /** Orchestrators: rounds in a row it started on its own since the user last wrote to it (persisted). */
  selfRounds: number;
  /**
   * A worker that has a task or follow-up from its parent whose result has not reached the parent yet. Set when the parent sends it
   * a message; cleared when its result, or a failure notice, is delivered or held for a batch. `result_sent` is persisted only once
   * the result is in the parent's queue, so a report held in a batch is rebuilt after a restart.
   */
  awaitingResult: boolean;
  /**
   * Workers: the turn running (or the next one to end) took up a message from the parent, so its end is a report. Messages from the
   * user or the console do not set it: their reply stays in the worker's chat. After a restart it is restored from `awaitingResult`.
   */
  turnOwes: boolean;
  /** Workers: results delivered to the parent so far (persisted as agents.reports). */
  reports: number;
  /** Workers: when the task or follow-up it is on was sent (ms, this.now); null when it owes nothing, or after a server restart. */
  workStartedAt: number | null;
  /** Workers: the text of the latest result delivered, kept for the retire report. Null before the first report and after a restart (the transcript is read then). */
  lastReport: string | null;
  /** Workers: when the latest result was delivered (ms, this.now); null before the first and after a restart. For the roster's "idle 2m". */
  lastReportAt: number | null;
  /**
   * Workers: the parent's name as it was when the worker was made (or first launched after a restart), used in its prompt.
   * Frozen on purpose: the prompt is part of the launch signature, and a parent that is renamed or deleted must not make a
   * worker that is mid-turn look outdated (that would hold its messages until the turn ends).
   */
  parentName: string | null;
  /** Final text of the turn that just ended, kept until the process reports it is idle (nothing else queued). Null when the turn does not count (error, a delivery, finished, worker). */
  turnTail: string | null;
  /**
   * Threshold handoff in progress (agent/handoff.ts): the note was asked for at `askedAt` (the next turn end completes the handoff), or
   * the switch to the next generation is running (the old process is stopping, the new one starts with the note). Messages that
   * arrive meanwhile wait in the queue and reach the new generation.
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

export interface AgentInspection {
  pid: number | undefined;
  launch: Launch | null;
  cumulativeIncludesPrior: boolean | null;
}

/**
 * Owns every agent: config, lifecycle, the one message queue, pauses, interrupted turns, usage limits, the stall watchdog, the
 * worker cap, persistence of what processes emit, and broadcasting changes.
 *
 * Every message for an agent is stored (agent_queue) before it is acted on, and `pump` hands the stored messages to the process when
 * the agent can take them (canTake). A turn cut short by a pause, a usage limit, a server stop, a stall or an API error is marked
 * interrupted and continued later on the same session; only the user's own Stop ends an agent's work.
 *
 * Config changes (model, effort, fallback model, fast mode, token mode, role prompt) apply from the agent's NEXT
 * MESSAGE: a running process keeps the flags it was launched with, and when the next message finds it outdated
 * the manager stops it gracefully and starts a new one with `--resume <same session>` and the new flags (the
 * conversation is kept). A change made mid-turn applies after the current turn: messages sent in between wait in the queue.
 * Name, sprite and handoff threshold take effect immediately.
 */
export class AgentManager {
  private readonly runtimes = new Map<string, Runtime>();
  /** Worker reports held per parent while siblings still work, and one unref'd flush timer per parent. Rebuilt at boot from the workers whose result was not delivered. */
  private readonly heldReports = { batch: new ReportBatcher(), timers: new Map<string, ReturnType<typeof setTimeout>>() };
  /** Streamed deltas leave in batches per agent (one /ws frame per ~40 ms, not per delta). */
  private readonly deltas = new DeltaBatcher((agentId, deltas) => this.opts.broadcast({ type: 'transcript.deltas', agentId, deltas }));
  /** "Past hour" token sums per agent ('*' = all agents), recomputed when that agent logs tokens or after USAGE_CACHE_MS. */
  private readonly hourCache = new Map<string, { at: number; tokens: number }>();
  /** The user paused the whole team (persisted as the `teamPaused` setting). Only resumeAll ends it. */
  private teamPaused = false;
  /** The usage limit in force (a weekly cutoff or a plan limit), or null. */
  private limit: UsageLimit | null = null;
  /** Agents that were mid-turn when the previous server stopped, continued at `at` unless the team is paused first. */
  private restartResume: { at: number; agents: string[] } | null = null;
  /** Timed work by key (limit lift, error retries, staggered continuations, the restart grace): run by `tick` and by one unref'd timer. */
  private readonly jobs = new Map<string, { at: number; run: () => void }>();
  private jobTimer: ReturnType<typeof setTimeout> | null = null;
  private runningJobs = false;
  private readonly store: Store;
  private readonly opts: ManagerOptions;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private windows: UsageWindows = { fiveHour: null, sevenDay: null, updatedAt: null };
  private consoleHooks: ConsoleHooks | null = null;
  private readonly journal: Journal;
  private shuttingDown = false;
  private readonly probes: OutageProbes;
  /** A probe of an outage is running (at most one at a time). */
  private probing = false;

  constructor(options: ManagerOptions) {
    this.opts = options;
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.probes = options.probes ?? defaultProbes(options.claudeExe, options.exePrefixArgs ?? []);
    this.journal = new Journal(options.store, options.broadcast, this.now);
    this.log = options.log ?? (() => undefined);

    // Crash recovery: processes recorded as running died with the previous server; the ones that were mid-turn are marked interrupted.
    const recovered = this.store.recoverAfterCrash(this.iso());
    if (recovered.recovered.length > 0) this.log(`recovered ${recovered.recovered.length} agent(s) left running by a previous server`);

    const queues = new Map<string, QueueRow[]>();
    for (const row of this.store.listAllQueues()) {
      const list = queues.get(row.agentId);
      if (list) list.push(row);
      else queues.set(row.agentId, [row]);
    }
    for (const row of this.store.listAgents()) {
      const session = this.store.latestSession(row.config.id) ?? null;
      this.runtimes.set(row.config.id, {
        ...this.blankRuntime(row.config),
        state: row.state,
        error: row.error,
        session,
        contextTokens: session?.contextTokens ?? 0,
        contextWindow: session?.contextWindow ?? null,
        board: row.board,
        paused: row.paused,
        queue: queues.get(row.config.id) ?? [],
        interrupted: row.finished === null ? row.interrupted : null,
        interruptedDoing: row.interruptedDoing,
        owns: row.owns,
        userRequests: row.userRequests,
        asked: row.askedParent ? { title: row.askedTitle, since: this.now() } : null,
        stoppedByUser: row.stoppedByUser,
        finished: row.finished,
        delivered: row.config.spawnedBy == null ? row.delivered : null,
        roundStartedAt: row.roundStartedAt,
        selfRounds: row.selfRounds,
        awaitingResult: row.config.spawnedBy != null && !row.resultSent && row.finished === null,
        // A task taken up before the restart: its message left the queue, so the next turn end of the worker reports.
        turnOwes: row.config.spawnedBy != null && !row.resultSent && row.finished === null && !(queues.get(row.config.id) ?? []).some((r) => r.origin === 'parent'),
        reports: row.reports,
        parentName: null,
      });
    }

    this.teamPaused = this.store.getSetting('teamPaused') === 'true';
    const snap = this.store.latestUsageSnapshot();
    if (snap) {
      this.windows = {
        fiveHour: snap.fiveHourUtilization === null || !snap.fiveHourResetsAt ? null : { utilization: snap.fiveHourUtilization, resetsAt: snap.fiveHourResetsAt },
        sevenDay: snap.sevenDayUtilization === null || !snap.sevenDayResetsAt ? null : { utilization: snap.sevenDayUtilization, resetsAt: snap.sevenDayResetsAt },
        updatedAt: snap.ts,
      };
    }
    // A weekly cutoff survives a restart: the last window on record is still past the cutoff and has not reset.
    const week = this.windows.sevenDay;
    const cutoff = this.getSettings().weeklyCutoff;
    if (week && pastCutoff(week, cutoff) && Date.parse(week.resetsAt) > this.now()) {
      this.limit = { kind: 'weekly_cutoff', utilization: week.utilization, cutoff, resetsAt: week.resetsAt, since: this.windows.updatedAt ?? this.iso() };
      this.scheduleLimitLift();
    }

    // Turns cut short before the restart. Timers of stalls and error retries died with the old server, and a plan limit is not kept:
    // those continue like a restart. A pause stays a pause (Resume), a limit mark waits for the weekly cutoff still in force. An
    // outage is not kept either (the next try finds out): an outage mark is a limit mark.
    const resumeAfter: string[] = [];
    for (const rt of this.runtimes.values()) {
      if (rt.interrupted === null || rt.interrupted === 'pause') continue;
      if ((rt.interrupted === 'limit' || rt.interrupted === 'outage') && this.limit !== null) continue;
      if (rt.interrupted !== 'restart') this.markInterrupted(rt, 'restart', rt.interruptedDoing ?? 'working', false);
      resumeAfter.push(rt.config.id);
    }
    if (resumeAfter.length > 0 && !this.teamPaused) {
      const at = this.now() + RESTART_GRACE_MS;
      this.restartResume = { at, agents: resumeAfter };
      this.schedule('restart', at, () => this.continueAfterRestart());
      this.log(`${resumeAfter.length} agent(s) were mid-turn when the server stopped: they continue in ${RESTART_GRACE_MS / 1000}s`);
    }
    ensureWorkspaceDir(this.getSettings().workspaceDir, repoRoot);
  }

  private blankRuntime(config: AgentConfig): Runtime {
    return {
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
      restart: null,
      token: 0,
      fastMode: null,
      board: null,
      paused: false,
      queue: [],
      inFlight: [],
      interrupted: null,
      interruptedDoing: null,
      continueOnExit: false,
      failures: 0,
      stalls: 0,
      stoppedByUser: false,
      quietStop: false,
      idleSince: null,
      owns: null,
      userRequests: [],
      asked: null,
      finished: null,
      pendingDelivery: null,
      delivered: null,
      roundStartedAt: null,
      selfRounds: 0,
      awaitingResult: false,
      turnOwes: false,
      reports: 0,
      workStartedAt: null,
      lastReport: null,
      lastReportAt: null,
      parentName: null,
      turnTail: null,
      handoff: null,
      handoffFirstTurn: false,
      handoffGrace: false,
    };
  }

  /** Connects the console service (tokens for console-mcp, cleanup when a process ends), then delivers what was stored before the restart. */
  attachConsole(hooks: ConsoleHooks): void {
    this.consoleHooks = hooks;
    this.rebuildHeldReports();
    this.pumpAll();
  }

  // ---- settings ----

  getSettings(): Settings {
    const permission = this.store.getSetting('permissionMode');
    const workspace = this.store.getSetting('workspaceDir');
    const policy = this.store.getSetting('messagePolicy');
    const max = Number(this.store.getSetting('maxConcurrentAgents'));
    const cutoff = Number(this.store.getSetting('weeklyCutoff'));
    const workerModel = this.store.getSetting('workerModel');
    const workerEffort = this.store.getSetting('workerEffort');
    const rounds = Number(this.store.getSetting('autoRounds') ?? NaN);
    return {
      notifications: this.storedNotifications(),
      messagePolicy: MESSAGE_POLICIES.find((p) => p === policy) ?? DEFAULT_MESSAGE_POLICY,
      permissionMode: (permission as Settings['permissionMode'] | undefined) ?? 'bypassPermissions',
      workspaceDir: workspace ?? path.join(this.opts.dataDir, 'workspace'),
      maxConcurrentAgents: Number.isInteger(max) && max > 0 ? max : DEFAULT_MAX_CONCURRENT,
      weeklyCutoff: Number.isFinite(cutoff) && cutoff >= WEEKLY_CUTOFF_MIN && cutoff <= WEEKLY_CUTOFF_MAX ? cutoff : WEEKLY_CUTOFF_DEFAULT,
      workerModel: workerModel !== undefined && findModel(workerModel) ? workerModel : DEFAULT_WORKER_MODEL,
      workerEffort: EFFORT_LEVELS.find((e) => e === workerEffort) ?? DEFAULT_WORKER_EFFORT,
      autoRounds: Number.isInteger(rounds) && rounds >= AUTO_ROUNDS_MIN && rounds <= AUTO_ROUNDS_MAX ? rounds : DEFAULT_AUTO_ROUNDS,
    };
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
   * process restarts it on the same session, after the turn and never in the middle of one (see pump). A raised cap
   * delivers waiting messages now.
   *
   * Switching to Bypass also approves the permission prompts already waiting: a blocked tool call keeps its turn open, so
   * without that the agent would never reach the turn boundary where it picks up the new flags. A prompt that a still-old
   * process raises later is approved by the console service as it arrives (the service reads the mode).
   */
  updateSettings(patch: UpdateSettingsRequest): Settings {
    if (patch.workspaceDir !== undefined) ensureWorkspaceDir(patch.workspaceDir, repoRoot);
    for (const [key, value] of Object.entries(patch)) this.store.setSetting(key, key === 'notifications' ? JSON.stringify(value) : String(value));
    if (patch.permissionMode !== undefined && isBypass(patch.permissionMode)) this.consoleHooks?.onBypassEnabled();
    // A moved cutoff is measured against the last window on record at once: lowered under it, everything stops; raised above it, the cutoff lifts.
    if (patch.weeklyCutoff !== undefined) this.evaluateCutoff(null);
    this.pumpAll();
    return this.getSettings();
  }

  // ---- usage limits ----

  /** The usage limit in force, or null. A limit whose time has come is lifted here (nothing else would notice while everything waits). */
  usageLimit(): UsageLimit | null {
    this.checkLimit(this.now());
    return this.limit;
  }

  /**
   * When the console tries again: a weekly cutoff at the window's reset, a plan limit a minute after its reset time, an outage at its
   * next check (`resetsAt`).
   */
  private limitLiftAt(limit: UsageLimit): number {
    const at = Date.parse(limit.resetsAt);
    if (isOutage(limit)) return Number.isFinite(at) ? at : this.now() + OUTAGE_CHECK_MS;
    const base = Number.isFinite(at) ? at : this.now() + LIMIT_FALLBACK_MS;
    return limit.kind === 'weekly_cutoff' ? base : base + LIMIT_SLACK_MS;
  }

  /** When the limit lifts, as the user and the agents read it: a clock time for the session window, a day and time for anything weekly (days away). */
  private limitWhen(limit: UsageLimit): string {
    const at = this.limitLiftAt(limit);
    return limit.kind === 'five_hour' ? formatClock(at) : formatCutoffDate(new Date(at).toISOString());
  }

  private checkLimit(now: number): void {
    const limit = this.limit;
    if (!limit || now < this.limitLiftAt(limit)) return;
    if (isOutage(limit)) this.probeOutage(limit);
    else this.liftLimit(limit.kind === 'weekly_cutoff' ? 'the weekly window reset' : 'its reset time has passed');
  }

  /**
   * An outage's check is due: its probe runs (one at a time). Back: the hold lifts and the agents continue. Not back: the next check
   * is OUTAGE_CHECK_MS away (OUTAGE_SLOW_CHECK_MS for a sign-out older than OUTAGE_SLOW_AFTER_MS).
   */
  private probeOutage(limit: UsageLimit): void {
    if (this.probing) return;
    this.probing = true;
    const kind = limit.kind;
    let probe: Promise<boolean>;
    try {
      probe = kind === 'signed_out' ? this.probes.signedIn() : this.probes.online();
    } catch {
      probe = Promise.resolve(false);
    }
    void probe
      .catch(() => false)
      .then((back) => {
        this.probing = false;
        if (this.shuttingDown) return;
        if (this.limit !== limit) {
          // Lifted or replaced while the probe ran: a check of the new state that came meanwhile was skipped, so it is armed again.
          this.scheduleLimitLift();
          return;
        }
        if (back) {
          this.liftLimit(kind === 'signed_out' ? 'the sign-in is back' : 'the connection is back');
          return;
        }
        const now = this.now();
        const slow = kind === 'signed_out' && now - Date.parse(limit.since) >= OUTAGE_SLOW_AFTER_MS;
        this.limit = { ...limit, resetsAt: new Date(now + (slow ? OUTAGE_SLOW_CHECK_MS : OUTAGE_CHECK_MS)).toISOString() };
        this.scheduleLimitLift();
      });
  }

  private scheduleLimitLift(): void {
    if (!this.limit) {
      this.cancel('limit');
      return;
    }
    this.schedule('limit', this.limitLiftAt(this.limit), () => this.checkLimit(this.now()));
  }

  /** Measures the last weekly window on record against the setting; enters or lifts the weekly cutoff. `agentId`: whose event it was (the inbox note is filed under it). */
  private evaluateCutoff(agentId: string | null): void {
    const week = this.windows.sevenDay;
    const cutoff = this.getSettings().weeklyCutoff;
    if (this.limit?.kind === 'weekly_cutoff') {
      if (cutoffLifts(this.limit, week, cutoff, this.now())) this.liftLimit(week && !pastCutoff(week, cutoff) ? `usage is at ${cutoffPercent(week.utilization)}%` : 'the weekly window reset');
      else if (week) {
        this.limit = { ...this.limit, utilization: week.utilization, resetsAt: week.resetsAt, cutoff };
        this.scheduleLimitLift();
      }
      return;
    }
    if (this.limit) return; // a plan limit is in force: nothing runs anyway
    if (week && pastCutoff(week, cutoff) && Date.parse(week.resetsAt) > this.now()) {
      this.enterLimit({ kind: 'weekly_cutoff', utilization: week.utilization, cutoff, resetsAt: week.resetsAt, since: this.iso() }, agentId);
    }
  }

  /** A turn ended with the plan's limit message: the agent is marked interrupted (its process is idle already) and the limit state is entered. */
  private enterPlanLimit(rt: Runtime, kind: 'five_hour' | 'weekly'): void {
    const window = kind === 'weekly' ? this.windows.sevenDay : this.windows.fiveHour;
    const now = this.now();
    const resetsAt = window && Date.parse(window.resetsAt) > now ? window.resetsAt : new Date(now + LIMIT_FALLBACK_MS).toISOString();
    this.markInterrupted(rt, 'limit', rt.proc?.doing() ?? 'thinking');
    if (isOutage(this.limit)) {
      // The request reached the API: the outage is over, and the plan limit replaces it.
      this.limit = null;
      this.cancel('limit');
    }
    if (this.limit) {
      // Another agent hit it too: the later reset time wins.
      if (this.limit.kind !== 'weekly_cutoff' && Date.parse(resetsAt) > Date.parse(this.limit.resetsAt)) {
        this.limit = { ...this.limit, kind, resetsAt };
        this.scheduleLimitLift();
        this.emitUsage();
      }
      return;
    }
    this.enterLimit({ kind, resetsAt, since: this.iso() }, rt.config.id);
  }

  /**
   * Enters the limit state: nothing starts from here on (canTake), every agent that is mid-turn is interrupted with cause `limit`
   * (continued when it lifts), and one note goes to the inbox. Messages and spawns meanwhile are stored and wait.
   */
  private enterLimit(limit: UsageLimit, agentId: string | null): void {
    this.limit = limit;
    this.scheduleLimitLift();
    const outage = isOutage(limit);
    const cause: InterruptCause = outage ? 'outage' : 'limit';
    const targets = [...this.runtimes.values()].filter((rt) => rt.interrupted === null && rt.finished === null && this.isMidTurn(rt));
    const marked = [...this.runtimes.values()].filter((rt) => waitsForLimit(rt.interrupted));
    const names = [...new Set([...marked, ...targets].map((rt) => rt.config.name))];
    const when = outage ? '' : this.limitWhen(limit);
    const who =
      names.length === 0
        ? 'No agent was running.'
        : `Interrupted ${names.length === 1 ? names[0] : `${names.length} agents (${names.join(', ')})`}: they continue ${outage ? 'when it is back' : 'then'}.`;
    this.log(outage ? `${limit.kind === 'signed_out' ? 'signed out' : 'offline'}: nothing starts until Claude can be reached (${limit.detail ?? ''})` : `usage limit (${limit.kind}): nothing starts until ${when}`);
    const noteAgent = agentId ?? targets[0]?.config.id ?? this.runtimes.keys().next().value ?? null;
    if (noteAgent !== null && this.runtimes.has(noteAgent)) {
      if (limit.kind === 'signed_out') {
        this.consoleHooks?.systemNote(
          noteAgent,
          'Claude is signed out: everything waits',
          `The Claude CLI on this machine is signed out (${limit.detail ?? ''}). In a terminal run: claude auth login. ${who} The console checks the sign-in by itself and continues; messages and spawns meanwhile are stored and delivered then.`,
        );
      } else if (limit.kind === 'offline') {
        this.consoleHooks?.systemNote(
          noteAgent,
          "Can't reach Claude: everything waits",
          `The API could not be reached (${limit.detail ?? ''}). ${who} The console checks the connection every 30 seconds and continues by itself; messages and spawns meanwhile are stored and delivered then.`,
        );
      } else if (limit.kind === 'weekly_cutoff') {
        const pct = cutoffPercent(limit.utilization ?? 0);
        this.consoleHooks?.systemNote(
          noteAgent,
          `Weekly cutoff: usage is at ${pct}%, everything waits`,
          `The weekly Max window reached ${pct}% (the cutoff is ${cutoffPercent(limit.cutoff ?? 0)}%). ${who} Nothing starts until it resets ${when}; messages and spawns meanwhile are stored and delivered then.`,
        );
      } else {
        this.consoleHooks?.systemNote(
          noteAgent,
          `Usage limit reached: everything waits until ${when}`,
          `The plan refused a request (${limit.kind === 'weekly' ? 'weekly limit' : 'session limit'}). ${who} The console tries again at ${when}; messages and spawns meanwhile are stored and delivered then.`,
        );
      }
    }
    this.emitUsage();
    for (const rt of targets) void this.interrupt(rt, cause).catch((err) => this.log(`[${rt.config.name}] stopping for the usage limit failed: ${errText(err)}`));
    this.emitAll();
  }

  /**
   * A turn (or a process) ended because the CLI is signed out or the API could not be reached: not the agent's failure. The agent is
   * marked interrupted (cause `outage`, no failure counted) and the hold is entered: nothing starts until the probe finds Claude
   * reachable again. A sign-out replaces a lost connection (it is the one that needs the user), never the reverse; a usage limit in
   * force stays (the agent waits with the others and continues when it lifts).
   */
  private enterOutage(rt: Runtime, kind: OutageKind, detail: string): void {
    this.markInterrupted(rt, 'outage', rt.proc?.doing() ?? 'thinking');
    // Its idle process goes too: a running CLI may keep the sign-in (or the connection) it started with, so the continued turn starts
    // a new process on the same session. The exit handler treats it as any interrupted agent.
    if (rt.proc?.alive) {
      rt.token++;
      void rt.proc.stop(this.opts.stopGraceMs).catch((err) => this.log(`[${rt.config.name}] stopping for the outage failed: ${errText(err)}`));
    }
    const current = this.limit;
    if (current !== null && !(current.kind === 'offline' && kind === 'signed_out')) {
      this.emitAll();
      return;
    }
    if (current !== null) {
      this.limit = null;
      this.cancel('limit');
    }
    const now = this.now();
    this.enterLimit({ kind, resetsAt: new Date(now + OUTAGE_CHECK_MS).toISOString(), since: new Date(now).toISOString(), detail: clip(detail, 200) }, rt.config.id);
  }

  /**
   * The user's "Try again": an outage in force lifts at once, without a probe, so the interrupted agents try for real (one that fails
   * the same way puts the hold back). Anything else is left as it is.
   */
  retryOutage(): UsageSummary {
    if (isOutage(this.limit)) this.liftLimit('the user asked to try again');
    return this.usage();
  }

  /**
   * Ends the limit: the agents it interrupted continue LIMIT_CONTINUE_GAP_MS apart (top-level agents first), then what waits is delivered.
   * Unless the weekly cutoff applies by then: it is entered instead and everything keeps waiting.
   */
  private liftLimit(reason: string): void {
    if (!this.limit) return;
    this.limit = null;
    this.cancel('limit');
    // The weekly window may have passed the cutoff while a plan limit was in force: then the cutoff starts now and nobody continues.
    this.evaluateCutoff(null);
    if (this.limit) {
      this.log(`usage limit lifted (${reason}), but the weekly cutoff applies now`);
      return;
    }
    const now = this.now();
    const interrupted = [...this.runtimes.values()].filter((rt) => waitsForLimit(rt.interrupted));
    const ordered = [...interrupted.filter((rt) => rt.config.spawnedBy == null), ...interrupted.filter((rt) => rt.config.spawnedBy != null)];
    ordered.forEach((rt, i) => {
      this.schedule(`continue|${rt.config.id}`, now + i * LIMIT_CONTINUE_GAP_MS, () => {
        if (this.runtimes.get(rt.config.id) === rt && waitsForLimit(rt.interrupted)) this.continueInterrupted(rt);
      });
    });
    this.log(`usage limit lifted: ${reason}; ${ordered.length} interrupted agent(s) continue`);
    this.runDue(now);
    this.pumpAll();
    this.emitUsage();
    this.emitAll();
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
    const role = req.role ?? 'worker';
    const defaults = ROLE_DEFAULTS[role];
    this.checkNameFree(req.name, null);
    if (req.customRole && role !== 'none') throw badRequest('customRole can only be set on agents with the role "none"');
    const config: AgentConfig = {
      id: crypto.randomUUID(),
      name: req.name.trim(),
      role,
      customRole: role === 'none' ? (req.customRole ?? null) : null,
      model: req.model ?? defaults.model,
      effort: req.effort ?? null, // null: medium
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
      spawned: false,
    };
    if (!this.opts.sprites.includes(config.sprite)) throw badRequest(`unknown sprite "${config.sprite}"`);
    this.checkReportsTo(config.id, config.reportsTo);
    config.spawnedBy = memberParent(config);
    return this.addAgent(config);
  }

  /**
   * Stores a validated config, creates its runtime and tells the UI. A spawned worker owes the result of the task that follows; a
   * member the user made owes nothing until its parent gives it work.
   */
  private addAgent(config: AgentConfig, owns: string[] | null = null): AgentSummary {
    this.store.insertAgent(config, this.iso());
    if (owns !== null) this.store.setOwns(config.id, owns);
    const spawned = config.spawned === true;
    if (config.spawnedBy != null && !spawned) this.store.setResultSent(config.id, true);
    const rt: Runtime = {
      ...this.blankRuntime(config),
      owns,
      awaitingResult: spawned,
      workStartedAt: spawned ? this.now() : null,
      parentName: config.spawnedBy != null ? (this.runtimes.get(config.spawnedBy)?.config.name ?? null) : null,
    };
    this.runtimes.set(config.id, rt);
    this.emitAgent(rt);
    return this.summary(rt);
  }

  // ---- workers: spawned agents that stay alive after each report ----

  /** True for a worker: an agent a parent spawned, or a member the user made under an orchestrator. */
  isWorker(id: string): boolean {
    return this.runtimes.get(id)?.config.spawnedBy != null;
  }

  /**
   * Names of the parent's workers that keep it from delivering: every unfinished member that owes it a result (a task or follow-up not
   * reported yet, or a question it asked; whatever its process is doing). A member that owes nothing never holds the delivery up.
   */
  unreportedWorkers(parentId: string): string[] {
    return [...this.runtimes.values()].filter((rt) => rt.config.spawnedBy === parentId && rt.finished === null && rt.awaitingResult).map((rt) => rt.config.name);
  }

  /** The `team` tool: one entry per worker the agent spawned (retired ones included), in the order they were made. */
  teamOf(parentId: string): TeamEntry[] {
    return [...this.runtimes.values()]
      .filter((rt) => rt.config.spawnedBy === parentId)
      .map((rt) => {
        const state = this.memberState(rt);
        const start = rt.workStartedAt;
        return {
          name: rt.config.name,
          state,
          reports: rt.reports,
          tokens: this.totalsOf(rt).tokensUsed,
          seconds: state === 'working' ? Math.max(0, Math.round((this.now() - (start ?? this.now())) / 1000)) : null,
          sinceReport: rt.lastReportAt === null ? null : Math.max(0, Math.round((this.now() - rt.lastReportAt) / 1000)),
        };
      });
  }

  private memberState(rt: Runtime): TeamEntry['state'] {
    const input = this.workInput(rt);
    return teamState(workState(input), input);
  }

  /**
   * The parent retires one of its workers (`team { retire }`, or `deliver`): the process is stopped and it goes to the Completed shelf.
   * Its outcome is its last report, `failed: <reason>` when it errored, or `no report` when it never reported (source 'agent', worked
   * with the parent). `reason` is the journal line, default "Retired by <parent>". Throws a short ApiError for a worker that is not the
   * parent's, still owes it a result, or is retired already. A worker that owes nothing is retired even mid-turn (answering the user):
   * its process is stopped first.
   */
  async retireWorker(parentId: string, childId: string, reason?: string): Promise<void> {
    const parent = this.mustGet(parentId);
    const rt = this.mustGet(childId);
    if (rt.config.spawnedBy !== parentId) throw badRequest(`${rt.config.name} is not your worker`);
    if (rt.finished !== null) throw new ApiError(409, 'finished', `${rt.config.name} already retired`);
    if (rt.awaitingResult) throw new ApiError(409, 'working', `${rt.config.name} is still working`);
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
   * The parent delivered: every worker it spawned that owes it nothing is retired (see retireWorker), errored, never-reported ones and
   * ones mid-turn with the user included. A worker that owes a result (the console refuses `deliver` then) is left alone. Resolves with
   * their names once they are on the shelf.
   */
  async retireWorkers(parentId: string): Promise<string[]> {
    const parent = this.runtimes.get(parentId);
    if (!parent) return [];
    const retired: string[] = [];
    const jobs: Promise<void>[] = [];
    for (const rt of [...this.runtimes.values()]) {
      if (rt.config.spawnedBy !== parentId || rt.finished !== null || rt.awaitingResult) continue;
      // A member the user made is the user's to finish: only the workers this parent spawned leave with it.
      if (rt.config.spawned !== true) continue;
      retired.push(rt.config.name);
      jobs.push(this.retireWorker(parentId, rt.config.id).catch((err) => this.log(`[${rt.config.name}] retire failed: ${errText(err)}`)));
    }
    await Promise.all(jobs);
    return retired;
  }

  /**
   * The `spawn` tool: creates a worker of `parentId` (role worker, reports to and spawned by the parent, on the model and effort of the
   * workerModel and workerEffort settings, lean mode, the parent's working folder, an automatic sprite) and stores `task` as its first
   * message. The task starts when the worker can take it (a worker slot, no limit, no pause): see spawnWait. `owns` is required (empty:
   * the worker writes no files) and may not overlap what a live sibling owns. Throws an ApiError with a short message when it cannot.
   */
  spawnWorker(parentId: string, input: { name: string; task: string; owns: string[] }): AgentSummary {
    const parent = this.mustGet(parentId);
    if (parent.config.spawnedBy != null) throw badRequest('workers cannot spawn');
    if (parent.config.role !== 'orchestrator') throw new ApiError(403, 'not_orchestrator', 'only an orchestrator can spawn workers');
    if (parent.finished) throw new ApiError(409, 'finished', `${parent.config.name} has finished`);
    // A spawn from a turn that was still running when the pause began (the turn is being stopped).
    if (this.teamPaused) throw new ApiError(409, 'team_paused', 'the user paused the team; end your turn');
    if (parent.paused) throw new ApiError(409, 'paused', 'the user paused you; end your turn');
    const task = input.task.trim();
    if (task === '') throw badRequest('task is required');
    const settings = this.getSettings();
    this.checkOwnsFree(parentId, null, input.owns);
    const name = uniqueWorkerName(input.name, (n) => !this.nameFree(n));
    const siblings = [...this.runtimes.values()].filter((rt) => rt.config.spawnedBy === parentId).map((rt) => rt.config.sprite);
    const config: AgentConfig = {
      id: crypto.randomUUID(),
      name,
      role: 'worker',
      customRole: null,
      model: settings.workerModel,
      effort: settings.workerEffort,
      fallbackModel: null,
      fastMode: false,
      mode: 'lean',
      handoffThreshold: DEFAULT_HANDOFF_THRESHOLD,
      sprite: pickWorkerSprite(this.opts.sprites, parent.config.sprite, siblings),
      systemPrompt: '',
      reportsTo: parentId,
      spawnedBy: parentId,
      spawned: true,
      // The parent's working folder: its own override, or null to follow the same global folder it does.
      cwd: parent.config.cwd,
      position: null,
    };
    this.addAgent(config, [...input.owns]);
    this.journal.event(parentId, 'spawned', `Spawned ${name}: ${taskHeadline(task)}`, config.id);
    try {
      this.sendMessage(config.id, neutralizeResultText(task), { origin: 'parent', fromId: parentId });
    } catch (err) {
      this.log(`[${name}] could not send the task: ${errText(err)}`);
    }
    return this.summary(this.mustGet(config.id));
  }

  /** Throws the `owned` ApiError when one of `owns` overlaps what a live worker of `parentId` (other than `exceptId`) owns. */
  private checkOwnsFree(parentId: string, exceptId: string | null, owns: readonly string[]): void {
    const owners = [...this.runtimes.values()]
      .filter((rt) => rt.config.spawnedBy === parentId && rt.config.id !== exceptId && rt.finished === null && rt.owns !== null)
      .map((rt) => ({ name: rt.config.name, owns: rt.owns! }));
    const conflict = ownsConflict(owns, owners);
    if (conflict) throw new ApiError(409, 'owned', `${conflict.path} is owned by ${conflict.owner}: message ${conflict.owner} instead`);
  }

  /**
   * Why `parentId` cannot give its worker `childId` the files `owns`, or null when it can: not its own worker, or a path a live sibling
   * owns (the `spawn` wording). Changes nothing.
   */
  ownsRefusal(parentId: string, childId: string, owns: readonly string[]): string | null {
    const child = this.mustGet(childId);
    if (child.config.spawnedBy !== parentId) return 'owns can only be given to your own worker';
    try {
      this.checkOwnsFree(parentId, childId, owns);
    } catch (err) {
      return errText(err);
    }
    return null;
  }

  /**
   * A parent gives its worker more files to write (`message` with `owns`): the paths it does not own yet (by the owns guard's
   * comparison, a file inside a folder it owns included) are added to its list, persisted and broadcast. Returns the paths that were new.
   * A member the user made has no list and may write any file already: nothing is added, so a grant never narrows what it may write. The
   * owns are part of the launch signature, so a running process is outdated and restarts before it takes the next message.
   * Throws an ApiError, changing nothing, when ownsRefusal names a reason or the user stopped the worker (sendMessage refuses its
   * parent's message then, and the grant goes with the message).
   */
  grantOwns(parentId: string, childId: string, owns: string[]): string[] {
    const refusal = this.ownsRefusal(parentId, childId, owns);
    if (refusal !== null) throw new ApiError(409, 'owns_refused', refusal);
    const rt = this.mustGet(childId);
    if (rt.finished) throw new ApiError(409, 'finished', `${rt.config.name} has finished`);
    if (rt.stoppedByUser) throw new ApiError(409, 'stopped_by_user', `${rt.config.name} was stopped by the user: it takes no work until the user writes to it`);
    if (rt.owns === null) return [];
    const current = rt.owns;
    const keys = current.map(ownsKey);
    const fresh: string[] = [];
    for (const p of owns) {
      const key = ownsKey(p);
      if (keys.some((k) => key === k || key.startsWith(`${k}/`))) continue;
      keys.push(key);
      fresh.push(p);
    }
    if (fresh.length === 0) return [];
    rt.owns = [...current, ...fresh];
    this.store.setOwns(childId, rt.owns);
    this.emitAgent(rt);
    return fresh;
  }

  /**
   * Why a just-spawned worker's task did not start at once, as the tail of "Queued <name>: ...", or null when it started:
   * "the usage limit was reached, it starts at 14:32" or "it starts when a worker slot is free (6 working, cap 6)".
   */
  spawnWait(id: string): string | null {
    const rt = this.mustGet(id);
    if (rt.inFlight.length > 0 || this.isActive(rt) || rt.queue.length === 0) return null;
    if (this.limit?.kind === 'signed_out') return 'Claude is signed out, it starts when the sign-in is back';
    if (this.limit?.kind === 'offline') return "Claude can't be reached, it starts when the connection is back";
    if (this.limit) return `the usage limit was reached, it starts at ${this.limitWhen(this.limit)}`;
    return `it starts when a worker slot is free (${this.activeWorkers()} working, cap ${this.getSettings().maxConcurrentAgents})`;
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
      next.spawnedBy = memberParent(next);
      const joined = next.spawnedBy !== (rt.config.spawnedBy ?? null);
      this.store.updateAgentConfig(next);
      rt.config = next;
      if (joined) this.changedParent(rt);
    }
    this.emitAgent(rt);
    return { agent: this.summary(rt), appliesOnNextMessage: this.isOutdated(rt) };
  }

  /**
   * A member the user made joined an orchestrator's team, moved to another, or left (its reportsTo was set, changed or cleared). It
   * owes nothing yet: its new parent gives it work by message. Its prompt, tools and permission mode change with it, so a running
   * process is outdated and the next message restarts it on the same session.
   */
  private changedParent(rt: Runtime): void {
    rt.parentName = null;
    rt.awaitingResult = false;
    rt.turnOwes = false;
    rt.workStartedAt = null;
    this.clearAsked(rt);
    this.store.setResultSent(rt.config.id, true);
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

  /** The agent's board (the `board` tool). Persisted and pushed to the UI. */
  setBoard(id: string, board: Board): void {
    const rt = this.mustGet(id);
    rt.board = board;
    this.store.setBoard(id, board);
    this.emitAgent(rt);
  }

  // ---- messages: one stored queue per agent ----

  /**
   * Stores a message for the agent (it survives a restart), then hands it to the process at once when the agent can take it
   * (`pump`). `origin` says who it is from: the user's own message to a finished agent revives it first; anyone else's is refused.
   * A parent's message to its worker is work the worker owes a result for. `queued` is true when the message did not go to the
   * process at once (a pause, a usage limit, no worker slot, a turn to end before a config restart, an interrupted turn).
   */
  sendMessage(id: string, text: string, options: SendOptions): { queued: boolean; agent: AgentSummary } {
    const rt = this.mustGet(id);
    if (rt.finished) {
      if (options.origin !== 'user') throw new ApiError(409, 'finished', `${rt.config.name} has finished`);
      this.revive(id);
    }
    // A worker the user stopped takes no work from its parent: stored, the task would sit behind the Stop while the parent waits
    // for a result that nothing produces. The parent hears it at once and can plan around it.
    if (options.origin === 'parent' && rt.stoppedByUser) {
      throw new ApiError(409, 'stopped_by_user', `${rt.config.name} was stopped by the user: it takes no work until the user writes to it`);
    }
    this.checkLimit(this.now());
    const images = options.images && options.images.length > 0 ? options.images : null;
    const fields: Omit<QueueRow, 'id'> = { agentId: id, at: this.iso(), origin: options.origin, fromId: options.fromId ?? null, text, images };
    const rowId = this.store.enqueue(fields);
    rt.queue.push({ id: rowId, ...fields });
    if (options.origin === 'user' && !options.aside) {
      const requests = addUserRequest(rt.userRequests, text);
      if (requests !== rt.userRequests) {
        rt.userRequests = requests;
        this.store.setUserRequests(id, requests);
      }
      // What the user says now is the direction: a "go on by yourself" line that still waits (a pause, a limit) is withdrawn.
      const stale = rt.queue.filter((r) => r.origin === 'console' && r.text.startsWith(CONTINUE_PREFIX) && !rt.inFlight.includes(r.id));
      if (stale.length > 0) {
        for (const r of stale) this.store.deleteQueued(r.id);
        rt.queue = rt.queue.filter((r) => !stale.includes(r));
      }
      // And the rounds an orchestrator goes on by itself count from 0 again.
      this.setSelfRounds(rt, 0);
    }
    if (options.origin === 'user') {
      // The user wrote to it: a Stop no longer holds, and a question it asked its parent counts as answered (by the user).
      this.clearStoppedByUser(rt);
      this.clearAsked(rt);
    }
    if (options.origin === 'parent' && rt.config.spawnedBy != null) {
      if (!rt.awaitingResult) {
        rt.awaitingResult = true;
        rt.workStartedAt = this.now();
        this.store.setResultSent(id, false);
      }
      this.clearAsked(rt);
    }
    const held = this.holdReason(rt);
    if (held) this.record(rt, [{ kind: 'status', ts: this.iso(), status: 'held', detail: held }]);
    this.pump(rt);
    this.emitAgent(rt);
    return { queued: !rt.inFlight.includes(rowId), agent: this.summary(rt) };
  }

  /** Why a stored message cannot be taken now because of a pause, a limit or the user's Stop (the transcript's `held` line), or null. */
  private holdReason(rt: Runtime): string | null {
    if (rt.paused) return 'paused';
    if (this.teamPaused) return 'team paused';
    if (this.limit?.kind === 'signed_out') return 'Claude is signed out';
    if (this.limit?.kind === 'offline') return "Claude can't be reached";
    if (this.limit) return 'usage limit';
    if (this.heldByStop(rt)) return 'you stopped this agent; write to it to continue';
    return null;
  }

  /** The user's Stop holds the agent: nothing from the user waits for it (a user message clears the flag; this covers a restart in between). */
  private heldByStop(rt: Runtime): boolean {
    return rt.stoppedByUser && !rt.queue.some((r) => r.origin === 'user');
  }

  private clearStoppedByUser(rt: Runtime): void {
    if (!rt.stoppedByUser) return;
    rt.stoppedByUser = false;
    this.store.setStoppedByUser(rt.config.id, false);
  }

  /** The worker's question is answered (or moot): its next turn end that owes the parent a result is a report again. */
  private clearAsked(rt: Runtime): void {
    if (rt.asked === null) return;
    rt.asked = null;
    this.store.setAskedParent(rt.config.id, null);
  }

  /**
   * True when the agent may be given its stored messages now: not finished, not paused (itself or the team), no usage limit, not held
   * by the user's Stop, no restart or handoff in flight, no interrupted turn waiting, and either its process is alive and accepting,
   * or it is top-level (they always run), or a worker slot is free.
   */
  private canTake(rt: Runtime): boolean {
    if (rt.finished || rt.paused || this.teamPaused || this.limit !== null || this.shuttingDown || this.heldByStop(rt)) return false;
    if (rt.restart !== null || rt.handoff !== null || rt.interrupted !== null) return false;
    if (rt.proc?.alive) return rt.proc.accepting;
    return rt.config.spawnedBy == null || this.activeWorkers() < this.getSettings().maxConcurrentAgents;
  }

  /** Rows stored and not written to the current process. */
  private waitingRows(rt: Runtime): QueueRow[] {
    return rt.inFlight.length === 0 ? rt.queue : rt.queue.filter((r) => !rt.inFlight.includes(r.id));
  }

  /**
   * Writes every waiting row to the agent's process, in order, when the agent can take them: starts or reuses the process, or for
   * an outdated one restarts it first (one that is mid-turn waits for the turn end). Returns how many rows were written.
   */
  private pump(rt: Runtime, quiet = false): number {
    if (!this.canTake(rt)) return 0;
    const rows = this.waitingRows(rt);
    if (rows.length === 0) return 0;
    if (this.isOutdated(rt)) {
      if (!this.isActive(rt)) this.restartThenPump(rt);
      return 0;
    }
    let proc: AgentProcess;
    try {
      proc = this.ensureProcess(rt, quiet);
    } catch (err) {
      this.setState(rt, 'error', errText(err));
      return 0;
    }
    for (const r of rows) {
      proc.send(r.text, r.images ?? undefined);
      rt.inFlight.push(r.id);
    }
    this.emitAgent(rt);
    return rows.length;
  }

  /** Pumps every agent that has waiting rows, the one whose oldest waiting row is oldest first (the worker slots go in arrival order). */
  private pumpAll(): number {
    if (this.shuttingDown) return 0;
    const order = [...this.runtimes.values()]
      .map((rt) => ({ rt, first: this.waitingRows(rt)[0]?.id }))
      .filter((x): x is { rt: Runtime; first: number } => x.first !== undefined)
      .sort((a, b) => a.first - b.first);
    let written = 0;
    for (const { rt } of order) written += this.pump(rt);
    return written;
  }

  /**
   * Says who each message the CLI just took up is from, before it is stored: the k-th echo of a chunk is the k-th row in flight (the
   * same pairing `onEcho` uses to take the row off the queue). An echo with no row is a line the console wrote straight to the
   * process (a continued turn, the handoff request) or the CLI's own note: the console's.
   */
  private stampSources(rt: Runtime, items: NewTranscriptItem[]): void {
    let k = 0;
    for (const item of items) {
      if (item.kind !== 'user_message' || item.parentToolUseId) continue;
      const rowId = rt.inFlight[k++];
      const row = typeof rowId === 'number' ? rt.queue.find((r) => r.id === rowId) : undefined;
      // A row that was written and then dropped (a Stop between the write and the echo): nobody knows any more who wrote it, so the
      // item says nothing and the reader falls back to the text.
      if (typeof rowId === 'number' && row === undefined) continue;
      item.from = messageSource(row, (id) => this.runtimes.get(id)?.config.name ?? this.store.getAgent(id)?.config.name ?? null);
    }
  }

  /** The CLI took up one message (its echo): the head of `inFlight`; a stored row leaves the queue. */
  private onEcho(rt: Runtime): void {
    const head = rt.inFlight.shift();
    if (typeof head !== 'number') return;
    // A top-level agent's round starts with the first stored message it takes up after its last report.
    if (rt.roundStartedAt === null && rt.config.spawnedBy == null) this.setRoundStart(rt, this.now());
    this.store.deleteQueued(head);
    const row = rt.queue.find((r) => r.id === head);
    if (row?.origin === 'parent' && rt.config.spawnedBy != null) rt.turnOwes = true;
    rt.queue = rt.queue.filter((r) => r.id !== head);
  }

  private setRoundStart(rt: Runtime, at: number | null): void {
    if (rt.roundStartedAt === at) return;
    rt.roundStartedAt = at;
    this.store.setRoundStartedAt(rt.config.id, at);
  }

  private setSelfRounds(rt: Runtime, rounds: number): void {
    if (rt.selfRounds === rounds) return;
    rt.selfRounds = rounds;
    this.store.setSelfRounds(rt.config.id, rounds);
  }

  private dropQueue(rt: Runtime): boolean {
    const had = rt.queue.length > 0;
    rt.queue = [];
    this.store.clearQueue(rt.config.id);
    return had;
  }

  // ---- stop, pause, interrupted turns ----

  /**
   * The user's own Stop: drops the agent's stored messages and any interrupted turn, and stops its process (graceful, then kill).
   * A worker that owes its parent a result: the parent is told it failed (stopped by the user). The Stop holds until the user writes
   * to it (or resumes, revives it, starts a fresh session): what the console and other agents send meanwhile is stored and waits.
   * Its own workers keep running; their reports wait in its queue.
   */
  async stop(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    rt.token++; // cancels a config-change restart that is still waiting for the old process to exit, and pending retries
    this.dropQueue(rt);
    this.clearInterrupted(rt);
    if (!rt.stoppedByUser) {
      rt.stoppedByUser = true;
      this.store.setStoppedByUser(id, true);
    }
    const owed = rt.awaitingResult;
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    else if (rt.state !== 'idle' && rt.state !== 'stopped' && rt.state !== 'error') this.setState(rt, 'stopped', null);
    else if (rt.state === 'idle' && owed) this.setState(rt, 'stopped', null);
    if (owed && rt.awaitingResult && !this.shuttingDown && this.runtimes.get(id) === rt && !rt.finished) this.workerGaveUp(rt, 'it was stopped by the user');
    this.emitAgent(rt);
    return this.summary(rt);
  }

  /** Stops the process without telling anyone (finishing, retiring): drops what was waiting for the agent and any interrupted turn. */
  private async halt(rt: Runtime): Promise<void> {
    rt.token++;
    this.dropQueue(rt);
    this.clearInterrupted(rt);
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    else if (rt.state !== 'idle' && rt.state !== 'stopped' && rt.state !== 'error') this.setState(rt, 'stopped', null);
  }

  /** A turn is running: the process is starting or working, or has messages it has not taken up yet. */
  private isMidTurn(rt: Runtime): boolean {
    return this.isActive(rt) || rt.inFlight.length > 0;
  }

  /**
   * Cuts a running turn short: records the cause and what it was doing (persisted), then stops the process. The exit handler
   * keeps the queue, does not tell the parent anything and leaves `awaitingResult` as it is. False when nothing was running.
   */
  private async interrupt(rt: Runtime, cause: InterruptCause): Promise<boolean> {
    if (!this.isMidTurn(rt) || rt.finished) return false;
    this.markInterrupted(rt, cause, rt.proc?.doing() ?? 'working');
    rt.token++; // a config restart or a pending retry of this turn is void now
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    return true;
  }

  private markInterrupted(rt: Runtime, cause: InterruptCause, doing: string, emit = true): void {
    rt.interrupted = cause;
    rt.interruptedDoing = doing;
    this.store.setInterrupted(rt.config.id, cause, doing);
    if (emit) this.emitAgent(rt);
  }

  private clearInterrupted(rt: Runtime): void {
    rt.continueOnExit = false;
    if (rt.interrupted === null) return;
    rt.interrupted = null;
    rt.interruptedDoing = null;
    this.store.setInterrupted(rt.config.id, null, null);
  }

  /**
   * Continues an interrupted turn on the same session: the process is started with --resume and told what happened (a session that
   * never started is started fresh and its first stored message is simply delivered), then the stored messages follow. When the agent
   * cannot run now the mark changes to what it waits for: `pause` (Resume, or Resume all) or `limit` (the limit lifting).
   */
  private continueInterrupted(rt: Runtime): void {
    const cause = rt.interrupted;
    if (cause === null || this.shuttingDown) return;
    if (rt.finished) {
      this.clearInterrupted(rt);
      return;
    }
    const doing = rt.interruptedDoing ?? 'working';
    if (rt.paused || this.teamPaused) {
      if (cause !== 'pause' && !(cause === 'restart' && this.teamPaused && !rt.paused)) this.markInterrupted(rt, 'pause', doing);
      return;
    }
    if (this.limit) {
      if (!waitsForLimit(cause)) this.markInterrupted(rt, isOutage(this.limit) ? 'outage' : 'limit', doing);
      return;
    }
    if (rt.proc?.alive && !rt.proc.accepting) {
      rt.continueOnExit = true; // still stopping: continued from the exit handler
      return;
    }
    this.clearInterrupted(rt);
    const resume = rt.proc?.alive === true || rt.session?.confirmed === true;
    if (resume) {
      try {
        const proc = this.ensureProcess(rt, true);
        proc.send(interruptedLine(cause, doing));
        rt.inFlight.push(null);
      } catch (err) {
        this.setState(rt, 'error', errText(err));
        return;
      }
    }
    this.journal.event(rt.config.id, 'started', cause === 'stall' ? 'Restarted by the console: no output for 10 minutes' : `Continued after an interruption (${INTERRUPT_NOTE[cause]})`);
    this.pump(rt);
    this.emitAgent(rt);
  }

  /** The restart grace is over: the agents that were mid-turn when the server stopped continue (unless the team is paused). */
  private continueAfterRestart(): void {
    const pending = this.restartResume;
    this.restartResume = null;
    if (!pending || this.teamPaused) return;
    for (const id of pending.agents) {
      const rt = this.runtimes.get(id);
      if (rt?.interrupted === 'restart') this.continueInterrupted(rt);
    }
    this.pumpAll();
    this.emitUsage();
  }

  /**
   * Pause has one meaning: stop now, keep everything, continue on resume. The agent's flag is set (persisted); a running turn is
   * stopped and marked interrupted (cause `pause`). Messages for it are stored and wait. Idempotent.
   */
  async pause(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    if (!rt.paused) {
      rt.paused = true;
      this.store.setPaused(id, true);
      this.emitAgent(rt);
    }
    if (rt.interrupted === null) await this.interrupt(rt, 'pause');
    return this.summary(rt);
  }

  /**
   * Ends the agent's own pause (and a Stop that holds it): its interrupted turn continues (cut by a pause, or by a restart whose grace a
   * team pause cancelled) and its stored messages are delivered. 409 while the whole team is paused.
   */
  resume(id: string): AgentSummary {
    const rt = this.mustGet(id);
    if (this.teamPaused) throw new ApiError(409, 'team_paused', 'the team is paused: use Resume all');
    if (rt.paused) {
      rt.paused = false;
      this.store.setPaused(id, false);
    }
    this.clearStoppedByUser(rt);
    if (rt.interrupted === 'pause' || rt.interrupted === 'restart') this.continueInterrupted(rt);
    this.pump(rt);
    this.emitAgent(rt);
    return this.summary(rt);
  }

  /**
   * Pause all: the team flag is set (persisted) and every agent that is mid-turn is stopped and marked interrupted (cause `pause`).
   * Per-agent flags are left alone. A restart's grace period is cancelled (those agents wait for Resume all). Returns who was stopped.
   */
  async pauseAll(): Promise<PauseAllResponse> {
    this.teamPaused = true;
    this.store.setSetting('teamPaused', 'true');
    if (this.restartResume) {
      this.restartResume = null;
      this.cancel('restart');
    }
    const targets = [...this.runtimes.values()].filter((rt) => rt.finished === null && rt.interrupted === null && this.isMidTurn(rt));
    this.emitUsage();
    this.emitAll();
    await Promise.all(targets.map((rt) => this.interrupt(rt, 'pause').catch((err) => this.log(`[${rt.config.name}] pause failed: ${errText(err)}`))));
    return { stopped: targets.length, names: targets.map((rt) => rt.config.name) };
  }

  /**
   * Resume all: clears the team flag; every agent that is not paused on its own continues its interrupted turn (causes `pause` and
   * `restart`) and gets its stored messages. Returns how many stored messages were delivered.
   */
  resumeAll(): number {
    this.teamPaused = false;
    this.store.deleteSetting('teamPaused');
    const before = this.waitingTotal();
    for (const rt of this.runtimes.values()) {
      if (rt.paused || rt.finished) continue;
      if (rt.interrupted === 'pause' || rt.interrupted === 'restart') this.continueInterrupted(rt);
    }
    this.pumpAll();
    this.emitUsage();
    this.emitAll();
    return Math.max(0, before - this.waitingTotal());
  }

  /** True while the whole team is paused. */
  get isTeamPaused(): boolean {
    return this.teamPaused;
  }

  private waitingTotal(): number {
    let n = 0;
    for (const rt of this.runtimes.values()) n += this.waitingRows(rt).length;
    return n;
  }

  // ---- menu actions: fresh session, working folder, duplicate, delete ----

  /**
   * Clears the agent's memory: stops the process and starts a new session (next generation) with no note.
   * Settings stay. The old session's transcript stays readable. Stored messages are kept.
   */
  async freshSession(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    rt.token++;
    this.clearInterrupted(rt);
    this.clearStoppedByUser(rt);
    this.setSelfRounds(rt, 0);
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    if (rt.awaitingResult && rt.queue.length === 0 && !this.shuttingDown) this.workerGaveUp(rt, 'its memory was cleared by the user');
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
    this.pump(rt);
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
      // A copy of a spawned worker is a normal agent with nobody above it; a copy of a member joins the same orchestrator.
      reportsTo: c.spawned ? null : c.reportsTo,
    });
    return c.cwd ? this.setCwd(copy.config.id, c.cwd).agent : copy;
  }

  /**
   * Delete = archive: stops the process (a worker that owed a result: its parent is told), hides the agent (rows stay, `archived_at`
   * is set, its stored messages are deleted), expires its open requests, and points the agents that reported to it at nobody.
   */
  async archiveAgent(id: string): Promise<void> {
    const rt = this.mustGet(id);
    await this.stop(id);
    rt.token++;
    rt.paused = false;
    const nowIso = this.iso();
    const open = this.store.listInboxItems({ status: 'pending', agentId: id });
    this.store.archiveAgent(id, nowIso);
    this.store.expirePendingForAgent(id, nowIso);
    this.runtimes.delete(id);
    this.flushReports(id); // reports held for it: dropped, since it is gone
    this.deltas.discard(id);
    this.hourCache.delete(id);
    for (const item of open) {
      const after = this.store.getInboxItem(item.id);
      if (after) this.opts.broadcast({ type: 'inbox.updated', item: after });
    }
    for (const other of this.runtimes.values()) {
      if (other.config.reportsTo !== id) continue;
      const next: AgentConfig = { ...other.config, reportsTo: null };
      next.spawnedBy = memberParent(next); // a member the user made leaves the team; a spawned worker keeps its parent id
      const left = next.spawnedBy !== (other.config.spawnedBy ?? null);
      other.config = next;
      this.store.updateAgentConfig(next);
      if (left) this.changedParent(other);
      this.emitAgent(other);
    }
    this.opts.broadcast({ type: 'agent.removed', agentId: id });
    this.pumpAll();
  }

  // ---- delivering and finishing ----

  isFinished(id: string): boolean {
    return this.runtimes.get(id)?.finished != null;
  }

  /**
   * The agent called `deliver`. Its current turn ends normally (the tool reply, or the deliver-stop hook), then the delivery completes
   * (completeDelivery): the report is stored and the agent stays on. An agent with no turn running delivers at once.
   * Throws 409 when it is finished.
   */
  requestDelivery(id: string, input: DeliveryInput): void {
    const rt = this.mustGet(id);
    if (rt.finished) throw new ApiError(409, 'finished', `${rt.config.name} has already finished`);
    if (rt.pendingDelivery) return;
    if (rt.proc?.alive && this.isActive(rt)) {
      rt.pendingDelivery = input;
      return;
    }
    this.deliverNow(rt, input);
  }

  private deliverNow(rt: Runtime, input: DeliveryInput): void {
    try {
      this.completeDelivery(rt, input);
    } catch (err) {
      this.log(`[${rt.config.name}] delivery failed: ${errText(err)}`);
    }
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
    await this.stop(id); // also drops stored messages and an interrupted turn
    if (rt.finished) return this.summary(rt); // finished meanwhile (shelved while we stopped it)
    rt.pendingDelivery = null;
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
    this.clearStoppedByUser(rt);
    this.setSelfRounds(rt, 0);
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
    report: Pick<CompletionReport, 'outcome' | 'decisions' | 'source' | 'checks' | 'pagesNotChecked'> & { workedWith?: CompletionReport['workedWith']; eventText?: string },
  ): Promise<void> {
    const id = rt.config.id;
    rt.pendingDelivery = null;
    const hadQueue = rt.queue.length > 0;
    await this.halt(rt);
    if (rt.finished || !this.runtimes.has(id)) return;
    if (rt.paused) {
      rt.paused = false;
      this.store.setPaused(id, false);
    }
    if (rt.userRequests.length > 0) {
      rt.userRequests = []; // the requests it finished; a revived agent collects the next ones
      this.store.setUserRequests(id, []);
    }
    this.setRoundStart(rt, null);

    const nowIso = this.iso();
    const open = this.store.listInboxItems({ status: 'pending', agentId: id });
    this.store.expirePendingForAgent(id, nowIso);
    for (const item of open) {
      const after = this.store.getInboxItem(item.id);
      if (after) this.opts.broadcast({ type: 'inbox.updated', item: after });
    }

    const start = this.store.firstStartedAt(id);
    // What the agent and its team changed since its last report (the finish card's file list).
    const changed = reportFiles(changedFiles(this.rawEdits(id, this.lastReportAt(id)), this.getSettings().workspaceDir));
    const info: FinishedInfo = {
      at: nowIso,
      durationMs: Math.max(0, this.now() - (start ? Date.parse(start) : this.now())),
      tokens: this.totalsOf(rt).tokensUsed,
      report: {
        outcome: report.outcome,
        workedWith: report.workedWith ?? this.workedWithOf(id),
        decisions: report.decisions,
        source: report.source,
        ...(changed.filesTotal > 0 ? { files: changed.files, filesTotal: changed.filesTotal } : {}),
        ...(report.checks && report.checks.length > 0 ? { checks: report.checks } : {}),
        ...(report.pagesNotChecked && report.pagesNotChecked > 0 ? { pagesNotChecked: report.pagesNotChecked } : {}),
      },
    };
    rt.finished = info;
    this.store.setFinished(id, info);
    this.record(rt, [{ kind: 'status', ts: nowIso, status: 'finished', ...(hadQueue ? { detail: 'messages waiting for it were dropped' } : {}) }]);
    this.journal.event(id, 'finished', report.eventText ?? 'Marked as finished');
    this.emitAgent(rt);
    this.flushReports(id); // reports held for it: an inbox note each, as for a result that arrives after the finish
    this.pumpAll();
  }

  /** When the agent last handed in a report: the later of its last `finished` and `delivered` timeline events, or null. */
  private lastReportAt(id: string): string | null {
    return this.store.lastTimelineAt(id, ['finished', 'delivered']);
  }

  /**
   * An accepted `deliver` once its turn is over: the report of the round is stored and shown, and the agent stays on: its process keeps
   * running, what is queued for it stays, nothing is expired. An orchestrator with a next step goes on with it by itself (a stored
   * console message) while Settings.autoRounds allows; otherwise it rests in the work state `delivered` until someone writes to it.
   */
  private completeDelivery(rt: Runtime, input: DeliveryInput, cutShort = false): void {
    const id = rt.config.id;
    rt.pendingDelivery = null;
    if (rt.finished || this.runtimes.get(id) !== rt) return;
    const now = this.now();
    const nowIso = this.iso();
    const lastReport = this.lastReportAt(id);
    const worked = this.roundDidWork(id); // before this delivery is on the timeline
    const changed = reportFiles(changedFiles(this.rawEdits(id, lastReport), this.getSettings().workspaceDir));
    const next = input.next;
    const report: CompletionReport = {
      outcome: input.outcome,
      workedWith: this.workedWithOf(id),
      decisions: input.decisions,
      source: 'agent',
      ...(changed.filesTotal > 0 ? { files: changed.files, filesTotal: changed.filesTotal } : {}),
      ...(input.checks && input.checks.length > 0 ? { checks: input.checks } : {}),
      ...(input.pagesNotChecked && input.pagesNotChecked > 0 ? { pagesNotChecked: input.pagesNotChecked } : {}),
      ...(next.length > 0 ? { next } : {}),
    };
    // The round: from the first message it took up after its last report. Unknown: its tokens count from that report (or ever).
    const start = rt.roundStartedAt;
    const tokensFrom = start ?? (lastReport === null ? null : Date.parse(lastReport));
    const info: FinishedInfo = {
      at: nowIso,
      durationMs: start === null ? 0 : Math.max(0, now - start),
      tokens: this.store.tokensOfSince([id, ...this.store.listTeamIds(id)], tokensFrom),
      report,
    };
    this.setRoundStart(rt, null);
    if (rt.userRequests.length > 0) {
      rt.userRequests = []; // the requests it delivered; the next round collects the next ones
      this.store.setUserRequests(id, []);
    }
    // It goes on by itself only from a round that did work (a delivery after a mere answer starts nothing) or inside a chain it is
    // already on; never when the user has written in the meantime (their message is next, and it is their direction), and never
    // from a delivery whose turn was cut short (a Stop, a pause, a crash): then it rests.
    const limit = this.getSettings().autoRounds;
    const continues =
      !cutShort &&
      rt.config.role === 'orchestrator' &&
      rt.config.spawnedBy == null &&
      next.length > 0 &&
      rt.selfRounds < limit &&
      (worked || rt.selfRounds > 0) &&
      !rt.queue.some((r) => r.origin === 'user');
    if (continues) {
      this.setSelfRounds(rt, rt.selfRounds + 1);
      info.continued = true;
    }
    this.record(rt, [{ kind: 'delivery', ts: nowIso, info, ...(continues ? { continues: { round: rt.selfRounds, of: limit, step: next[0]! } } : {}) }]);
    rt.delivered = info;
    this.store.setDelivered(id, info);
    this.journal.event(id, 'delivered', `Delivered: ${firstLine(input.outcome)}`);
    // Through the stored queue: a pause, a usage limit or a restart only delays it.
    if (continues) this.sendMessage(id, continueText(rt.selfRounds, limit, next[0]!), { origin: 'console' });
    this.emitAgent(rt);
    if (!cutShort) this.pumpAll(); // cut short: the process is exiting, and its exit handler pumps when it is done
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

  /** The files the agent and its workers changed (contract: shared/src/changes.ts), newest change first. Throws 404 for an unknown agent. */
  changes(id: string): AgentChangesResponse {
    this.mustGet(id);
    return { files: changedFiles(this.rawEdits(id, null), this.getSettings().workspaceDir) };
  }

  /** Every change the agent and its workers made to one file, oldest first. Throws 404 for an unknown agent. */
  fileDiff(id: string, filePath: string): FileDiffResponse {
    this.mustGet(id);
    return diffOf(this.rawEdits(id, null), filePath, this.getSettings().workspaceDir);
  }

  /**
   * ConsoleAgents: the changed pages the console opens at `deliver` (the agent's and its team's since its last report), newest first,
   * at most MAX_PAGE_CHECKS, only the ones still on disk; `notChecked` counts the pages beyond the cap.
   */
  pagesForDelivery(id: string): { pages: Array<{ path: string; label: string }>; notChecked: number } {
    this.mustGet(id);
    const files = changedFiles(this.rawEdits(id, this.lastReportAt(id)), this.getSettings().workspaceDir);
    const { pages, notChecked } = pagesToCheck(files.filter((f) => fs.existsSync(f.path)));
    return { pages: pages.map((p) => ({ path: p.path, label: p.label })), notChecked };
  }

  /**
   * ConsoleAgents: a delivery is owed: since the agent's last report (or ever), it or a worker it spawned changed a file with the file
   * tools, or it spawned or messaged a worker. Read from the store, so it holds across a restart.
   */
  deliveryOwed(id: string): boolean {
    const rt = this.mustGet(id);
    // A round the console sent it on is owed a delivery whatever it did: otherwise it could end without a word to the user.
    return (rt.selfRounds > 0 && rt.roundStartedAt !== null) || this.roundDidWork(id);
  }

  /** Since the agent's last report (or ever) it or a worker it spawned changed a file with the file tools, or it spawned or messaged someone. */
  private roundDidWork(id: string): boolean {
    const since = this.lastReportAt(id);
    return this.store.countTimelineSince(id, ['spawned', 'message_sent'], since) > 0 || this.rawEdits(id, since).length > 0;
  }

  /**
   * The successful file edits of the agent and every agent it spawned (archived ones too), those after `since` when given.
   * Scratch files in the system temp folder are left out: they are not changes to the project.
   */
  private rawEdits(id: string, since: string | null): RawEdit[] {
    const workspace = this.getSettings().workspaceDir;
    const tmpDir = os.tmpdir();
    const out: RawEdit[] = [];
    for (const agentId of [id, ...this.store.listTeamIds(id)]) {
      const live = this.runtimes.get(agentId)?.config;
      const config = live ?? this.store.getAgent(agentId)?.config;
      if (!config) continue;
      const cwd = config.cwd ?? workspace;
      const edits = editsOf(this.store.listEditItems(agentId), { id: agentId, name: config.name, cwd });
      for (const e of edits) if ((since === null || e.at > since) && !isScratch(e.path, cwd, tmpDir)) out.push(e);
    }
    return out;
  }

  /** The whole team's timeline (every agent), newest first. */
  teamTimeline(limit: number) {
    return this.store.listTeamTimeline(limit);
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

  /**
   * Graceful shutdown: agents that are mid-turn are marked interrupted (cause `restart`) before their processes are stopped, so the
   * next start continues them. Stored messages and held reports stay in the database.
   */
  async shutdown(): Promise<void> {
    this.deltas.flush();
    for (const rt of this.runtimes.values()) {
      if (rt.finished === null && rt.interrupted === null && this.isMidTurn(rt)) this.markInterrupted(rt, 'restart', rt.proc?.doing() ?? 'working', false);
    }
    this.shuttingDown = true; // processes stopped now are not failures: workers must not report to parents that are going down too
    if (this.jobTimer) clearTimeout(this.jobTimer);
    this.jobTimer = null;
    this.jobs.clear();
    for (const timer of this.heldReports.timers.values()) clearTimeout(timer);
    this.heldReports.timers.clear();
    for (const rt of this.runtimes.values()) rt.token++;
    await Promise.all([...this.runtimes.values()].map((rt) => (rt.proc?.alive ? rt.proc.stop(this.opts.stopGraceMs) : undefined)));
  }

  transcript(id: string, after: number, limit: number, before: number | null = null): { items: TranscriptItem[]; lastSeq: number } {
    this.mustGet(id);
    const items = before === null ? this.store.listTranscript(id, after, limit) : this.store.listTranscriptBefore(id, before, limit);
    return { items, lastSeq: this.store.lastSeq(id) };
  }

  /** For tests: how the current process was launched. */
  inspect(id: string): AgentInspection {
    const rt = this.mustGet(id);
    return { pid: rt.proc?.pid, launch: rt.lastLaunch, cumulativeIncludesPrior: rt.lastIncludesPrior };
  }

  // ---- usage ----

  usage(): UsageSummary {
    this.checkLimit(this.now());
    return {
      pastHourTokens: this.pastHour('*'),
      windows: this.windows,
      limit: this.limit,
      teamPaused: this.teamPaused,
      resumeAfterRestart: this.restartResume ? { at: new Date(this.restartResume.at).toISOString(), agents: [...this.restartResume.agents] } : null,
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

  // ---- timed work: one entry point (the console service's tick) plus one timer ----

  /**
   * The manager's timed work, called from the console service's tick (every 30 s) and by tests with a fake clock: the usage limit
   * check, due jobs (error retries, limit continuations, the restart grace), due report batches, the stall watchdog, and the quiet
   * stop of idle workers.
   */
  tick(now: number = this.now()): void {
    this.checkLimit(now);
    this.runDue(now);
    this.flushDueReports(now);
    this.checkStalls(now);
    this.stopIdleWorkers(now);
  }

  private schedule(key: string, at: number, run: () => void): void {
    if (this.shuttingDown) return;
    this.jobs.set(key, { at, run });
    this.armJobs();
  }

  private cancel(key: string): void {
    if (this.jobs.delete(key)) this.armJobs();
  }

  private armJobs(): void {
    if (this.jobTimer) clearTimeout(this.jobTimer);
    this.jobTimer = null;
    if (this.shuttingDown || this.jobs.size === 0) return;
    let next = Infinity;
    for (const j of this.jobs.values()) next = Math.min(next, j.at);
    // A timer cannot wait longer than about 24 days: it looks again then.
    const delay = Math.min(Math.max(10, next - this.now()), 2_000_000_000);
    const timer = setTimeout(() => {
      this.jobTimer = null;
      this.runDue(this.now());
      this.armJobs();
    }, delay);
    timer.unref();
    this.jobTimer = timer;
  }

  /** Runs every job due at `now`, earliest first (jobs a job schedules for now run too). */
  private runDue(now: number): void {
    if (this.runningJobs) return;
    this.runningJobs = true;
    try {
      for (;;) {
        const due = [...this.jobs.entries()].filter(([, j]) => j.at <= now).sort((a, b) => a[1].at - b[1].at);
        if (due.length === 0) break;
        for (const [key, job] of due) {
          if (this.jobs.get(key) !== job) continue;
          this.jobs.delete(key);
          try {
            job.run();
          } catch (err) {
            this.log(`job ${key} failed: ${errText(err)}`);
          }
        }
      }
    } finally {
      this.runningJobs = false;
    }
    this.armJobs();
  }

  /**
   * The stall watchdog: a working process that printed nothing for STALL_MS, with no tool call inside its own time and no permission
   * prompt waiting for the user, is stalled. The first stall of a task is restarted by the console (interrupted, then continued at
   * once); a second one before a successful turn end is a failure (the parent hears `failed: stalled twice`).
   */
  checkStalls(now: number): void {
    for (const rt of [...this.runtimes.values()]) {
      const proc = rt.proc;
      if (!proc?.alive || !proc.accepting || rt.state !== 'working' || rt.interrupted !== null || rt.finished) continue;
      if (proc.idleFor(now) < STALL_MS || proc.hasOpenTool(now)) continue;
      if (this.store.listInboxItems({ status: 'pending', agentId: rt.config.id }).some((i) => i.blocking)) continue;
      rt.stalls++;
      this.log(`[${rt.config.name}] stalled: no output for ${Math.round(proc.idleFor(now) / 60_000)} min`);
      if (rt.stalls === 1) {
        void this.interrupt(rt, 'stall')
          .then(() => {
            if (this.runtimes.get(rt.config.id) === rt && rt.interrupted === 'stall') this.continueInterrupted(rt);
          })
          .catch((err) => this.log(`[${rt.config.name}] stall restart failed: ${errText(err)}`));
      } else {
        this.fail(rt, 'stalled twice', true);
      }
    }
  }

  /** Workers whose process has been idle between turns for IDLE_WORKER_STOP_MS are stopped quietly (the next message resumes the session). */
  private stopIdleWorkers(now: number): void {
    for (const rt of this.runtimes.values()) {
      const proc = rt.proc;
      if (rt.config.spawnedBy == null || !proc?.alive || !proc.accepting || rt.state !== 'waiting' || rt.idleSince === null) continue;
      if (now - rt.idleSince < IDLE_WORKER_STOP_MS || rt.queue.length > 0 || rt.inFlight.length > 0) continue;
      if (rt.interrupted !== null || rt.handoff !== null || rt.restart !== null || rt.pendingDelivery !== null) continue;
      rt.quietStop = true;
      rt.token++;
      void proc.stop(this.opts.stopGraceMs).catch((err) => this.log(`[${rt.config.name}] idle stop failed: ${errText(err)}`));
    }
  }

  /**
   * A turn failed (an API error, or a process that crashed mid-turn). The first time in a task it is marked interrupted (cause
   * `error`) and continued after ERROR_RETRY_MS; the second time before a successful turn end it is a real failure.
   */
  private turnFailed(rt: Runtime, reason: string, rows: readonly number[] = []): void {
    rt.failures++;
    if (rt.failures > 1) {
      // The messages the failed turn never took up are dropped with it: sent again they would only fail again.
      if (rows.length > 0) {
        for (const id of rows) this.store.deleteQueued(id);
        rt.queue = rt.queue.filter((r) => !rows.includes(r.id));
      }
      this.fail(rt, reason, false);
      return;
    }
    this.markInterrupted(rt, 'error', rt.proc?.doing() ?? 'working');
    this.journal.event(rt.config.id, 'error', `Error, trying again in ${ERROR_RETRY_MS / 60_000} min: ${reason}`);
    const token = rt.token;
    this.schedule(`retry|${rt.config.id}`, this.now() + ERROR_RETRY_MS, () => {
      if (this.runtimes.get(rt.config.id) === rt && rt.token === token && rt.interrupted === 'error') this.continueInterrupted(rt);
    });
  }

  /**
   * The failure path: a worker that owes a result tells its parent `failed: <reason>`; the agent ends in the error state (its process
   * stopped). `note`: a top-level agent also gets an inbox note.
   */
  private fail(rt: Runtime, reason: string, note: boolean): void {
    const id = rt.config.id;
    rt.failures = 0;
    rt.stalls = 0;
    this.clearInterrupted(rt);
    // What the failed process was given and never took up goes with it: sent again it would only start the same failure.
    const untaken = rt.inFlight.filter((r): r is number => r !== null);
    if (untaken.length > 0) {
      for (const row of untaken) this.store.deleteQueued(row);
      rt.queue = rt.queue.filter((r) => !untaken.includes(r.id));
    }
    this.journal.event(id, 'error', `Failed: ${reason}`);
    if (rt.config.spawnedBy != null) {
      if (rt.awaitingResult) this.workerGaveUp(rt, reason);
    } else if (note) {
      this.consoleHooks?.systemNote(id, `${rt.config.name} failed: ${reason}`, `${rt.config.name} ${reason === 'stalled twice' ? 'stalled twice in the same task (no output for 10 minutes, twice)' : `failed: ${reason}`}. It is stopped; send it a message to continue.`);
    }
    const done = () => {
      // A message stored meanwhile may have started a new process already: that one is not in error.
      if (this.runtimes.get(id) === rt && !rt.finished && !rt.proc?.alive) this.setState(rt, 'error', reason);
    };
    if (rt.proc?.alive) {
      rt.token++;
      void rt.proc
        .stop(this.opts.stopGraceMs)
        .then(done)
        .catch((err) => this.log(`[${rt.config.name}] stop after a failure: ${errText(err)}`));
    } else done();
  }

  // ---- internals: scheduling ----

  private isActive(rt: Runtime): boolean {
    return rt.state === 'starting' || rt.state === 'working';
  }

  /** Workers (agents with a parent) that are starting or working: what maxConcurrentAgents caps. */
  private activeWorkers(): number {
    let n = 0;
    for (const rt of this.runtimes.values()) if (rt.config.spawnedBy != null && this.isActive(rt)) n++;
    return n;
  }

  /** True when a live process was launched with a config that differs from the agent's current one. */
  private isOutdated(rt: Runtime): boolean {
    return rt.proc !== null && rt.proc.alive && rt.launched !== null && rt.launched !== this.signature(rt);
  }

  private signature(rt: Runtime): string {
    return launchSignature(rt.config, this.getSettings().permissionMode, this.fullPrompt(rt), this.leversOf(rt));
  }

  /** What kind of agent this is for the launch: a worker (and, when spawned, the files it owns), or a top-level orchestrator. */
  private leversOf(rt: Runtime): LaunchLevers {
    const worker = rt.config.spawnedBy != null;
    return {
      worker,
      orchestrator: !worker && rt.config.role === 'orchestrator',
      ...(worker && rt.owns !== null ? { owns: rt.owns } : {}),
    };
  }

  /** The page check helper the prompts name. */
  private checkHelper(): string {
    return this.opts.checkHelper ?? path.join(path.dirname(this.opts.readGuardHook), 'console-check.mjs');
  }

  /** Role prompt plus the console protocol note (only when the agent gets console tools). */
  private fullPrompt(rt: Runtime): string {
    if (rt.config.spawnedBy != null) {
      // A worker gets the short Claude-style note, never the protocol note: its console tools are `request` and `board`. A spawned
      // worker's own prompt is one the user typed for it (normally empty); a member the user made keeps its role prompt first.
      rt.parentName ??= this.runtimes.get(rt.config.spawnedBy)?.config.name ?? this.store.getAgent(rt.config.spawnedBy)?.config.name ?? null;
      const own = rt.config.spawned ? rt.config.systemPrompt : effectiveRolePrompt(rt.config, this.checkHelper());
      return workerPrompt(own, rt.parentName, this.checkHelper());
    }
    const role = effectiveRolePrompt(rt.config, this.checkHelper());
    if (!this.opts.mcpServer) return role;
    const boss = rt.config.reportsTo ? this.runtimes.get(rt.config.reportsTo) : undefined;
    return composePrompt(role, boss?.config.name ?? null);
  }

  /**
   * Writes the agent's --mcp-config file (the console server with this agent's id and secret).
   * The file holds the agent's console token, so it lives at <dataDir>/agents/<id>/mcp.json: under data/, never in the
   * workspace directory that agents work in and share. It is owner-only where the OS supports modes.
   */
  private writeMcpConfig(rt: Runtime, agentDir: string, withApprove: boolean): string | null {
    const spec = this.opts.mcpServer;
    if (!spec || !this.consoleHooks) return null;
    const worker = rt.config.spawnedBy != null;
    // A worker's server (CONSOLE_SUBAGENT=1) lists only `request`, routed to its parent, and `board`; a top-level orchestrator's
    // (CONSOLE_ROLE=orchestrator) adds `spawn` and `team` to the tools every top-level agent gets. Plus `approve` when a person
    // answers prompts. --strict-mcp-config stays, so nothing else is picked up.
    const orchestrator = !worker && rt.config.role === 'orchestrator';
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
            ...(worker ? { CONSOLE_SUBAGENT: '1' } : {}),
            ...(orchestrator ? { CONSOLE_ROLE: 'orchestrator' } : {}),
          },
        },
      },
    };
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
    return file;
  }

  /** Graceful stop, then a new process on the same session (`--resume`) with the current flags, and the stored messages. */
  private restartThenPump(rt: Runtime): void {
    const old = rt.proc;
    if (!old) return;
    const token = rt.token;
    rt.restart = { token };
    this.log(`[${rt.config.name}] config changed: restarting on the same session`);
    void (async () => {
      try {
        await old.stop(this.opts.stopGraceMs);
      } catch (err) {
        this.log(`[${rt.config.name}] stopping for a restart failed: ${errText(err)}`);
      }
      if (rt.restart?.token === token) rt.restart = null;
      if (rt.token !== token) return; // stopped, interrupted or shut down meanwhile
      this.pump(rt, true);
    })();
  }

  // ---- internals: process lifecycle ----

  /** The live process, or a new one (resuming the session when it can). `quiet`: no "Started" timeline line (a restart, a handoff, a continuation). */
  private ensureProcess(rt: Runtime, quiet = false): AgentProcess {
    if (rt.proc?.alive) return rt.proc;

    const settings = this.getSettings();
    if (rt.config.cwd) fs.mkdirSync(rt.config.cwd, { recursive: true });
    else ensureWorkspaceDir(settings.workspaceDir, repoRoot);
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
      // Only agents that have the console's deliver tool (no workers).
      deliverStopHook: rt.config.spawnedBy != null ? null : this.opts.deliverStopHook,
      ownsGuardHook: this.leversOf(rt).owns !== undefined ? path.join(path.dirname(this.opts.readGuardHook), 'owns-guard-hook.mjs') : null,
      // Command files go next to mcp.json, under data/agents/<id>/ (outside the shared workspace).
      longBashHook: { script: path.join(path.dirname(this.opts.readGuardHook), 'long-bash-hook.mjs'), dir: path.join(agentDir, 'bash') },
      // Every agent, every mode: refuses Bash writes into project files and starting another Claude.
      writeGuardHook: path.join(path.dirname(this.opts.readGuardHook), 'write-guard-hook.mjs'),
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
    rt.inFlight = [];
    rt.error = null;
    rt.idleSince = null;
    this.setState(rt, 'starting', null);
    this.record(rt, [{ kind: 'status', ts: this.iso(), status: resume ? 'resumed' : 'started', detail: rt.config.model }]);
    if (!quiet) this.journal.event(agentId, 'started', resume ? 'Started again (resumed the conversation)' : 'Started');
    return proc;
  }

  private onProcessStatus(rt: Runtime, status: ProcessStatus): void {
    // Terminal states are handled in onProcessExit, together with the exit details.
    if (status === 'starting' || status === 'working' || status === 'waiting') {
      rt.idleSince = status === 'waiting' ? this.now() : null;
      this.setState(rt, status, null);
      if (status === 'waiting') {
        // A handoff ask or switch takes the turn boundary: what is stored for the agent waits for the new generation.
        const handingOff = this.handoffStep(rt);
        if (!handingOff) this.pump(rt);
        this.pumpAll(); // a worker slot may have freed
        if (!handingOff) this.announceIdle(rt);
      }
    }
  }

  // ---- threshold handoff (the rules and texts are in agent/handoff.ts) ----

  /**
   * At a turn end: completes a handoff whose note was asked for at the previous turn end, or asks for one when the context is at or
   * past the threshold. Returns true when the boundary was used for the handoff (the ask was sent, or the switch is running), so the
   * caller leaves stored messages for the new generation.
   */
  private handoffStep(rt: Runtime): boolean {
    const firstTurn = rt.handoffGrace;
    rt.handoffGrace = false;
    if (rt.handoff?.phase === 'switching') return true;
    const check: HandoffCheck = {
      contextTokens: rt.contextTokens,
      handoffThreshold: rt.config.handoffThreshold,
      // A delivery that completes now, or one it rests after (nothing taken up since): no note is asked of an agent waiting for the user.
      finished: rt.finished !== null || rt.pendingDelivery !== null || (rt.delivered !== null && rt.roundStartedAt === null && rt.config.spawnedBy == null),
      paused: rt.paused || this.teamPaused || this.limit !== null || rt.interrupted !== null,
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
    const hasConsoleTools = this.opts.mcpServer !== undefined && rt.config.spawnedBy == null;
    rt.handoff = { phase: 'asked', askedAt: this.iso(), context: rt.contextTokens };
    rt.turnTail = null; // the turn that just ended is not announced: the ask is what reaches the agent next
    try {
      rt.proc.send(handoffAskText({ hasConsoleTools, contextTokens: rt.contextTokens, threshold: rt.config.handoffThreshold }));
      rt.inFlight.push(null);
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
   * from the board), ends the session with reason `handoff`, starts generation N+1 on a new session id with the board kept,
   * and sends the note as its first message. Like a config-change restart, the agent never shows as stopped in between; messages
   * that arrive meanwhile are stored and follow the note.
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
        this.journal.event(id, 'handoff', `Handed off to gen ${nextGen} at ${formatContext(ask.context)} context (${picked ? (picked.source === 'note' ? 'note saved' : 'note from the reply') : 'no note: board only'})`);
        rt.handoffFirstTurn = true;
        rt.handoffGrace = true;
        const text = handoffContinuationText(nextGen, note);
        if (rt.paused || this.teamPaused || this.limit !== null) {
          // Paused or limited meanwhile: the note waits in the queue like any message and starts the new generation later.
          const fields: Omit<QueueRow, 'id'> = { agentId: id, at: nowIso, origin: 'console', fromId: null, text, images: null };
          rt.queue.push({ id: this.store.enqueue(fields), ...fields });
        } else {
          this.ensureProcess(rt, true).send(text);
          rt.inFlight.push(null);
        }
        this.emitAgent(rt);
      } catch (err) {
        this.setState(rt, 'error', errText(err));
      } finally {
        if (rt.restart?.token === token) rt.restart = null;
        if (rt.handoff?.phase === 'switching') rt.handoff = null;
      }
      if (rt.token === token) this.pump(rt);
    })();
  }

  /** The agent is idle after a turn (no message waiting for it): the console may turn a question in its last message into an inbox card. */
  private announceIdle(rt: Runtime): void {
    const text = rt.turnTail;
    rt.turnTail = null;
    if (!text || rt.finished || rt.pendingDelivery || rt.paused || rt.interrupted !== null) return;
    if (rt.queue.length > 0) return; // something else is about to reach the agent
    try {
      this.consoleHooks?.onAgentIdle?.(rt.config.id, text);
    } catch (err) {
      this.log(`[${rt.config.name}] chat question card failed: ${errText(err)}`);
    }
  }

  private onProcessExit(rt: Runtime, sessionId: string, proc: AgentProcess, exit: ProcessExit): void {
    const wasMidTurn = this.isMidTurn(rt);
    const untaken = rt.inFlight.filter((r): r is number => r !== null);
    rt.proc = null;
    rt.inFlight = []; // the stored rows it never took up go to the next process
    rt.idleSince = null;
    this.consoleHooks?.onAgentStopped(rt.config.id);
    const crashed = proc.status === 'error';
    const nowIso = this.iso();
    if (!crashed && exit.requested && rt.restart !== null && rt.restart.token === rt.token) {
      // Config-change restart or handoff: the new process follows right away, so the agent never shows as stopped.
      this.store.endSession(sessionId, rt.handoff?.phase === 'switching' ? 'handoff' : 'restart', nowIso);
      return;
    }
    // Its `deliver` was accepted (the workers are retired, the agent was told "delivered") and the process went before the turn ended
    // (the user's Stop, a pause, a crash): the report stands, and the agent does not go on by itself from it. Only a server that is
    // shutting down leaves it: the store is closing, and the continued turn delivers again.
    const cutDelivery = rt.pendingDelivery;
    rt.pendingDelivery = null;
    if (cutDelivery !== null && !this.shuttingDown && !rt.finished) {
      try {
        this.completeDelivery(rt, cutDelivery, true);
      } catch (err) {
        this.log(`[${rt.config.name}] delivery failed: ${errText(err)}`);
      }
    }
    rt.handoff = null; // a handoff that was asked for (or under way) dies with the process; the next turn end asks again if the context is still past the threshold
    rt.handoffFirstTurn = false;
    rt.handoffGrace = false;
    const quiet = rt.quietStop;
    rt.quietStop = false;
    const crashText = exit.stderrTail || `claude exited unexpectedly (code ${exit.code ?? exit.signal ?? 'unknown'})`;
    const crashReason = lastLine(exit.stderrTail) || `claude exited unexpectedly (code ${exit.code ?? exit.signal ?? 'unknown'})`;
    // A CLI that dies because it is signed out or cannot reach the API (often at start): the hold, not a failure.
    const outage = exit.requested || this.shuttingDown || rt.finished ? null : outageKind(crashText);
    if (rt.interrupted !== null) {
      // Cut short on purpose (pause, limit, restart, stall) or after an error: continued later, nobody is told it failed.
      this.store.endSession(sessionId, 'interrupted', nowIso);
      this.record(rt, [{ kind: 'status', ts: nowIso, status: 'interrupted', detail: INTERRUPT_WHY[rt.interrupted] }]);
      this.setState(rt, 'stopped', null);
      if (rt.continueOnExit) {
        rt.continueOnExit = false;
        this.continueInterrupted(rt);
      }
    } else if (!exit.requested && wasMidTurn && !this.shuttingDown && !rt.finished) {
      // Crashed mid-turn: tried once more after ERROR_RETRY_MS, a second crash in the same task is a failure.
      this.store.endSession(sessionId, 'crashed', nowIso);
      this.record(rt, [{ kind: 'error', ts: nowIso, message: crashText }]);
      this.journal.event(rt.config.id, 'error', `Crashed: ${firstLine(crashText)}`);
      this.setState(rt, 'stopped', null);
      if (outage) this.enterOutage(rt, outage, outageLine(crashText));
      else this.turnFailed(rt, crashReason, untaken);
    } else if (crashed) {
      this.store.endSession(sessionId, 'crashed', nowIso);
      this.record(rt, [{ kind: 'error', ts: nowIso, message: crashText }]);
      this.journal.event(rt.config.id, 'error', `Crashed: ${firstLine(crashText)}`);
      if (outage) {
        this.setState(rt, 'stopped', null);
        this.enterOutage(rt, outage, outageLine(crashText));
      } else {
        this.setState(rt, 'error', crashText);
        if (rt.awaitingResult && !this.shuttingDown) this.workerGaveUp(rt, crashReason);
      }
    } else {
      this.store.endSession(sessionId, exit.requested ? 'stopped' : 'exited', nowIso);
      if (!quiet) this.record(rt, [{ kind: 'status', ts: nowIso, status: 'stopped' }]);
      this.setState(rt, 'stopped', null);
    }
    this.pumpAll();
  }

  private onOutput(rt: Runtime, sessionId: string, out: ParseOutput): void {
    const agentId = rt.config.id;
    let changed = out.init !== undefined;
    this.deltas.add(agentId, out.deltas);
    // One transaction per stdout chunk for everything it writes (items, token records, context, turn totals, taken-up queue rows).
    this.store.transaction(() => {
    if (out.init && rt.session && !rt.session.confirmed) {
      rt.session.confirmed = true;
      this.store.confirmSession(sessionId);
    }
    this.stampSources(rt, out.items);
    if (out.items.length > 0) this.record(rt, out.items);
    for (const item of out.items) {
      if (item.kind === 'user_message' && !item.parentToolUseId) {
        this.onEcho(rt);
        changed = true;
      }
      if (item.kind === 'tool_result' && !item.ok && rt.config.spawnedBy != null) this.consoleHooks?.onWorkerToolResult?.(agentId, item.ok, item.preview);
      if (item.kind !== 'tool_call') continue;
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
    if (!out.turnEnded) return;
    const turn = out.turnEnded;
    if (turn.isError) this.onErrorTurn(rt, turn);
    else {
      rt.failures = 0;
      rt.stalls = 0;
    }
    // Remember what the turn said; announceIdle hands it to the console once the process reports nothing else is queued.
    const counts = !turn.isError && !rt.pendingDelivery && rt.config.spawnedBy == null && !rt.finished && rt.handoff === null;
    rt.turnTail = counts ? turn.resultText.trim() || (this.lastAssistantText(agentId) ?? '').trim() : null;
    if (counts && rt.turnTail !== null) {
      try {
        this.consoleHooks?.onAgentTurnEnd?.(agentId, rt.turnTail);
      } catch (err) {
        this.log(`[${rt.config.name}] turn-end hook failed: ${errText(err)}`);
      }
    }
    if (rt.pendingDelivery) {
      // The agent called `deliver` and its turn is over: the round's report is stored; the agent stays on.
      this.deliverNow(rt, rt.pendingDelivery);
    }
    // A worker's reply to the handoff ask (its note) and to the continuation message (reading the note) are not results for the parent.
    const noteTurn = rt.handoffFirstTurn;
    rt.handoffFirstTurn = false;
    // A reply goes to whoever started the work: only a worker that owes its parent a result reports. A worker waiting for its
    // parent's answer to its question keeps owing: the turn that follows the answer reports.
    if (!turn.isError && rt.config.spawnedBy != null && rt.turnOwes && rt.asked === null && !rt.finished && rt.handoff?.phase !== 'asked' && !noteTurn) {
      rt.turnOwes = false;
      this.onWorkerTurnEnded(rt, turn);
    }
  }

  /**
   * A turn ended with is_error. The plan's usage limit enters the limit state; a turn the user's Stop or an interruption is ending
   * is left alone; anything else is an API error (retried once per task, then a failure).
   */
  private onErrorTurn(rt: Runtime, turn: TurnSummary): void {
    if (!rt.proc?.accepting || rt.interrupted !== null || rt.finished) return;
    const kind = usageLimitKind(turn.resultText);
    if (kind) {
      this.enterPlanLimit(rt, kind);
      return;
    }
    // Signed out or offline: nothing the agent did; it waits with everything else and no failure is counted.
    const outage = outageKind(turn.resultText);
    if (outage) {
      this.enterOutage(rt, outage, firstLine(turn.resultText));
      return;
    }
    this.turnFailed(rt, firstLine(turn.resultText) || 'the turn failed');
  }

  // ---- internals: worker reports ----

  /**
   * A worker's turn on work it owes its parent has ended. Its final text goes to the parent as `[result from <name>]` (or is sent back
   * once by the console's report check), it counts as a report, and the worker stays alive and idle (the parent's `deliver` retires it).
   */
  private onWorkerTurnEnded(rt: Runtime, turn: TurnSummary): void {
    const id = rt.config.id;
    const name = rt.config.name;
    const text = turn.resultText.trim() || (this.lastAssistantText(id) ?? '').trim();
    // The console checks the report first: it bounces it back to the worker once, or adds to what the parent reads.
    let review: ReturnType<NonNullable<ConsoleHooks['reviewWorkerReport']>> = null;
    try {
      if (rt.config.spawnedBy) review = this.consoleHooks?.reviewWorkerReport?.(id, rt.config.spawnedBy, text) ?? null;
    } catch (err) {
      this.log(`[${name}] report review failed: ${errText(err)}`);
    }
    if (review && 'bounce' in review) {
      try {
        this.sendMessage(id, review.bounce, { origin: 'console' });
        rt.turnOwes = true; // the reply to the bounce is the report
        return;
      } catch (err) {
        this.log(`[${name}] could not bounce its report: ${errText(err)}`);
      }
    }
    this.deliverReport(rt, text, review && 'text' in review ? review.text : text);
  }

  /**
   * Delivers a worker's report: counts it, tells the parent (`shown` is what the parent reads, `text` what the worker wrote). Reports are
   * batched: while a sibling still owes the parent a result, the report is held (at most REPORT_HOLD_MS), so the parent wakes once for
   * the batch; the roster goes on the batch's message (flushReports). `result_sent` is persisted when the report reaches the parent's queue.
   */
  private deliverReport(rt: Runtime, text: string, shown: string): void {
    const id = rt.config.id;
    const name = rt.config.name;
    this.markReported(rt, false);
    // A follow-up the parent sent meanwhile is still to be answered: the worker keeps owing.
    if (rt.queue.some((r) => r.origin === 'parent')) rt.awaitingResult = true;
    rt.reports++;
    rt.lastReport = text;
    rt.lastReportAt = this.now();
    this.store.setReports(id, rt.reports);
    const status = this.status(rt);
    const message = formatResultMessage(name, shown, { tokens: status.tokensUsedTotal, context: status.contextTokens, turns: rt.reports });
    const parentId = rt.config.spawnedBy;
    this.emitAgent(rt); // `reported` / `reports` changed
    if (!parentId) {
      this.store.setResultSent(id, true);
      return;
    }
    this.holdOrFlush(parentId, { childId: id, childName: name, message, logText: text, failed: false, heldAt: this.now() });
  }

  /** Holds the report while a sibling still owes the parent a result (and the batch is young), else delivers the batch with it. */
  private holdOrFlush(parentId: string, report: HeldReport): void {
    // Siblings that still owe the parent a result (given a task or follow-up, not reported yet, able to answer: an interrupted one
    // will). Unlike unreportedWorkers/teamOf, a sibling whose process is still closing the turn it just reported in does not count.
    const othersWorking = this.owingSiblings(parentId, report.childId);
    const parentLive = this.runtimes.get(parentId)?.finished === null;
    const { batch } = this.heldReports;
    if (shouldHold({ enabled: parentLive, failed: false, othersWorking, oldestHeldAt: batch.oldest(parentId), now: this.now() })) {
      batch.hold(parentId, report);
      this.armHoldTimer(parentId);
      return;
    }
    this.flushReports(parentId, report);
  }

  private owingSiblings(parentId: string, exceptId: string | null): number {
    return [...this.runtimes.values()].filter(
      (o) => o.config.id !== exceptId && o.config.spawnedBy === parentId && o.finished === null && o.state !== 'error' && o.awaitingResult,
    ).length;
  }

  private armHoldTimer(parentId: string): void {
    const { timers } = this.heldReports;
    if (timers.has(parentId) || this.shuttingDown) return;
    const timer = setTimeout(() => {
      timers.delete(parentId);
      this.flushReports(parentId);
    }, REPORT_HOLD_MS);
    timer.unref();
    timers.set(parentId, timer);
  }

  /**
   * At boot: a worker whose result was not delivered (result_sent 0), whose last turn ended successfully after its last message and
   * that has nothing stored or interrupted, had its report held in a batch when the server stopped. The batch is rebuilt from its
   * transcript and delivered by the usual rules.
   */
  private rebuildHeldReports(): void {
    const parents = new Set<string>();
    for (const rt of this.runtimes.values()) {
      const parentId = rt.config.spawnedBy;
      if (parentId == null || rt.finished || !rt.awaitingResult || rt.asked !== null || rt.interrupted !== null || rt.queue.length > 0 || rt.reports === 0) continue;
      if (!this.runtimes.has(parentId)) continue;
      const text = this.heldReportText(rt.config.id);
      if (text === null) continue;
      rt.awaitingResult = false;
      rt.turnOwes = false;
      rt.lastReport = text;
      const status = this.status(rt);
      const message = formatResultMessage(rt.config.name, text, { tokens: status.tokensUsedTotal, context: status.contextTokens, turns: rt.reports });
      this.heldReports.batch.hold(parentId, { childId: rt.config.id, childName: rt.config.name, message, logText: text, failed: false, heldAt: this.now() });
      parents.add(parentId);
    }
    for (const parentId of parents) {
      if (this.owingSiblings(parentId, null) === 0 || this.runtimes.get(parentId)?.finished) this.flushReports(parentId);
      else this.armHoldTimer(parentId);
    }
  }

  /** The text of the agent's last turn when that turn ended successfully after its last message; null otherwise. */
  private heldReportText(id: string): string | null {
    const items = this.store.listTranscriptBefore(id, Number.MAX_SAFE_INTEGER, 200);
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === 'user_message' && !item.parentToolUseId) return null;
      if (item.kind === 'turn_end') {
        if (item.isError) return null;
        return item.resultText.trim() || (this.lastAssistantText(id) ?? '').trim();
      }
    }
    return null;
  }

  /** A worker that will never produce the result it owes (crashed, stopped, deleted before it finished): the parent is told, once. */
  private workerGaveUp(rt: Runtime, reason: string): void {
    rt.turnOwes = false;
    this.clearAsked(rt); // its question is moot: the parent is not reminded of it any more
    this.markReported(rt, true);
    this.reportToParent(rt, formatFailureMessage(rt.config.name, reason), `Failed: ${reason}`, true);
  }

  /** The worker owes nothing now. `persist`: also record it (a held report is recorded once the batch reaches the parent). */
  private markReported(rt: Runtime, persist: boolean): void {
    rt.awaitingResult = false;
    rt.workStartedAt = null;
    if (persist) this.store.setResultSent(rt.config.id, true);
  }

  private parentAsPartner(rt: Runtime): CompletionReport['workedWith'] {
    const parentId = rt.config.spawnedBy;
    if (!parentId) return [];
    const name = this.runtimes.get(parentId)?.config.name ?? this.store.getAgent(parentId)?.config.name;
    return name ? [{ agentId: parentId, name }] : [];
  }

  /**
   * Delivers a worker's result (or failure notice) to its parent as a normal message: stored, then taken up when the parent can.
   * Logged like an agent message, so the graph edge lights up and both timelines show it.
   * A parent that has finished gets nothing; the user gets a short inbox note instead. A parent that was deleted: dropped.
   * True when the parent got the message.
   */
  private reportToParent(child: Runtime, message: string, logText: string, failed: boolean): boolean {
    const parentId = child.config.spawnedBy;
    if (failed && parentId && this.heldReports.batch.held(parentId).length > 0) {
      // A failure notice is never held; the reports held for the parent go in the same message, before it.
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
      this.sendMessage(parent.config.id, message, { origin: 'console', fromId: child.config.id });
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
   * Delivers the reports held for the parent, then `extra`, as ONE message (the roster line once, at the end),
   * with the journal lines once per report and the console hook once per result, in arrival order, after the send. A finished
   * parent gets nothing (one inbox note per report, as in reportToParent); a deleted one: dropped. Clears the parent's hold timer.
   * Each worker's `result_sent` is persisted here, once its report is in the parent's queue (or has nowhere to go).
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
    const settle = () => {
      for (const r of all) {
        const child = this.runtimes.get(r.childId);
        if (!child || !child.awaitingResult) this.store.setResultSent(r.childId, true);
      }
    };
    const names = all.map((r) => r.childName).join(', ');
    const parent = this.runtimes.get(parentId);
    if (!parent) {
      this.log(`[${names}] the parent is gone: ${all.length} result(s) dropped`);
      settle();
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
      settle();
      return false;
    }
    const results = all.filter((r) => !r.failed);
    let roster = '';
    if (results.length > 0) {
      // A worker in the batch may not have gone idle yet: it has reported, so the roster says so.
      const reported = new Set(results.map((r) => r.childName));
      roster = formatRoster(
        this.teamOf(parentId).map((e) => (reported.has(e.name) && e.state !== 'retired' ? { ...e, state: 'reported' as const, seconds: null, sinceReport: e.sinceReport ?? 0 } : e)),
      );
    }
    try {
      this.sendMessage(parentId, joinReports(all, roster), { origin: 'console', fromId: all.length === 1 ? all[0]!.childId : null });
    } catch (err) {
      this.log(`[${names}] could not deliver ${all.length} result(s) to ${parent.config.name}: ${errText(err)}`);
      return false;
    }
    settle();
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

  /** Flushes every parent whose oldest held report has waited REPORT_HOLD_MS (what the hold timers do; called from tick). */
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
      ...(worker ? {} : { delivered: rt.delivered, selfRound: rt.selfRounds }),
      // A worker that has delivered a result and is idle again (nothing owed, no turn running).
      reported: worker && rt.reports > 0 && !rt.awaitingResult && !this.isActive(rt) && rt.state !== 'error',
      reports: worker ? rt.reports : 0,
      owes: worker && rt.awaitingResult,
    };
  }

  private totalsOf(rt: Runtime): { tokensUsed: number; costUsd: number } {
    return (rt.totals ??= this.store.agentTotals(rt.config.id));
  }

  private workInput(rt: Runtime): WorkInput {
    return {
      finished: rt.finished !== null,
      state: rt.state,
      paused: rt.paused,
      teamPaused: this.teamPaused,
      limited: this.limit !== null,
      interrupted: rt.interrupted,
      waiting: this.waitingRows(rt).length,
      worker: rt.config.spawnedBy != null,
      owes: rt.awaitingResult,
      reports: rt.reports,
      askedParent: rt.asked !== null,
      stoppedByUser: rt.stoppedByUser,
      talked: rt.session !== null,
      delivered: rt.delivered !== null && rt.roundStartedAt === null,
    };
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
      queued: rt.queue.length,
      paused: rt.paused,
      work: workState(this.workInput(rt)),
      interrupted: rt.interrupted,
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

  /** Every agent's work state can change at once (the team pause, a usage limit). */
  private emitAll(): void {
    for (const rt of this.runtimes.values()) this.emitAgent(rt);
  }

  private emitUsage(): void {
    this.opts.broadcast({ type: 'usage.updated', usage: this.usage() });
  }

  /**
   * ConsoleAgents: the user's messages to the agent since its last report (appended to every brief), oldest first, joined by a blank
   * line. Only messages the user sent (origin `user`) count. Null when there are none.
   */
  lastUserRequest(id: string): string | null {
    const requests = this.mustGet(id).userRequests;
    return requests.length === 0 ? null : requests.join('\n\n');
  }

  /**
   * ConsoleAgents: a worker asked its parent a question (`request`). Until the parent's next message its turn ends deliver no report
   * (it still owes one), `team` shows it as asking, and the parent's `deliver` names it. `title` is the question's (a second question
   * replaces it; the wait counts from the first).
   */
  markAskedParent(id: string, title: string): void {
    const rt = this.mustGet(id);
    if (rt.config.spawnedBy == null) return;
    rt.asked = { title, since: rt.asked?.since ?? this.now() };
    this.store.setAskedParent(id, title);
    this.emitAgent(rt);
  }

  /**
   * ConsoleAgents: the unfinished workers waiting for their parent's answer to a question, with the question's title, since when they
   * wait, and whether the parent is mid-turn (it may still answer in that turn). Only the workers of `parentId` when given.
   */
  askingWorkers(parentId?: string): AskingWorker[] {
    const out: AskingWorker[] = [];
    for (const rt of this.runtimes.values()) {
      const p = rt.config.spawnedBy;
      if (p == null || rt.asked === null || rt.finished !== null || (parentId !== undefined && p !== parentId)) continue;
      const parent = this.runtimes.get(p);
      if (!parent || parent.finished !== null) continue;
      out.push({ id: rt.config.id, name: rt.config.name, parentId: p, title: rt.asked.title, since: rt.asked.since, parentMidTurn: this.isMidTurn(parent) });
    }
    return out;
  }

  /** ConsoleAgents: how many stored messages wait for the agent (written to its process and not taken up yet, or not written). */
  queuedFor(id: string): number {
    return this.mustGet(id).queue.length;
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

/**
 * Who an agent works for: a spawned worker keeps the parent that spawned it; an agent the user made is a worker of the orchestrator it
 * reports to unless it is an orchestrator itself (that one is a peer with a line on the graph). Null: a top-level agent.
 */
export function memberParent(config: Pick<AgentConfig, 'role' | 'reportsTo' | 'spawnedBy' | 'spawned'>): string | null {
  if (config.spawned) return config.spawnedBy ?? null;
  return config.role !== 'orchestrator' && config.reportsTo ? config.reportsTo : null;
}

/** The first user message an agent keeps (whole, up to this long), and the most all of them together may take. */
export const USER_REQUEST_FIRST_MAX = 4000;
export const USER_REQUESTS_MAX = 6000;

/**
 * The user's messages since the agent's last report, with `text` added: the first is always kept (cut at USER_REQUEST_FIRST_MAX),
 * later ones are appended in arrival order while the total stays under USER_REQUESTS_MAX (counting the blank lines between them).
 * Returns `list` itself when nothing is added.
 */
export function addUserRequest(list: string[], text: string): string[] {
  const t = text.trim();
  if (t === '') return list;
  if (list.length === 0) return [t.length > USER_REQUEST_FIRST_MAX ? t.slice(0, USER_REQUEST_FIRST_MAX) : t];
  const total = list.reduce((n, r) => n + r.length + 2, 0) + t.length;
  return total < USER_REQUESTS_MAX ? [...list, t] : list;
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

/** The line of a stderr tail that says what the outage is (the first one `outageKind` recognizes), else its first line. */
function outageLine(text: string): string {
  return firstLine(text.split('\n').find((l) => outageKind(l) !== null) ?? text);
}

/** A mark that waits for the limit (or outage) in force to lift: a usage limit and an outage are continued together. */
function waitsForLimit(cause: InterruptCause | null): boolean {
  return cause === 'limit' || cause === 'outage';
}
