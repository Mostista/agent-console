import crypto from 'node:crypto';
import {
  displayLongInput,
  REPLIED_IN_CHAT,
  formatAgentMessage,
  formatRoutedRequest,
  type AgentSummary,
  type ExternalQueueItem,
  type InboxDecision,
  type InboxItem,
  type InboxKind,
  type InboxStatus,
  type Board,
  boardCounts,
  type MessagePolicy,
  type PermissionMode,
  type Settings,
  type ServerMessage,
  type SpawnModel,
  DEFAULT_SPAWN_MODEL,
  SPAWN_MAX_TURNS_MAX,
  SPAWN_MODELS,
} from '@console/shared';
import {
  claimedNotOnDisk,
  claimedNotWrittenNote,
  formatRoster,
  formatTeam,
  hasBriefFields,
  type BriefFields,
  missingEvidence,
  neutralizeResultText,
  parseEvidence,
  parseFilesList,
  parseReport,
  parseSpawnFields,
  renderBrief,
  reportCheckCommand,
  rewriteUnrunPass,
  siblingsFirst,
  TEST_WRITER_OWNS,
  verifiedIsEmpty,
  writtenPath,
  type SpawnKind,
  type TeamEntry,
} from '../agent/subagent.js';
import { evaluatorRefusal, type EvaluatorOutcome } from './evaluator.js';
import { formatGate, gateFailed, runGate, type GateResult } from './gate.js';
import { classifyStartCheck, evidenceBounce, startCheckNote, workerCapRefusal } from './discipline.js';
import { OutlineCache, withOutline } from './outline.js';
import { shapesText } from './shapes.js';
import { detectChatQuestion } from './chat-question.js';
import { cleanAnswer, formatChatAnswer, formatRequestOutcome, parseOptions } from './question.js';
import { ApiError, badRequest, notFound } from '../errors.js';
import { clip } from '../text.js';
import { Journal } from '../journal.js';
import type { Store } from '../store.js';
import { LoopGuard, type GuardVerdict } from './guard.js';
import { AUTO_APPROVED_COMMENT, isBypass, isConsoleTool, pendingPermissionPrompts } from './bypass.js';
import { applyBoard, applyMilestones, assignItems, boardProgress, closeOpenItems, openItems, positionOf, type BoardInput, type BoardResult, type MilestoneInput } from './board.js';
import {
  CLAIM_NUDGE,
  FINISH_NUDGE,
  NudgeLog,
  RetryQueue,
  STALL_NUDGE,
  claimCheck,
  stallCheck,
  unfinishedCheck,
  type TurnChange,
  deliveredNowNote,
  formatClock,
  idleTeamNudge,
  noReportNudge,
  refusalNote,
  refusalReply,
  silentWorkerNudges,
  staleRequestNudges,
  type Nudge,
  type WorkerTurn,
} from './nudges.js';
import { findRecipient, isFamily, messageDenial, routeRequest, type RoutingAgent } from './routing.js';

/** How a message reaches an agent. `automated` marks everything the console or another agent writes (not the user's own chat). */
export interface DeliveryOptions {
  automated?: boolean;
}

/** The few fields of an agent the service reads on almost every call. Cheap to build: no totals, no config copy. */
export interface AgentLite {
  id: string;
  name: string;
  role: AgentSummary['config']['role'];
  reportsTo: string | null;
  spawnedBy: string | null;
  finished: boolean;
  state: AgentSummary['status']['state'];
  board: Board | null;
}

/** What the service needs from the agent manager. */
export interface ConsoleAgents {
  listAgents(): AgentSummary[];
  /** Cheap reads of the runtime map (no summaries built). When absent, the service derives them from listAgents(). */
  agentLite?(id: string): AgentLite | undefined;
  agentLites?(): AgentLite[];
  hasAgent(id: string): boolean;
  sendMessage(id: string, text: string, options?: DeliveryOptions): unknown;
  setBoard(id: string, board: Board): void;
  /** The global permission switch as it is now. */
  permissionMode(): PermissionMode;
  /** Who agents may message (default 'anyone' when absent). */
  messagePolicy?(): MessagePolicy;
  /** The agent called `finish`: its turn ends, then it is stopped and moved to the shelf. Throws when it already finished. */
  requestFinish?(id: string, input: { outcome: string; decisions: string[] }): void;
  /** Creates a subagent of `parentId` and sends it its task (docs/subagents-spec.md). Throws an ApiError with a short message when it cannot. */
  spawnSubagent?(parentId: string, input: { name: string; task: string; model: SpawnModel; maxTurns?: number; owns?: string[]; kind?: SpawnKind }): AgentSummary;
  /** Setting redFirstCheck: records what the check of the worker's brief did before the worker started (shown in its summary and the `team` output). */
  noteStartCheck?(workerId: string, result: 'vacuous' | 'broken' | 'red'): void;
  /** Names of the agent's workers that are mid-turn (working on the task or a follow-up, or queued for a slot). Idle workers that reported are not listed. */
  runningSubagents?(parentId: string): string[];
  /** The agent's workers with their state, reports, tokens and seconds in the current turn (the `team` tool). */
  teamOf?(parentId: string): TeamEntry[];
  /** Every worker whose process is mid-turn (on its task or a follow-up), with when that turn's message was sent and the tool calls since; for the silent-worker nudge. */
  workersInTurn?(): WorkerTurn[];
  /** The agent finished: retires its idle workers (stops them, shelves them with their last report). Resolves with their names. */
  retireWorkers?(parentId: string): Promise<string[]>;
  /** The parent retires one of its own workers (the `team` tool's `retire`); resolves once it is on the shelf, rejects with a short ApiError. */
  retireWorker?(parentId: string, childId: string): Promise<void>;
  /** Back from the shelf, journaled as revived by `by` (a parent's `message` to its retired worker). Throws when it has not finished. */
  reviveAgent?(id: string, by: string): unknown;
  /** The team switches of the global settings (docs/efficiency-plan.md section 4); all on when absent. */
  teamSettings?(): TeamSettings;
  /** The cycle-2 switches (docs/cycle2-plan.md section 2) this service reads; all off when absent. */
  qualitySettings?(): QualitySettings;
  /** The folder the agent works in (gate commands run there). */
  workingDir?(id: string): string;
  /** Setting reviewerRuns: writes the headless check helper (console-check.mjs) into the agent's work folder, once and only over its own copy. Returns false when it could not. */
  installCheckHelper?(id: string): boolean;
  /** Setting briefAttach: the text of the agent's most recent message from the user (not the console or another agent); null when there is none. */
  lastUserRequest?(id: string): string | null;
  /**
   * Setting evaluator: runs the one-shot evaluator for the orchestrator's first `finish` (the manager adds the user's request and the file list).
   * Resolves with the outcome (it never rejects); null when it cannot run.
   */
  runEvaluator?(id: string, input: { outcome: string; decisions: string[]; board: Board | null; gateOutput: string | null }): Promise<EvaluatorOutcome | null>;
  /** While the weekly cutoff is on (docs/autonomy-plan.md T2): the one line `message` and `spawn` answer with. Null otherwise. */
  cutoffRefusal?(): string | null;
  /** External agents (docs/external-agent.md): fetch the queued messages (long-poll), and write a chat message. Both throw a 409 for an agent that is not external. */
  externalPending?(id: string, waitMs: number, aborted?: () => boolean): Promise<ExternalQueueItem[]>;
  externalSay?(id: string, text: string): void;
}

/** The settings that switch the team features on and off (all default on). */
export interface TeamSettings {
  teamActions: boolean;
  autoRevive: boolean;
  rosterReminders: boolean;
}
const TEAM_SETTINGS_ON: TeamSettings = { teamActions: true, autoRevive: true, rosterReminders: true };

/** The settings of briefs, reports, gates and the board that this service reads (all off by default). */
export type QualitySettings = Pick<Settings, 'briefSchema' | 'gate' | 'gateCommand' | 'boardAuto' | 'briefLimit'> &
  Partial<Pick<Settings, 'reviewWorkers' | 'testWriter' | 'stallRule' | 'claimGuard' | 'teamShapes' | 'finishWaits' | 'reviewerRuns' | 'evaluator' | 'workerCap' | 'redFirstCheck' | 'doneEvidence' | 'finishNudge' | 'workerWriteHint' | 'workerCheckHint' | 'briefReports' | 'verifyOnce' | 'lateRetire' | 'reportBatch' | 'briefAttach' | 'leanTeam' | 'repoDigest' | 'workerModel'>>;
const QUALITY_OFF: QualitySettings = { briefSchema: false, gate: 'off', gateCommand: '', boardAuto: false, briefLimit: 0 };

/** Setting redFirstCheck: the most time the brief's check may take before the worker starts. */
const START_CHECK_TIMEOUT_MS = 60_000;

/** What `startWorker` needs from `spawn` (after the brief is parsed and validated). */
interface SpawnContext {
  input: { name?: unknown };
  task: string;
  fields: { brief: BriefFields; items: string[]; kind: SpawnKind };
  model: SpawnModel;
  /** Setting workerModel changed the model the orchestrator asked for: the reply says so. */
  modelForced: boolean;
  turns: number | undefined;
  ownCheck: string | null;
  reviewCheck: string | null;
  reviewerRuns: boolean;
  quality: QualitySettings;
}

/** The text of the owns-guard hook's block message (hooks/owns-guard-hook.mjs); a failed tool result containing it is a denied write. */
const DENIED_WRITE_MARK = 'is owned by another worker';

/** What the console remembers about one worker for the checks on its reports. */
interface WorkerRecord {
  /** The brief's `check` command, or null. */
  check: string | null;
  kind: SpawnKind;
  /** Paths of the worker's Write/Edit tool calls, as the tool reported them. */
  written: Set<string>;
  /** One bounce per report for a missing Verified section, and one for a red gate; both reset when a report is delivered. */
  verifiedBounced: boolean;
  gateBounced: boolean;
  /** Writes the owns-guard hook denied since the last delivered report. */
  denied: number;
  /** Setting reviewerRuns, kind 'review': the Check command the reviewer was given (its report must show it ran), and the switch itself. */
  reviewCheck?: string | null;
  reviewerRuns?: boolean;
  /** The brief's `done` bullets (setting doneEvidence: the report must show evidence for each). */
  done: string[];
  /** One bounce for missing evidence per report; reset when a report is delivered. */
  evidenceBounced: boolean;
  /** True once a report was delivered to the parent: follow-up turns are not held to the first brief's evidence rule. */
  delivered: boolean;
}

/** What `finish` still has to do before it can be accepted: run the gate command, or run the evaluator with these. */
type FinishStep = { gateCommand: string } | { evaluate: { outcome: string; decisions: string[] } };

/** What the console decides about a worker's report before the parent sees it: send the worker back once, or deliver this text. */
export type ReportReview = { bounce: string } | { text: string };

export const VERIFIED_BOUNCE = '[console] your report has no Verified section: run your check and report again';
export const gateBounce = (tail: string): string => `[console] gate failed: ${tail}; fix and report again`;

function routingOf(a: AgentLite): RoutingAgent {
  return { id: a.id, name: a.name, role: a.role, reportsTo: a.reportsTo, spawnedBy: a.spawnedBy };
}

function liteOf(a: AgentSummary): AgentLite {
  return {
    id: a.config.id,
    name: a.config.name,
    role: a.config.role,
    reportsTo: a.config.reportsTo,
    spawnedBy: a.config.spawnedBy ?? null,
    finished: a.finished != null,
    state: a.status.state,
    board: a.status.board,
  };
}

export interface ConsoleServiceOptions {
  store: Store;
  agents: ConsoleAgents;
  broadcast: (message: ServerMessage) => void;
  now?: () => number;
  log?: (message: string) => void;
  guard?: LoopGuard;
  /** Message log and timeline. Default: one over `store` and `broadcast`. */
  journal?: Journal;
}

/** The answer to a permission prompt, in the JSON shape Claude Code expects from a permission prompt tool. */
export type PermissionResult = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string };

export const REQUEST_KINDS = ['approval', 'question', 'suggestion'] as const satisfies readonly InboxKind[];
export type RequestKind = (typeof REQUEST_KINDS)[number];
/** The kinds a spawned worker may ask its parent (docs/autonomy-plan.md, T3): a decision it needs, never a suggestion. */
export const WORKER_REQUEST_KINDS = ['question', 'approval'] as const satisfies readonly RequestKind[];

const MAX_TITLE = 200;
const MAX_DETAIL = 2000;
const MAX_AGENT_SAYS = 400;
const MAX_NOTE = 20_000;
const MAX_MESSAGE = 8000;
/** Longest chat message an external agent writes with `say`. */
const MAX_SAY = 20_000;
const MAX_OUTCOME = 1500;
/** Longest `task` a subagent is started with. */
const MAX_TASK = 20_000;
/** Setting briefAttach: the heading before the user's request appended to every worker's task, and the most of the request that is kept. */
export const REQUEST_HEADING = "\n\nThe user's request, word for word (your brief above says which part of it is yours):\n";
const MAX_ATTACHED_REQUEST = 6000;
/** Reply to a subagent that somehow calls a console tool other than `request`: it has none. */
const SUBAGENT_DENIED = 'error: subagents have no console tools';
const MAX_DECISION = 300;
const MAX_DECISIONS = 8;
/** Open (unanswered) `request`s one agent may have in the user's inbox. */
export const MAX_OPEN_REQUESTS = 5;
/** Handled items the websocket hello replays besides the pending ones. */
export const HELLO_RESOLVED_ITEMS = 50;
/** How long a given answer to a permission prompt is kept, so a retried long-poll gets the same decision. */
export const DECISION_KEEP_MS = 10 * 60_000;
/** How often the server runs `tick` (retries of refused messages, nudges). */
export const TICK_MS = 30_000;

interface Waiter {
  agentId: string;
  input: Record<string, unknown>;
  promise: Promise<PermissionResult>;
  settle: (r: PermissionResult) => void;
  /** Answered by the Bypass switch without ever becoming an inbox card. */
  auto?: boolean;
  /** The decision, once there is one. It stays until the agent stops or DECISION_KEEP_MS pass. */
  result?: PermissionResult;
  decidedAt?: number;
}

/** Questions of an agent that wants to finish and has been waiting this long for the user are decided by the agent itself (docs/evals/fable-self-test.md, 3). */
export const STALE_QUESTION_MS = 10 * 60_000;
/** The note on a question the agent decided itself at `finish`. */
export const DECIDED_BY_AGENT_NOTE = 'decided by the agent (no answer after 10 min)';

/** briefLimit: the soft note on the spawn reply when the brief is longer than the limit (0 is off). Nothing is cut. */
export const briefLimitNote = (chars: number, limit: number): string => (limit > 0 && chars > limit ? `(brief was ${chars} chars; keep briefs under ${limit})` : '');

const shortId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 10);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Keys that describe how a Bash call runs rather than what it runs; shown after the command when present. */
const COMMAND_KEYS = new Set(['command', 'description']);

/**
 * What a permission prompt card shows. Nothing that will run is hidden:
 * - `title` is the tool name ("Bash"), never the agent's own wording
 * - `agentSays` is the agent's `description`, shown apart and labelled
 * - `detail` is the whole input (the command for Bash; every other field is listed after it), cut in the middle only when it
 *   is longer than the display limit, and then `long` is true so the card can warn
 */
export function describeToolUse(
  tool: string,
  input: Record<string, unknown>,
): { title: string; agentSays: string | null; detail: string | null; long: boolean } {
  let full: string | null;
  const command = typeof input.command === 'string' ? input.command : null;
  if (command !== null) {
    const extra = Object.fromEntries(Object.entries(input).filter(([k]) => !COMMAND_KEYS.has(k)));
    full = Object.keys(extra).length > 0 ? `${command}\n// other input: ${JSON.stringify(extra)}` : command;
  } else {
    const rest = Object.fromEntries(Object.entries(input).filter(([k]) => k !== 'description'));
    const restKeys = Object.keys(rest);
    const only = restKeys.length === 1 ? rest[restKeys[0]!] : undefined;
    if (typeof only === 'string') full = only;
    else full = restKeys.length > 0 ? JSON.stringify(rest, null, 2) : null;
  }
  const shown = full === null || full === '' ? { text: null, long: false } : displayLongInput(full);
  const says = str(input.description);
  return { title: clip(tool, MAX_TITLE), agentSays: says === null ? null : clip(says.trim(), MAX_AGENT_SAYS), detail: shown.text, long: shown.long };
}

/**
 * Everything behind the console-mcp tools: per-agent tokens, milestones, requests (to the user inbox or routed to an
 * orchestrator), agent-to-agent messages with the loop guard, handoff notes, and permission prompts (the only blocking case).
 * Each tool handler returns the short text the agent sees.
 */
export class ConsoleService {
  readonly guard: LoopGuard;
  private readonly journal: Journal;
  private readonly store: Store;
  private readonly agents: ConsoleAgents;
  private readonly broadcast: (m: ServerMessage) => void;
  private readonly now: () => number;
  private readonly log: (m: string) => void;
  private readonly tokens = new Map<string, string>();
  private readonly waiters = new Map<string, Waiter>();
  /** Rate-limit notes already logged, so a runaway loop writes one note, not hundreds. */
  private readonly noted = new Map<string, number>();
  /** Messages a guard refused, delivered by the console itself once the guard lifts (one retry each). */
  private readonly retries = new RetryQueue();
  private readonly nudges: NudgeLog;
  private readonly workers = new Map<string, WorkerRecord>();
  /** Setting repoDigest: the work folder outline, one run per folder per 30 s. */
  private readonly outlines = new OutlineCache();
  /** What the orchestrator's turn in progress has changed so far (settings stallRule, claimGuard). */
  private readonly turnNow = new Map<string, TurnChange>();
  /** Tool calls of the turn in progress, per top-level agent (setting finishNudge). */
  private readonly turnCalls = new Map<string, number>();
  /** Top-level agents that called `request` in the turn in progress: such a turn waits for the user, even when the answer is already in (setting finishNudge). */
  private readonly turnAsked = new Set<string>();
  /** The summaries of an orchestrator's last two turns. */
  private readonly turnRing = new Map<string, TurnChange[]>();
  /** The gate command a test writer's report set for an orchestrator's team (setting testWriter), when `gateCommand` is empty. In memory only. */
  private readonly adoptedGate = new Map<string, string>();
  /** The last gate result text (formatGate) per orchestrator: from a worker's report or from `finish`. The evaluator reads it. In memory only. */
  private readonly lastGate = new Map<string, string>();
  /** Orchestrators whose first `finish` already went past the evaluator (setting evaluator). A server restart resets it. */
  private readonly evaluated = new Set<string>();
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(options: ConsoleServiceOptions) {
    this.store = options.store;
    this.agents = options.agents;
    this.broadcast = options.broadcast;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.guard = options.guard ?? new LoopGuard(this.now);
    this.nudges = new NudgeLog(this.now);
    this.journal = options.journal ?? new Journal(this.store, this.broadcast, this.now);
    // Permission prompts waited on a process that died with the previous server.
    this.store.expirePendingBlocking(this.iso());
  }

  // ---- tokens ----

  /** The agent's secret for console-mcp. Random, created on first use, kept only in memory (a restart issues new ones with the next launch). */
  tokenFor(agentId: string): string {
    let token = this.tokens.get(agentId);
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      this.tokens.set(agentId, token);
    }
    return token;
  }

  /** True when `token` is the agent's token and the agent exists. Constant-time comparison; no summaries are built. */
  authenticate(agentId: string | undefined, token: string | undefined): boolean {
    if (!agentId || !token) return false;
    const expected = this.tokens.get(agentId);
    if (!expected) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    return this.agents.hasAgent(agentId);
  }

  // ---- board (docs/looping-plan.md 3.1; `milestones` is the alias) ----

  /**
   * The `board` tool: add / update / drop / order on the agent's own board. A worker works on its PARENT's board and may only
   * update the items it owns (console/board.ts). Replies with the one-line progress ("ok 2/5, 1 blocked: b4 Tests (no fixture), open: b3 Write").
   */
  board(agentId: string, input: BoardInput): string {
    const target = this.boardTarget(agentId);
    if (!target) return SUBAGENT_DENIED;
    const res = applyBoard(this.agentById(target.ownerId)?.board ?? null, input, { actor: target.actor, agents: this.agentNames() });
    return this.storeBoard(target.ownerId, res, { ids: true });
  }

  /** The `milestones` alias: `set`, `completed`, `done` mapped onto the board; replies name the open items by title, as before. */
  milestones(agentId: string, input: MilestoneInput): string {
    if (this.isSubagent(agentId)) return SUBAGENT_DENIED;
    const res = applyMilestones(this.agentById(agentId)?.board ?? null, input, { agents: this.agentNames() });
    return this.storeBoard(agentId, res, { ids: false });
  }

  /** Whose board a call touches: the agent's own, or for a worker its parent's (as a worker that may only update what it owns). Null for a worker without a parent. */
  private boardTarget(agentId: string): { ownerId: string; actor?: { name: string; ownerOnly: boolean } } | null {
    const a = this.lite(agentId);
    if (!a) return { ownerId: agentId };
    if (a.spawnedBy == null) return { ownerId: agentId };
    if (!this.agents.hasAgent(a.spawnedBy)) return null;
    return { ownerId: a.spawnedBy, actor: { name: a.name, ownerOnly: true } };
  }

  private agentNames(): string[] {
    return this.lites().map((a) => a.name);
  }

  /** Persists a successful result, journals every item newly done ("Reached milestone 2 of 3: Write body"), and returns the reply line. */
  private storeBoard(ownerId: string, res: BoardResult, options: { ids: boolean }): string {
    if (!res.ok) return `error: ${res.error}`;
    this.agents.setBoard(ownerId, res.board);
    this.markTurn(ownerId, 'boardChanged');
    const total = boardCounts(res.board).total;
    for (const item of res.changed.done) this.journal.event(ownerId, 'milestone', `Reached milestone ${positionOf(res.board, item)} of ${total}: ${item.title}`);
    return `ok ${boardProgress(res.board, options)}`;
  }

  // ---- request ----

  /**
   * The `request` tool. A top-level agent asks the user (an inbox card) or, for a worker that reports to an orchestrator, that
   * orchestrator. A spawned worker (docs/autonomy-plan.md, T3) asks its parent, kind question or approval only: the parent reads
   * "[request from <name>] (<kind>) <title> - <detail>" and answers with `message`. The inbox is the fallback when the parent is gone.
   */
  request(agentId: string, input: { title?: unknown; detail?: unknown; kind?: unknown; options?: unknown }): string {
    const sender = this.mustAgent(agentId);
    this.turnAsked.add(agentId);
    const title = str(input.title)?.trim();
    if (!title) return 'error: title is required';
    const kinds: readonly RequestKind[] = this.isSubagent(agentId) ? WORKER_REQUEST_KINDS : REQUEST_KINDS;
    const kind = kinds.find((k) => k === input.kind);
    if (!kind) return `error: kind must be one of ${kinds.join(', ')}`;
    let options: string[] | null = null;
    if (input.options !== undefined && input.options !== null) {
      if (kind !== 'question') return 'error: options are only for kind question';
      const parsed = parseOptions(input.options);
      if (!parsed.ok) return `error: ${parsed.error}`;
      options = parsed.options;
    }
    let detail = str(input.detail)?.trim() ?? null;

    // A parent or orchestrator that has finished cannot take the request: it goes to the user's inbox instead.
    const route = routeRequest(sender, this.lites().filter((a) => !a.finished).map(routingOf));
    if (route.to !== 'user') {
      // A worker asking its own parent or orchestrator is family: the guard never refuses it (nothing to check, T1).
      const boss = route.to === 'parent' ? route.parent : route.orchestrator;
      // The recipient reads the choices as part of the request text.
      if (options) detail = `${detail ? `${detail}\n` : ''}Options: ${options.join(' / ')}`;
      try {
        this.agents.sendMessage(boss.id, formatRoutedRequest(sender.name, kind, clip(title, MAX_TITLE), detail ? clip(detail, MAX_DETAIL) : null), { automated: true });
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
      this.journal.message(sender.id, boss.id, `Request (${kind}): ${clip(title, MAX_TITLE)}${detail ? ` - ${detail}` : ''}`);
      this.journal.event(sender.id, 'request', `Asked ${boss.name}: ${title}`, boss.id);
      return `ok ${shortId()} sent to ${boss.name}`;
    }

    if (this.store.countPendingRequests(agentId) >= MAX_OPEN_REQUESTS) return 'error: too many open requests, wait for answers';

    const item: InboxItem = {
      id: shortId(),
      agentId,
      kind,
      title: clip(title, MAX_TITLE),
      detail: detail ? clip(detail, MAX_DETAIL) : null,
      tool: null,
      status: 'pending',
      comment: null,
      createdAt: this.iso(),
      resolvedAt: null,
      blocking: false,
      agentSays: null,
      longInput: false,
      deliveryFailed: false,
      options,
      answer: null,
    };
    this.store.insertInboxItem(item);
    this.emit(item);
    this.journal.event(agentId, 'request', `Asked you: ${title}`);
    return `ok ${item.id}`;
  }

  // ---- message ----

  message(agentId: string, input: { to?: unknown; text?: unknown }): string {
    if (this.isSubagent(agentId)) return SUBAGENT_DENIED;
    const sender = this.mustAgent(agentId);
    const text = str(input.text);
    if (!text) return 'error: text is required';
    if (typeof input.to !== 'string') return 'error: "to" is required';
    const list = this.routingAgents();
    const recipient = findRecipient(input.to, list);
    if (typeof recipient === 'string') return recipient;
    const denied = messageDenial(sender, recipient, this.agents.messagePolicy?.() ?? 'anyone', list);
    if (denied) return denied;
    // A parent's message to its own retired worker revives it (setting autoRevive); anyone else's message to a finished agent is refused.
    const finished = this.isFinished(recipient.id);
    const revive = finished && recipient.spawnedBy === sender.id && this.teamSettings().autoRevive && this.agents.reviveAgent !== undefined;
    if (finished && !revive) return `error: ${recipient.name} has finished`;
    const body = clip(text, MAX_MESSAGE);
    // The weekly cutoff refuses before the loop guard counts anything: nothing is delivered, so nothing is spent.
    const cutOff = this.agents.cutoffRefusal?.();
    if (cutOff) return cutOff;
    const verdict = this.guard.attempt(sender.id, recipient.id, { family: isFamily(sender, recipient) });
    if (!verdict.ok) return this.refuse(sender, recipient, body, verdict);
    if (revive) {
      try {
        this.agents.reviveAgent!(recipient.id, sender.name);
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const result = this.send(sender, recipient, body);
    return revive && result === 'ok' ? `ok (revived ${recipient.name})` : result;
  }

  private teamSettings(): TeamSettings {
    return this.agents.teamSettings?.() ?? TEAM_SETTINGS_ON;
  }

  /** The roster line for the parent, or '' when the reminders are off or it has no workers. */
  private rosterLine(parentId: string): string {
    return this.teamSettings().rosterReminders ? formatRoster(this.agents.teamOf?.(parentId) ?? []) : '';
  }

  /** Hands an agent's message to the recipient and logs it. Returns what the sender sees: 'ok' or a short error. */
  private send(sender: RoutingAgent, recipient: RoutingAgent, text: string): string {
    // A parent's follow-up to its own worker is a plain user message (more work on the same task); everything else carries the sender's name.
    const toWorker = recipient.spawnedBy === sender.id;
    const body = neutralizeResultText(text);
    try {
      this.agents.sendMessage(recipient.id, toWorker ? body : formatAgentMessage(sender.name, body), { automated: true });
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (toWorker) this.markTurn(sender.id, 'workersChanged');
    this.journal.message(sender.id, recipient.id, text);
    this.journal.event(sender.id, 'message_sent', `Messaged ${recipient.name}`, recipient.id);
    this.journal.event(recipient.id, 'message_received', `Message from ${sender.name}`, sender.id);
    return 'ok';
  }

  // ---- the self-driving loop: retries and nudges (docs/autonomy-plan.md, T1) ----

  /**
   * Runs the console's own timed work: delivers refused messages whose guard has lifted, tells a parent about a worker that has
   * been silent for 10 minutes, and tells an agent to decide a question the user has left unanswered for 10 minutes. The server
   * calls it every TICK_MS (`startTicking`); tests call it with a fake clock. Each nudge goes out at most once per cause per 10 minutes.
   */
  tick(): void {
    this.retryRefused();
    for (const n of silentWorkerNudges(this.agents.workersInTurn?.() ?? [], this.now())) this.nudge(n);
    for (const n of staleRequestNudges(this.store.listInboxItems({ status: 'pending' }), this.now())) this.nudge(n);
  }

  /** Starts the periodic `tick` (the real server). Idempotent. */
  startTicking(intervalMs: number = TICK_MS): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.log(`tick failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }, intervalMs);
    this.ticker.unref();
  }

  stopTicking(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  /** ConsoleHooks: a worker's turn ended and `text` went to its parent as the result. An empty report earns the parent a nudge. */
  onWorkerResult(workerId: string, parentId: string, text: string): void {
    this.markTurn(parentId, 'workersChanged');
    if (text.trim() !== '') return;
    const worker = this.routingAgents().find((a) => a.id === workerId);
    if (!worker) return;
    this.nudge(noReportNudge({ id: worker.id, name: worker.name, parentId }));
  }

  /**
   * The parent's turn ended with every worker idle, reported or retired, nothing open on its board and no question waiting: it is
   * told once per 10 minutes to retire the workers it no longer needs and finish (setting rosterReminders).
   */
  private nudgeIdleTeam(agentId: string, board: Board | null): void {
    if (!this.teamSettings().rosterReminders) return;
    if (this.openRequests(agentId).length > 0 || (this.agents.runningSubagents?.(agentId) ?? []).length > 0) return;
    const n = idleTeamNudge(agentId, this.agents.teamOf?.(agentId) ?? [], openItems(board).length);
    if (n) this.nudge(n);
  }

  // ---- guards on the orchestrator's own turns (settings stallRule and claimGuard; docs/next-steps/cycle2-structures.md row 7) ----

  private markTurn(agentId: string, what: keyof TurnChange): void {
    const now = this.turnNow.get(agentId) ?? { boardChanged: false, filesChanged: false, workersChanged: false };
    now[what] = true;
    this.turnNow.set(agentId, now);
  }

  /** ConsoleHooks: a top-level agent made a tool call. A Write or Edit counts as a file change for the stall rule. */
  onAgentToolCall(agentId: string, name: string, input: Record<string, unknown>): void {
    this.turnCalls.set(agentId, (this.turnCalls.get(agentId) ?? 0) + 1);
    if (writtenPath(name, input)) this.markTurn(agentId, 'filesChanged');
  }

  /**
   * ConsoleHooks: a top-level agent's turn ended; `text` is its final message, the chat the user sees. The turn goes into the agent's
   * last-two ring. stallRule: two turns that changed no board item, file or worker (a user message or a worker report counts as a change,
   * so waking up on input is not a stall) earn one STALL_NUDGE. claimGuard: a message that calls the work done while a worker is still
   * working earns one CLAIM_NUDGE. Both go through `nudge`, so each is sent at most once per 10 minutes (keys `stall|id` and `claim|id`).
   * finishNudge: a working turn of an agent with no workers that ends without `finish`, nothing open and no question, earns one FINISH_NUDGE (key `finish|id`).
   */
  onAgentTurnEnd(agentId: string, text: string): void {
    const summary = this.turnNow.get(agentId) ?? { boardChanged: false, filesChanged: false, workersChanged: false };
    this.turnNow.delete(agentId);
    const toolCalls = this.turnCalls.get(agentId) ?? 0;
    this.turnCalls.delete(agentId);
    const asked = this.turnAsked.delete(agentId);
    const quality = this.quality();
    if (!quality.stallRule && !quality.claimGuard && quality.finishNudge !== true) {
      this.turnRing.delete(agentId);
      return;
    }
    const agent = this.lite(agentId);
    if (!agent || agent.finished || agent.spawnedBy != null) return;
    const ring = [...(this.turnRing.get(agentId) ?? []), summary].slice(-2);
    this.turnRing.set(agentId, ring);
    if (quality.stallRule && stallCheck(ring)) {
      this.turnRing.set(agentId, []);
      this.nudge({ key: `stall|${agentId}`, to: agentId, text: STALL_NUDGE });
    }
    if (quality.claimGuard) {
      const name = claimCheck(text, (this.agents.teamOf?.(agentId) ?? []).map((e) => ({ name: e.name, status: e.state })));
      if (name) this.nudge({ key: `claim|${agentId}`, to: agentId, text: CLAIM_NUDGE(neutralizeResultText(name).replace(/\s+/g, ' ')) });
    }
    // A message that asks the user something gets a question card a moment later (chatQuestion, once the agent is idle): that turn is waiting, not unfinished.
    if (quality.finishNudge === true && !asked && detectChatQuestion(text) === null && unfinishedCheck({ toolCalls, text, teamSize: (this.agents.teamOf?.(agentId) ?? []).length, openRequests: this.openRequests(agentId).length })) {
      this.nudge({ key: `finish|${agentId}`, to: agentId, text: FINISH_NUDGE });
    }
  }

  /** Writes the `[console]` line unless the same cause was mentioned in the last 10 minutes or the agent is gone or finished. */
  private nudge(n: Nudge): void {
    if (!this.agents.hasAgent(n.to) || this.isFinished(n.to)) return;
    if (!this.nudges.allow(n.key, n.once)) return;
    if (!this.deliver(n.to, n.text)) return;
    this.log(`nudge (${n.key}) -> ${n.to}`);
    this.journal.event(n.to, 'message_received', `Console: ${n.text.replace(/^\[console\] /, '')}`);
  }

  /**
   * Each refused message is tried once more when its guard lifts (by time, or a loop block the user's message ended). Delivered:
   * the sender hears "[console] your message to X was delivered now". Refused again, or the recipient gone: the sender hears that
   * instead, and the message is dropped (it is the sender's call whether to send it again).
   */
  private retryRefused(): void {
    const due = this.retries.takeDue(this.now(), (m) => m.reason === 'loop' && !this.guard.isBlocked(m.from, m.to));
    if (due.length === 0) return;
    const list = this.routingAgents();
    for (const m of due) {
      const sender = list.find((a) => a.id === m.from);
      const recipient = list.find((a) => a.id === m.to);
      if (!sender) continue;
      if (!recipient || this.isFinished(recipient.id)) {
        this.deliver(sender.id, `[console] your waiting message to ${recipient?.name ?? 'that agent'} was not delivered: it has ${recipient ? 'finished' : 'been removed'}.`);
        continue;
      }
      const verdict = this.guard.attempt(sender.id, recipient.id, { family: isFamily(sender, recipient) });
      if (!verdict.ok) {
        this.log(`retry still refused (${verdict.reason}): ${sender.name} -> ${recipient.name}`);
        this.deliver(sender.id, `[console] your waiting message to ${recipient.name} was not delivered: still ${verdict.reason === 'loop' ? 'blocked' : 'rate limited'}. Send it again after ${formatClock(verdict.liftsAt)} if it still matters.`);
        continue;
      }
      const result = this.send(sender, recipient, m.text);
      if (result !== 'ok') {
        this.deliver(sender.id, `[console] your waiting message to ${recipient.name} was not delivered: ${result.replace(/^error: /, '')}`);
        continue;
      }
      this.log(`retry delivered: ${sender.name} -> ${recipient.name}`);
      this.deliver(sender.id, deliveredNowNote(recipient.name, m.text));
    }
  }

  // ---- spawn ----

  /**
   * The `spawn` tool: a top-level agent starts a worker on a full brief and goes on (or ends its turn); the worker's report arrives later and it can be sent follow-ups with `message`. Returns the one line the agent sees.
   * The manager does the work (name, config, first message); its short refusals ("6 subagents are already running") come back as text.
   */
  spawn(agentId: string, input: { name?: unknown; task?: unknown; model?: unknown; maxTurns?: unknown; goal?: unknown; owns?: unknown; given?: unknown; done?: unknown; check?: unknown; items?: unknown; kind?: unknown }): string | Promise<string> {
    this.mustAgent(agentId);
    if (this.isSubagent(agentId)) return 'error: subagents cannot spawn';
    const quality = this.quality();
    // The structured fields are always honoured (a malformed one is an error the parent sees); briefSchema only governs the typed report.
    const parsed = parseSpawnFields(input, true);
    if (!parsed.ok) return parsed.error;
    const { fields } = parsed;
    if (fields.kind === 'review' && !quality.reviewWorkers) return 'error: review workers are off (setting reviewWorkers): check the work yourself; this call started nobody';
    if (fields.kind === 'tests') {
      if (!quality.testWriter) return 'error: test writers are off (setting testWriter): spawn a build worker instead; this call started nobody';
      if (!fields.brief.owns) fields.brief.owns = [TEST_WRITER_OWNS];
    }
    // Setting reviewerRuns: a reviewer's brief always carries a Check line (its own, else the team's gate command, else the test writer's), and the helper is in the work folder.
    const reviewerRuns = fields.kind === 'review' && quality.reviewerRuns === true;
    const ownCheck = fields.brief.check ?? null;
    let reviewCheck: string | null = null;
    if (reviewerRuns) {
      reviewCheck = ownCheck ?? (quality.gateCommand.trim() || this.adoptedGate.get(agentId) || null);
      if (reviewCheck && !fields.brief.check) fields.brief.check = reviewCheck;
    }
    // Any structured field present: the fixed-layout brief is the task text, whatever the briefSchema setting (a free-text `task` follows as Notes).
    const structured = hasBriefFields(fields.brief);
    const task = (structured ? renderBrief(fields.brief, str(input.task)?.trim() ?? '') : str(input.task)?.trim()) ?? '';
    if (!task) return 'error: task is required';
    const model = input.model === undefined || input.model === null || input.model === '' ? DEFAULT_SPAWN_MODEL : input.model;
    if (typeof model !== 'string' || !Object.prototype.hasOwnProperty.call(SPAWN_MODELS, model)) return `error: model must be one of ${Object.keys(SPAWN_MODELS).join(', ')}`;
    // Setting workerModel: 'sonnet' or 'haiku' replaces the orchestrator's choice for build and tests workers (reviewers keep it).
    const forced = quality.workerModel === 'sonnet' || quality.workerModel === 'haiku' ? quality.workerModel : null;
    const workerModel: SpawnModel = forced !== null && fields.kind !== 'review' ? forced : (model as SpawnModel);
    const modelForced = workerModel !== model && model === input.model;
    if (!this.agents.spawnSubagent) return 'error: subagents are not available';
    const turns = input.maxTurns;
    if (turns !== undefined && turns !== null && (typeof turns !== 'number' || !Number.isInteger(turns) || turns < 1 || turns > SPAWN_MAX_TURNS_MAX)) {
      return `error: maxTurns must be a whole number from 1 to ${SPAWN_MAX_TURNS_MAX}`;
    }
    const cutOff = this.agents.cutoffRefusal?.();
    if (cutOff) return cutOff;
    const capped = this.capRefusal(agentId, quality);
    if (capped) return capped;
    const ctx: SpawnContext = { input, task, fields, model: workerModel, modelForced, turns: typeof turns === 'number' ? turns : undefined, ownCheck, reviewCheck, reviewerRuns, quality };
    // Settings redFirstCheck and repoDigest need a command run before the worker starts, so the reply waits for it (at most 60 s); otherwise the spawn is synchronous.
    const redFirst = quality.redFirstCheck === true && ownCheck !== null;
    const digest = quality.repoDigest === 'outline';
    if (!redFirst && !digest) return this.startWorker(agentId, ctx, null, '');
    const dir = this.workDir(agentId);
    return Promise.all([redFirst ? runGate(ownCheck, dir, { timeoutMs: START_CHECK_TIMEOUT_MS }) : null, digest ? this.outlines.get(dir) : '']).then(
      ([res, outline]) => this.startWorker(agentId, ctx, res, outline),
      (err: unknown) => `error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  /** Setting workerCap: the refusal when the caller already has that many live workers (working or reported, not retired or failed). */
  private capRefusal(agentId: string, quality: QualitySettings): string | null {
    const cap = quality.workerCap ?? 0;
    if (cap <= 0) return null;
    const live = this.agents.teamOf ? this.agents.teamOf(agentId).filter((e) => e.state === 'working' || e.state === 'reported').length : (this.agents.runningSubagents?.(agentId).length ?? 0);
    return workerCapRefusal(cap, live);
  }

  /** The second half of `spawn`: the check result (setting redFirstCheck) and the outline (repoDigest) are in; start the worker and build the reply. */
  private startWorker(agentId: string, ctx: SpawnContext, startRes: GateResult | null, outline: string): string {
    const { input, fields, quality } = ctx;
    // The run before the worker started may have taken a while: the cutoff and the cap are checked again.
    const cutOff = this.agents.cutoffRefusal?.();
    if (cutOff) return cutOff;
    const capped = this.capRefusal(agentId, quality);
    if (capped) return capped;
    try {
      // briefAttach: the user's request goes after the brief and the outline. briefLimit is checked on ctx.task (what the orchestrator wrote), not on this.
      const request = quality.briefAttach === true ? this.agents.lastUserRequest?.(agentId) : null;
      const attached = typeof request === 'string' && request.trim() !== '' ? REQUEST_HEADING + clip(request, MAX_ATTACHED_REQUEST) : '';
      const sub = this.agents.spawnSubagent!(agentId, { name: str(input.name)?.trim() ?? '', task: withOutline(clip(ctx.task, MAX_TASK), outline) + attached, model: ctx.model, ...(ctx.turns !== undefined ? { maxTurns: ctx.turns } : {}), ...(fields.brief.owns ? { owns: fields.brief.owns } : {}), ...(fields.kind !== 'build' ? { kind: fields.kind } : {}) });
      this.workers.set(sub.config.id, { check: ctx.ownCheck, kind: fields.kind, written: new Set(), verifiedBounced: false, gateBounced: false, denied: 0, reviewCheck: ctx.reviewCheck, reviewerRuns: ctx.reviewerRuns, done: fields.brief.done ?? [], evidenceBounced: false, delivered: false });
      // reviewerRuns: reviewers get the check helper; workerCheckHint: so do build workers.
      if (ctx.reviewerRuns || (quality.workerCheckHint === true && fields.kind === 'build')) {
        try {
          if (this.agents.installCheckHelper?.(agentId) === false) this.log(`could not write the check helper for ${sub.config.name}`);
        } catch (err) {
          this.log(`could not write the check helper for ${sub.config.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      let checkNote = '';
      if (startRes && ctx.ownCheck) {
        try {
          this.agents.noteStartCheck?.(sub.config.id, classifyStartCheck(startRes));
        } catch (err) {
          this.log(`could not record the start check of ${sub.config.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
        checkNote = startCheckNote(sub.config.name, ctx.ownCheck, startRes) ?? '';
      }
      const planNote = (ctx.modelForced ? ` (model: ${ctx.model}, set in Settings)` : '') + (this.agents.permissionMode() === 'plan' ? ' (workers run in Default mode; plan mode is for agents you talk to)' : '');
      const roster = this.rosterLine(agentId);
      const notes = [this.assignNote(agentId, sub.config.name, fields.items, quality), briefLimitNote(ctx.task.length, quality.briefLimit), checkNote].filter((n) => n !== '');
      return `Started ${sub.config.name}. Its result will arrive as a message "[result from ${sub.config.name}]".${planNote}${notes.map((n) => `\n${n}`).join('')}${roster === '' ? '' : `\n${roster}`}`;
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** boardAuto: the `items` of a spawn get the worker as owner and status doing, server-side. Returns the line for the spawn reply, or '' when nothing was asked. */
  private assignNote(parentId: string, worker: string, items: string[], quality: QualitySettings): string {
    if (!quality.boardAuto || items.length === 0) return '';
    const { board, assigned, skipped } = assignItems(this.agentById(parentId)?.board ?? null, items, worker);
    if (assigned.length > 0) this.agents.setBoard(parentId, board);
    return [assigned.length > 0 ? `items ${assigned.join(',')} assigned` : '', skipped.length > 0 ? `items ${skipped.join(',')} not open` : ''].filter((n) => n !== '').join('; ');
  }

  private quality(): QualitySettings {
    return this.agents.qualitySettings?.() ?? QUALITY_OFF;
  }

  // ---- worker reports (settings briefSchema and gate) ----

  /** ConsoleHooks: a worker made a tool call. Its Write/Edit paths are what its report's Files section is checked against. */
  onWorkerToolCall(workerId: string, name: string, input: Record<string, unknown>): void {
    const rec = this.workers.get(workerId);
    const written = rec ? writtenPath(name, input) : null;
    if (rec && written) rec.written.add(written);
  }

  /** ConsoleHooks: a failed tool call of a worker; the owns-guard hook's block message counts as one denied write. */
  onWorkerToolResult(workerId: string, ok: boolean, text: string): void {
    const rec = this.workers.get(workerId);
    if (rec && !ok && text.includes(DENIED_WRITE_MARK)) rec.denied++;
  }

  /**
   * ConsoleHooks: a worker's turn ended with `text`. Null: deliver it as it is (both settings off, or nothing to check). Otherwise
   * either one bounce back to the worker (no Verified section after writing files; a red gate), or the text the parent gets:
   * "For siblings" lines first, "claimed but not written: ..." and "gate: <cmd> exit N" appended. A promise when the gate has to run.
   */
  reviewWorkerReport(workerId: string, parentId: string, reported: string): ReportReview | Promise<ReportReview> | null {
    const rec = this.workers.get(workerId);
    const quality = this.quality();
    if (!rec || reported.trim() === '') return null;
    // Setting reviewerRuns: a PASS that shows no run in its Verified section is a FIX ("nothing was run").
    let text = reported;
    if (rec.kind === 'review' && rec.reviewerRuns) text = rewriteUnrunPass(reported, parseReport(reported).verified, rec.reviewCheck ?? null);
    const rewritten = text !== reported;
    const typed = quality.briefSchema;
    const check = quality.gate !== 'off' ? rec.check : null;
    // A test writer's `Check: <command>` line becomes the team's gate command when none is set (setting testWriter).
    let adoptNote: string | null = null;
    if (rec.kind === 'tests' && quality.testWriter && quality.gate !== 'off' && quality.gateCommand.trim() === '') {
      const cmd = reportCheckCommand(text);
      if (cmd) {
        this.adoptedGate.set(parentId, cmd);
        adoptNote = `gate command set: ${cmd}`;
      }
    }
    if (!typed && !check && rec.denied === 0 && !adoptNote && !rewritten) return null;
    const sections = typed ? parseReport(text) : null;
    // Setting doneEvidence: an Evidence block that is there stands in for a Verified section that is not.
    const evidence = typed && quality.doneEvidence === true ? parseEvidence(text) : null;
    if (sections && !rec.verifiedBounced && rec.written.size > 0 && verifiedIsEmpty(sections.verified) && (evidence === null || evidence.trim() === '')) {
      rec.verifiedBounced = true;
      return { bounce: VERIFIED_BOUNCE };
    }
    // Setting doneEvidence: the first report of a build worker must show evidence for every `done` bullet of its brief; one bounce.
    if (sections && quality.doneEvidence === true && rec.kind === 'build' && rec.done.length > 0 && !rec.delivered && !rec.evidenceBounced) {
      const missing = missingEvidence(evidence, rec.done);
      if (missing.length > 0) {
        rec.evidenceBounced = true;
        return { bounce: evidenceBounce(missing, rec.done) };
      }
    }
    const deliver = (gateNote: string | null): ReportReview => {
      rec.verifiedBounced = false;
      rec.gateBounced = false;
      rec.evidenceBounced = false;
      rec.delivered = true;
      const denied = rec.denied;
      rec.denied = 0;
      let out = text;
      if (sections) {
        out = siblingsFirst(text);
        const claimed = sections.files === null ? [] : parseFilesList(sections.files);
        const note = claimedNotWrittenNote(claimedNotOnDisk(claimed, this.workDir(workerId)));
        if (note) out += `\n${note}`;
      }
      if (denied > 0) out += `\ndenied writes: ${denied}`;
      if (adoptNote) out += `\n${adoptNote}`;
      return { text: gateNote ? `${out}\n${gateNote}` : out };
    };
    if (!check) return deliver(null);
    return runGate(check, this.workDir(workerId)).then((res): ReportReview => {
      if (gateFailed(res) && !rec.gateBounced) {
        rec.gateBounced = true;
        return { bounce: gateBounce(res.tail || (res.timedOut ? 'timed out' : `exit ${res.exitCode ?? 'n/a'}`)) };
      }
      const gateText = formatGate(check, res);
      this.lastGate.set(parentId, gateText);
      return deliver(gateText);
    });
  }

  private workDir(agentId: string): string {
    try {
      return this.agents.workingDir?.(agentId) ?? process.cwd();
    } catch {
      return process.cwd();
    }
  }

  /** The `team` tool: one line per worker, so an orchestrator can decide to wait or move on without being woken by pushes. */
  team(agentId: string): string;
  /** With `retire` the reply is a promise: the workers are on the shelf when it resolves. */
  team(agentId: string, input: { retire?: unknown; shapes?: unknown }): string | Promise<string>;
  team(agentId: string, input: { retire?: unknown; shapes?: unknown } = {}): string | Promise<string> {
    this.mustAgent(agentId);
    if (this.isSubagent(agentId)) return SUBAGENT_DENIED;
    if (input.shapes === true) return this.quality().teamShapes ? shapesText() : 'shapes are off (setting teamShapes)';
    const retire = input.retire;
    if (retire === undefined || retire === null || (Array.isArray(retire) && retire.length === 0)) return formatTeam(this.agents.teamOf?.(agentId) ?? []);
    if (!this.teamSettings().teamActions) return 'error: team actions are off in settings';
    if (!Array.isArray(retire) || retire.some((n) => typeof n !== 'string')) return 'error: retire must be a list of worker names';
    return this.retireByName(agentId, retire as string[]);
  }

  /**
   * `team { retire }`: each named worker of the caller is retired (its last report becomes its outcome). One line per problem:
   * a worker mid-turn is refused ("wait for its report or send it a message"), a retired one is already retired, an unknown name is unknown.
   */
  private async retireByName(agentId: string, names: string[]): Promise<string> {
    const workers = this.routingAgents().filter((a) => a.spawnedBy === agentId);
    const state = new Map((this.agents.teamOf?.(agentId) ?? []).map((e) => [e.name, e.state]));
    const retired: string[] = [];
    const problems: string[] = [];
    const jobs: Promise<void>[] = [];
    for (const raw of new Set(names.map((n) => n.trim()).filter((n) => n !== ''))) {
      const worker = workers.find((w) => w.name.toLowerCase() === raw.toLowerCase());
      if (!worker) problems.push(`error: no worker named ${raw}`);
      else if (state.get(worker.name) === 'retired') problems.push(`${worker.name} already retired`);
      else if (state.get(worker.name) === 'working') problems.push(`error: ${worker.name} is still working: wait for its report or send it a message`);
      else if (!this.agents.retireWorker) problems.push('error: workers cannot be retired here');
      else {
        jobs.push(
          this.agents.retireWorker(agentId, worker.id).then(
            () => void retired.push(worker.name),
            (err: unknown) => void problems.push(`error: ${err instanceof Error ? err.message : String(err)}`),
          ),
        );
      }
    }
    await Promise.all(jobs);
    if (retired.length === 0) return problems.join('\n') || 'error: name the workers to retire';
    const roster = this.rosterLine(agentId);
    return [`retired ${retired.join(', ')}`, ...problems, ...(roster === '' ? [] : [roster]), formatTeam(this.agents.teamOf?.(agentId) ?? [])].join('\n');
  }

  // ---- external agents ----

  /** GET /api/console/pending: what the console would have written to the agent's stdin, waiting up to `waitMs` when nothing is queued. */
  async pending(agentId: string, waitMs: number, aborted?: () => boolean): Promise<{ items: ExternalQueueItem[] }> {
    this.mustAgent(agentId);
    if (!this.agents.externalPending) throw badRequest('external agents are not available');
    return { items: await this.agents.externalPending(agentId, waitMs, aborted) };
  }

  /** POST /api/console/say: a chat message from the external agent, shown in its panel. */
  say(agentId: string, input: { text?: unknown }): string {
    this.mustAgent(agentId);
    const text = str(input.text)?.trim();
    if (!text) throw badRequest('text is required');
    if (!this.agents.externalSay) throw badRequest('external agents are not available');
    this.agents.externalSay(agentId, clip(text, MAX_SAY));
    return 'ok';
  }

  // ---- handoff note ----

  handoffNote(agentId: string, text: unknown): string {
    if (this.isSubagent(agentId)) return SUBAGENT_DENIED;
    this.mustAgent(agentId);
    const note = str(text);
    if (!note) return 'error: text is required';
    this.store.addHandoffNote(agentId, clip(note, MAX_NOTE), this.iso());
    this.journal.event(agentId, 'handoff', 'Wrote a handoff note');
    return 'ok';
  }

  // ---- finish ----

  /**
   * The agent says its whole task is done. The manager stops it after the current turn and fills in who it worked with,
   * how long it took and the tokens used. Returns the short reply the agent sees.
   */
  finish(agentId: string, input: { outcome?: unknown; decisions?: unknown }): string | Promise<string> {
    const first = this.tryFinish(agentId, input, { gate: false, evaluator: false });
    if (typeof first === 'string') return first;
    return this.finishSteps(agentId, input, first);
  }

  /** The asynchronous steps before a finish is accepted: the gate (setting gate 'report+finish'), then the evaluator (setting evaluator, first finish only). */
  private async finishSteps(agentId: string, input: { outcome?: unknown; decisions?: unknown }, first: FinishStep): Promise<string> {
    let step: FinishStep = first;
    const done = { gate: false, evaluator: false };
    if ('gateCommand' in step) {
      // The team's command runs first; a red result refuses this finish with its output (a guard catch).
      const cmd = step.gateCommand;
      const res = await runGate(cmd, this.workDir(agentId));
      const text = formatGate(cmd, res);
      this.lastGate.set(agentId, text);
      if (gateFailed(res)) return `error: you cannot finish yet: ${text}`;
      done.gate = true;
      const next = this.tryFinish(agentId, input, done);
      if (typeof next === 'string') return next;
      step = next;
    }
    if ('evaluate' in step) {
      // The first finish of this agent's life is the only one evaluated, whatever the verdict. Marked before the wait so a second call cannot start another.
      this.evaluated.add(agentId);
      let outcome: EvaluatorOutcome | null = null;
      try {
        outcome = (await this.agents.runEvaluator?.(agentId, { ...step.evaluate, board: this.agentById(agentId)?.board ?? null, gateOutput: this.lastGate.get(agentId) ?? null })) ?? null;
      } catch (err) {
        this.log(`evaluator failed for ${agentId}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (outcome && outcome.verdict === 'fail' && outcome.misses.length > 0) return evaluatorRefusal(outcome.misses);
      done.evaluator = true;
      const next = this.tryFinish(agentId, input, done);
      if (typeof next === 'string') return next;
    }
    return 'error: you cannot finish yet';
  }

  /** All of `finish`, except that it hands back `{ gateCommand }` instead of finishing when the gate still has to run (gateDone: it has). */
  private tryFinish(agentId: string, input: { outcome?: unknown; decisions?: unknown }, done: { gate: boolean; evaluator: boolean }): string | FinishStep {
    this.mustAgent(agentId);
    if (this.isSubagent(agentId)) return 'error: workers do not finish themselves: your parent retires you when it finishes';
    const outcome = str(input.outcome)?.trim();
    if (!outcome) return 'error: outcome is required';
    let decisions: string[] = [];
    if (input.decisions !== undefined) {
      if (!Array.isArray(input.decisions) || input.decisions.some((d) => typeof d !== 'string')) return 'error: decisions must be a list of strings';
      decisions = (input.decisions as string[]).map((d) => d.trim()).filter((d) => d !== '').slice(0, MAX_DECISIONS).map((d) => clip(d, MAX_DECISION));
    }
    if (this.isFinished(agentId)) return 'error: you have already finished';
    // The guard (docs/subagents-spec.md, "Finishing"): not while the agent's own plan or its subagents are still open.
    // Level 1 fix (docs/mcp-reliability-plan.md; round 4, docs/evals/round4-haiku-sonnet.md): 11 of the 15 refused first `finish`
    // calls involved only open milestones, and the refusal never changed anything (the agent just set completed: n and finished
    // again). So open milestones alone no longer block: calling `finish` closes them all. Questions and running subagents still do.
    const board = this.agentById(agentId)?.board ?? null;
    const openCount = openItems(board).length;
    // Questions the user never answered: once every one of them is older than STALE_QUESTION_MS they no longer hold the finish up; they are
    // skipped below and listed in the report as the agent's own decisions (a CLI agent in the same spot would sit idle for hours).
    const stale = this.staleQuestions(agentId);
    // Setting finishWaits (docs/evals/cycle2.md, open question 9): running workers alone are a wait, not an error. Nothing changes: the agent
    // stays alive, nothing is retired, the board is untouched, and the reply has no `error:` prefix, so it is not counted as a refused finish.
    if (this.quality().finishWaits) {
      const running = this.agents.runningSubagents?.(agentId) ?? [];
      if (running.length > 0 && this.openWork(agentId, true, stale.length > 0, true) === null) {
        return `waiting: ${running.length} worker${running.length === 1 ? '' : 's'} still running (${running.slice(0, 4).join(', ')}${running.length > 4 ? ', ...' : ''}); finish again when they report`;
      }
    }
    if (this.openWork(agentId, true, stale.length > 0) !== null) {
      // Full wording, milestones left untouched. Running workers get the roster line, so the refusal shows who is still out.
      const roster = (this.agents.runningSubagents?.(agentId) ?? []).length > 0 ? this.rosterLine(agentId) : '';
      return `error: you cannot finish yet: ${this.openWork(agentId, false, stale.length > 0)}${roster === '' ? '' : `\n${roster}`}`;
    }
    const quality = this.quality();
    const gateCommand = quality.gateCommand.trim() || this.adoptedGate.get(agentId) || '';
    if (!done.gate && quality.gate === 'report+finish' && gateCommand !== '') return { gateCommand };
    // Setting evaluator 'firstFinish': this finish would be accepted. The first time in the agent's life, the evaluator looks at the files first (finishSteps).
    if (!done.evaluator && quality.evaluator === 'firstFinish' && !this.evaluated.has(agentId) && this.agents.runEvaluator) {
      const decided = stale.map((q) => `Decided myself: ${clip(q.title.replace(/\s+/g, ' ').trim(), MAX_DECISION - 30)} (no answer)`);
      return { evaluate: { outcome: clip(outcome, MAX_OUTCOME), decisions: [...decisions, ...decided].slice(0, MAX_DECISIONS) } };
    }
    const decided = stale.map((q) => `Decided myself: ${clip(q.title.replace(/\s+/g, ' ').trim(), MAX_DECISION - 30)} (no answer)`);
    decisions = [...decisions, ...decided].slice(0, MAX_DECISIONS);
    try {
      this.agents.requestFinish?.(agentId, { outcome: clip(outcome, MAX_OUTCOME), decisions });
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.skipStale(stale);
    // Accepted: its idle workers (all of them, the guard above saw none mid-turn) go to the shelf with their last report.
    void this.agents.retireWorkers?.(agentId)?.catch((err) => this.log(`could not retire the workers of ${agentId}: ${err instanceof Error ? err.message : String(err)}`));
    this.expireChatCards(agentId);
    // Only after finish was accepted, so a refusal never changes the board. The closed items are marked `closedAtFinish` and journaled as such.
    if (openCount > 0) {
      const { board: closedBoard, closed } = closeOpenItems(board);
      this.agents.setBoard(agentId, closedBoard);
      const total = boardCounts(closedBoard).total;
      for (const item of closed) this.journal.event(agentId, 'milestone', `Milestone ${positionOf(closedBoard, item)} of ${total} closed at finish: ${item.title}`);
    }
    const marked = openCount === 0 ? '' : openCount === 1 ? 'Marked the last milestone done. ' : `Marked ${openCount} open milestones done. `;
    return `${marked}ok: you are finished. Reply with one short closing line.`;
  }

  // ---- permission prompts (the only blocking case) ----

  /** A tool call needs the user's answer: creates a blocking approval card and starts waiting. */
  approveStart(agentId: string, input: { tool_name?: unknown; input?: unknown }): { id: string } {
    this.mustAgent(agentId);
    this.sweepDecisions();
    const tool = str(input.tool_name) ?? 'a tool';
    const toolInput = typeof input.input === 'object' && input.input !== null && !Array.isArray(input.input) ? (input.input as Record<string, unknown>) : {};
    if (isBypass(this.agents.permissionMode()) || isConsoleTool(tool)) {
      // An agent still running on an older launch (made before the switch went to Bypass) asks anyway: nobody is
      // meant to be asked, so the answer is "allow" at once and no card is created. The console's own tools are never
      // asked about in any mode (Plan mode prompts for them despite --allowedTools).
      const id = shortId();
      const result: PermissionResult = { behavior: 'allow', updatedInput: toolInput };
      this.waiters.set(id, { agentId, input: toolInput, auto: true, result, decidedAt: this.now(), promise: Promise.resolve(result), settle: () => undefined });
      return { id };
    }
    const { title, agentSays, detail, long } = describeToolUse(tool, toolInput);
    const item: InboxItem = {
      id: shortId(),
      agentId,
      kind: 'approval',
      title,
      detail,
      tool: clip(tool, MAX_TITLE),
      status: 'pending',
      comment: null,
      createdAt: this.iso(),
      resolvedAt: null,
      blocking: true,
      agentSays,
      longInput: long,
      deliveryFailed: false,
    };
    const waiter = { agentId, input: toolInput } as Waiter;
    waiter.promise = new Promise<PermissionResult>((resolve) => {
      waiter.settle = (r) => {
        if (waiter.result === undefined) {
          waiter.result = r;
          waiter.decidedAt = this.now();
        }
        resolve(waiter.result);
      };
    });
    this.waiters.set(item.id, waiter);
    this.store.insertInboxItem(item);
    this.emit(item);
    return { id: item.id };
  }

  /**
   * Long poll: the answer, or `null` when it did not arrive within `waitMs` (the caller asks again). A decision is kept
   * under its approval id until the agent stops or DECISION_KEEP_MS pass, so a poll whose reply was lost and is retried
   * gets the same decision instead of a denial.
   */
  async approveWait(agentId: string, id: string, waitMs: number): Promise<PermissionResult | null> {
    this.sweepDecisions();
    const auto = this.waiters.get(id);
    if (auto?.auto && auto.agentId === agentId && auto.result) return auto.result;
    const item = this.store.getInboxItem(id);
    if (!item || item.agentId !== agentId || !item.blocking) throw notFound(`approval ${id}`);
    const waiter = this.waiters.get(id);
    if (!waiter) return { behavior: 'deny', message: 'The request expired before the user answered.' };
    if (waiter.result) return waiter.result;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, Math.min(waitMs, 60_000)));
    });
    try {
      return await Promise.race([waiter.promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- the user's side ----

  list(filter: { status?: InboxStatus } = {}): InboxItem[] {
    return this.store.listInboxItems(filter);
  }

  /** What a new websocket client gets: everything pending (or with a failed delivery) and the last handled items. */
  snapshot(): InboxItem[] {
    return this.store.inboxSnapshot(HELLO_RESOLVED_ITEMS);
  }

  /**
   * The user answers a card. A permission prompt wakes the waiting tool call (approve/deny); a request is delivered to
   * the agent as a normal message (accept/veto). Answering a request resets the loop guard for that agent, because the
   * user spoke to it. Answering a permission prompt does not: that is not a message to the agent.
   */
  resolve(id: string, decision: InboxDecision, comment: string | null, answerText?: string | null): InboxItem {
    const item = this.store.getInboxItem(id);
    if (!item) throw notFound(`inbox item ${id}`);
    if (item.kind === 'system') throw badRequest('notes cannot be answered');
    const allowed: InboxDecision[] = item.blocking ? ['approve', 'deny'] : ['accept', 'veto'];
    if (!allowed.includes(decision)) throw badRequest(`this item needs ${allowed.join(' or ')}, not ${decision}`);
    if (item.status !== 'pending') throw new ApiError(409, 'already_resolved', `this item is already ${item.status}`);
    // A question is answered with accept + the answer (an option or the user's own words); veto skips it.
    const answer = cleanAnswer(answerText);
    if (answer !== null && (item.kind !== 'question' || item.blocking || decision !== 'accept')) throw badRequest('an answer only goes with accepting a question');

    const note = comment?.trim() ? comment.trim().slice(0, MAX_DETAIL) : null;
    const status: InboxStatus = { accept: 'accepted', veto: 'vetoed', approve: 'approved', deny: 'denied' }[decision] as InboxStatus;
    if (!this.store.resolveInboxItem(id, status, note, this.iso(), answer)) throw new ApiError(409, 'already_resolved', 'this item was just answered');

    if (item.blocking) {
      const waiter = this.waiters.get(id);
      if (decision === 'approve') {
        waiter?.settle({ behavior: 'allow', updatedInput: waiter.input });
        // An allow carries no text, so a comment travels as a normal message.
        if (note) this.deliver(item.agentId, `[console] You approved ${(item.tool ?? 'the action').replace(/\s+/g, ' ')}. Comment: ${note}`);
      } else {
        waiter?.settle({ behavior: 'deny', message: note ? `The user denied this action. Comment: ${note}` : 'The user denied this action.' });
      }
      const updated = this.store.getInboxItem(id)!;
      this.emit(updated);
      return updated;
    }

    this.guard.noteUserMessage(item.agentId);
    this.forgetNotes(item.agentId);
    const delivered = this.deliver(item.agentId, this.outcomeText(item, decision === 'accept', answer, note));
    if (!delivered) this.store.setDeliveryFailed(id, true);
    const updated = this.store.getInboxItem(id)!;
    this.emit(updated);
    this.retryRefused(); // a loop block involving this agent just lifted
    return updated;
  }

  /** Tries again to hand an accepted or vetoed request's answer to the agent after a failed delivery. */
  retryDelivery(id: string): InboxItem {
    const item = this.store.getInboxItem(id);
    if (!item) throw notFound(`inbox item ${id}`);
    if (item.blocking || (item.status !== 'accepted' && item.status !== 'vetoed')) throw badRequest('only an answered request can be delivered again');
    if (!item.deliveryFailed) throw new ApiError(409, 'not_failed', 'this answer was already delivered');
    if (this.deliver(item.agentId, this.outcomeText(item, item.status === 'accepted', item.answer ?? null, item.comment))) {
      this.store.setDeliveryFailed(id, false);
    }
    const updated = this.store.getInboxItem(id)!;
    this.emit(updated);
    return updated;
  }

  /** ConsoleHooks: the manager saw the switch go to Bypass. */
  onBypassEnabled(): void {
    this.approveAllPending();
  }

  /**
   * The global switch just went to Bypass: every permission prompt still waiting is approved now, so the tool calls
   * blocked on them continue. Only blocking approvals are touched. Returns the items it approved.
   */
  approveAllPending(): InboxItem[] {
    const done: InboxItem[] = [];
    for (const item of pendingPermissionPrompts(this.store.listInboxItems({ status: 'pending' }))) {
      if (!this.store.resolveInboxItem(item.id, 'approved', AUTO_APPROVED_COMMENT, this.iso())) continue;
      const waiter = this.waiters.get(item.id);
      waiter?.settle({ behavior: 'allow', updatedInput: waiter.input });
      const updated = this.store.getInboxItem(item.id)!;
      this.emit(updated);
      done.push(updated);
    }
    if (done.length > 0) this.log(`Bypass switched on: auto-approved ${done.length} waiting permission prompt(s)`);
    return done;
  }

  /** A quiet, already-handled note in the inbox history (kind "system"): something the user may want to know, nothing to answer. */
  systemNote(agentId: string, title: string, detail: string): InboxItem {
    const item: InboxItem = {
      id: shortId(),
      agentId,
      kind: 'system',
      title: clip(title, MAX_TITLE),
      detail: clip(detail, MAX_DETAIL),
      tool: null,
      status: 'expired',
      comment: null,
      createdAt: this.iso(),
      resolvedAt: this.iso(),
      blocking: false,
      agentSays: null,
      longInput: false,
      deliveryFailed: false,
    };
    this.store.insertInboxItem(item);
    this.emit(item);
    return item;
  }

  /** The agent's process ended: whatever it was waiting for will never be read, and neither will answers already given. */
  onAgentStopped(agentId: string): void {
    for (const id of this.store.expirePendingBlocking(this.iso(), agentId)) {
      this.waiters.get(id)?.settle({ behavior: 'deny', message: 'The agent stopped before the user answered.' });
      const item = this.store.getInboxItem(id);
      if (item) this.emit(item);
    }
    for (const [id, w] of this.waiters) if (w.agentId === agentId) this.waiters.delete(id);
  }

  /** The user wrote to an agent directly in chat. */
  noteUserMessage(agentId: string): void {
    this.guard.noteUserMessage(agentId);
    this.forgetNotes(agentId);
    // A question card made from the agent's chat message is answered by the user simply writing back.
    for (const item of this.pendingChatCards(agentId)) {
      if (this.store.resolveInboxItem(item.id, 'accepted', null, this.iso(), REPLIED_IN_CHAT)) this.emit(this.store.getInboxItem(item.id)!);
    }
    this.retryRefused(); // a loop block involving this agent just lifted
  }

  /**
   * ConsoleHooks: a top-level agent's turn ended and nothing else is queued for it; `text` is its final message. When that message
   * asks the user something (detectChatQuestion) and the agent has no question or approval of its own waiting, a normal question
   * card is made from it (source 'chat'), so the question is in the inbox even though the agent only chatted. Returns the card.
   */
  onAgentIdle(agentId: string, text: string): InboxItem | null {
    const agent = this.lite(agentId);
    if (!agent || agent.finished || agent.spawnedBy != null) return null;
    this.nudgeIdleTeam(agentId, agent.board);
    if (this.openRequests(agentId).length > 0) return null;
    const q = detectChatQuestion(text);
    if (!q) return null;
    const item: InboxItem = {
      id: shortId(),
      agentId,
      kind: 'question',
      title: clip(q.title, MAX_TITLE),
      detail: q.detail ? clip(q.detail, MAX_DETAIL) : null,
      tool: null,
      status: 'pending',
      comment: null,
      createdAt: this.iso(),
      resolvedAt: null,
      blocking: false,
      agentSays: null,
      longInput: false,
      deliveryFailed: false,
      options: q.options,
      answer: null,
      source: 'chat',
    };
    this.store.insertInboxItem(item);
    this.emit(item);
    this.journal.event(agentId, 'request', `Asked you: ${item.title}`);
    return item;
  }

  // ---- internals ----

  /** Drops kept decisions older than DECISION_KEEP_MS. */
  private sweepDecisions(): void {
    const t = this.now();
    for (const [id, w] of this.waiters) if (w.decidedAt !== undefined && t - w.decidedAt > DECISION_KEEP_MS) this.waiters.delete(id);
  }

  /** After the user speaks to an agent, a new block involving it deserves a fresh note. */
  private forgetNotes(agentId: string): void {
    for (const key of [...this.noted.keys()]) if (key.split('|').slice(0, 2).includes(agentId)) this.noted.delete(key);
  }

  /**
   * A guard refused the message: it is queued for one retry when the guard lifts (a newer message to the same recipient replaces
   * it), one quiet note goes to the inbox history, and the sender is told why and when, so it does not resend.
   */
  private refuse(sender: RoutingAgent, recipient: RoutingAgent, text: string, verdict: Extract<GuardVerdict, { ok: false }>): string {
    const { reason, liftsAt } = verdict;
    const replaced = this.retries.put({ from: sender.id, to: recipient.id, text, reason, liftsAt });
    const key = `${sender.id}|${recipient.id}|${reason}`;
    const t = this.now();
    const last = this.noted.get(key);
    if (last === undefined || t - last > 5 * 60_000) {
      this.noted.set(key, t);
      const note = refusalNote(reason, sender.name, recipient.name, liftsAt);
      this.systemNote(sender.id, note.title, note.detail);
      this.log(`loop guard (${reason}): ${sender.name} -> ${recipient.name}, lifts ${formatClock(liftsAt)}`);
    }
    return refusalReply(reason, recipient.name, liftsAt, replaced);
  }

  /** Hands a console-written message to the agent. False when it could not be delivered. */
  private deliver(agentId: string, text: string): boolean {
    try {
      this.agents.sendMessage(agentId, text, { automated: true });
      return true;
    } catch (err) {
      this.log(`could not deliver to ${agentId}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  private emit(item: InboxItem): void {
    this.broadcast({ type: 'inbox.updated', item });
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private agentList(): AgentSummary[] {
    return this.agents.listAgents();
  }

  private lites(): AgentLite[] {
    return this.agents.agentLites?.() ?? this.agentList().map(liteOf);
  }

  private lite(id: string): AgentLite | undefined {
    return this.agents.agentLite ? this.agents.agentLite(id) : this.agentList().map(liteOf).find((a) => a.id === id);
  }

  private isSubagent(id: string): boolean {
    return this.lite(id)?.spawnedBy != null;
  }

  /** One short line saying what keeps the agent from finishing (open milestones, subagents not back yet), or null when nothing does. `ignoreMilestones`: the caller (finish) closes open milestones itself and only wants the other blockers. */
  private openWork(agentId: string, ignoreMilestones = false, ignoreQuestions = false, ignoreWorkers = false): string | null {
    const parts: string[] = [];
    const open = ignoreMilestones ? [] : openItems(this.agentById(agentId)?.board ?? null);
    if (open.length > 0) {
      const shown = open.slice(0, 3).map((i) => `"${clip(i.title, 40)}"`).join(', ');
      parts.push(`${open.length} milestone${open.length === 1 ? '' : 's'} still open (${shown}${open.length > 3 ? ', ...' : ''}): finish ${open.length === 1 ? 'it' : 'them'}, then mark ${open.length === 1 ? 'it' : 'them'} done on the board.`);
    }
    // A question the user has not answered: finishing would throw the answer away (chat-made cards resolve themselves, so they do not count).
    const asked = ignoreQuestions ? [] : this.openRequests(agentId).filter((i) => i.source !== 'chat');
    if (asked.length > 0) {
      parts.push(`${asked.length === 1 ? `your question "${clip(asked[0]!.title, 60)}" is` : `${asked.length} of your questions are`} still unanswered: end your turn and wait for the reply (after 10 min you may finish).`);
    }
    const running = ignoreWorkers ? [] : this.agents.runningSubagents?.(agentId) ?? [];
    if (running.length > 0) {
      parts.push(`${running.length} subagent${running.length === 1 ? ' is' : 's are'} still running (${running.slice(0, 4).join(', ')}${running.length > 4 ? ', ...' : ''}): end your turn and wait for ${running.length === 1 ? 'its result' : 'their results'}.`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }

  /** The agent's own questions and approvals still waiting for the user (the `request` tool and chat-made cards; not permission prompts or suggestions). */
  private openRequests(agentId: string): InboxItem[] {
    return this.store.listInboxItems({ status: 'pending', agentId }).filter((i) => !i.blocking && (i.kind === 'question' || i.kind === 'approval'));
  }

  /**
   * The agent's open questions and approvals (not chat-made cards) when there is at least one and every one of them has waited
   * STALE_QUESTION_MS or more; otherwise an empty list (one fresh question keeps all of them, they are answered together).
   */
  private staleQuestions(agentId: string): InboxItem[] {
    const asked = this.openRequests(agentId).filter((i) => i.source !== 'chat');
    const cutoff = this.now() - STALE_QUESTION_MS;
    return asked.length > 0 && asked.every((i) => Date.parse(i.createdAt) <= cutoff) ? [...asked].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt)) : [];
  }

  /**
   * Skips the questions the agent decided itself: the same state as the user's Skip (status vetoed, so the card moves to history and the
   * UI updates), with the note as its comment. Nothing is delivered to the agent: it is finishing, and "decide yourself" would be false.
   */
  private skipStale(items: InboxItem[]): void {
    for (const item of items) {
      if (this.store.resolveInboxItem(item.id, 'vetoed', DECIDED_BY_AGENT_NOTE, this.iso(), null)) this.emit(this.store.getInboxItem(item.id)!);
    }
  }

  private pendingChatCards(agentId: string): InboxItem[] {
    return this.openRequests(agentId).filter((i) => i.source === 'chat');
  }

  /** The agent finished: a question it only asked in chat has nobody left to answer it. */
  private expireChatCards(agentId: string): void {
    for (const item of this.pendingChatCards(agentId)) {
      if (this.store.resolveInboxItem(item.id, 'expired', null, this.iso())) this.emit(this.store.getInboxItem(item.id)!);
    }
  }

  /** What the agent is told when the user handles a card: a plain reply for a chat-made question, the `[console]` line otherwise. */
  private outcomeText(item: InboxItem, accepted: boolean, answer: string | null, comment: string | null): string {
    if (item.source !== 'chat') return formatRequestOutcome(item, accepted, answer, comment);
    const state = this.lite(item.agentId)?.state;
    return formatChatAnswer(item, accepted, answer, comment, state === 'working' || state === 'starting');
  }

  private isFinished(id: string): boolean {
    return this.lite(id)?.finished === true;
  }

  private agentById(id: string): { board: Board | null } | undefined {
    const a = this.lite(id);
    return a ? { board: a.board } : undefined;
  }

  private routingAgents(): RoutingAgent[] {
    return this.lites().map(routingOf);
  }

  private mustAgent(id: string): RoutingAgent {
    const a = this.lite(id);
    if (!a) throw notFound(`agent ${id}`);
    return routingOf(a);
  }
}
