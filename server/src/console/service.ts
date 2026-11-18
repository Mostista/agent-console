import crypto from 'node:crypto';
import {
  displayLongInput,
  REPLIED_IN_CHAT,
  formatAgentMessage,
  formatRoutedRequest,
  type AgentSummary,
  type InboxDecision,
  type InboxItem,
  type InboxKind,
  type InboxStatus,
  type Board,
  boardCounts,
  type MessagePolicy,
  type PageCheck,
  type PermissionMode,
  type ServerMessage,
} from '@console/shared';
import type { PageCheckResult } from './page-check.js';
import {
  formatRoster,
  formatTeam,
  neutralizeResultText,
  parseReport,
  parseSpawnFields,
  verifiedIsEmpty,
  writtenPath,
  type TeamEntry,
} from '../agent/subagent.js';
import { detectChatQuestion } from './chat-question.js';
import { cleanAnswer, formatChatAnswer, formatRequestOutcome, parseOptions } from './question.js';
import { ApiError, badRequest, notFound } from '../errors.js';
import { clip } from '../text.js';
import { Journal } from '../journal.js';
import type { Store } from '../store.js';
import { LoopGuard, type GuardVerdict } from './guard.js';
import { AUTO_APPROVED_COMMENT, isBypass, isConsoleTool, pendingPermissionPrompts } from './bypass.js';
import { applyBoard, assignItems, boardProgress, closeOpenItems, openItems, positionOf, type BoardInput, type BoardResult } from './board.js';
import {
  ASKING_WAIT_MS,
  FINISH_NUDGE,
  NudgeLog,
  askingNudge,
  unfinishedCheck,
  formatClock,
  idleTeamNudge,
  noReportNudge,
  refusalNote,
  refusalReply,
  staleRequestNudges,
  type Nudge,
} from './nudges.js';
import { findRecipient, isFamily, messageDenial, routeRequest, type RoutingAgent } from './routing.js';
import { RUNNING_TEAM_STATES } from '../agent/work-state.js';

/**
 * How a message reaches an agent: who it is from. `user`: the user in the agent's chat (or the user's plain answer to a chat-made
 * question card); `parent`: a parent's task or follow-up to its own worker; `agent`: any other agent; `console`: the console itself.
 */
export interface DeliveryOptions {
  origin: 'user' | 'parent' | 'agent' | 'console';
  fromId?: string | null;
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

/** A worker waiting for its parent's answer to the question it asked with `request`. */
export interface AskingWorker {
  id: string;
  name: string;
  parentId: string;
  /** The question's title (null for a mark made before titles were kept). */
  title: string | null;
  /** When it asked (ms). */
  since: number;
  /** The parent is mid-turn (it may still answer in that turn). */
  parentMidTurn: boolean;
}

/** What the service needs from the agent manager. */
export interface ConsoleAgents {
  /** Cheap reads of the runtime map (no summaries built). */
  agentLite(id: string): AgentLite | undefined;
  agentLites(): AgentLite[];
  hasAgent(id: string): boolean;
  sendMessage(id: string, text: string, options: DeliveryOptions): unknown;
  setBoard(id: string, board: Board): void;
  /** The global permission switch as it is now. */
  permissionMode(): PermissionMode;
  /** Who agents may message. */
  messagePolicy(): MessagePolicy;
  /** The agent called `finish`: its turn ends, then it is stopped and moved to the shelf. Throws when it already finished. */
  requestFinish(id: string, input: { outcome: string; decisions: string[]; checks?: PageCheck[]; pagesNotChecked?: number }): void;
  /** The changed pages (the agent's and its team's since it last finished, still on disk) the console opens at `finish`, and how many more there are. */
  pagesForFinish(id: string): { pages: Array<{ path: string; label: string }>; notChecked: number };
  /** Creates a worker of `parentId` (owning `owns`) and sends it its task. Throws an ApiError with a short message when it cannot. */
  spawnSubagent(parentId: string, input: { name: string; task: string; owns: string[] }): AgentSummary;
  /** Names of the agent's workers that keep it from finishing: every unfinished one that owes it a result (asking ones included). */
  runningSubagents(parentId: string): string[];
  /** A worker asked its parent the question `title`: it owes its result until the parent's (or the user's) next message (team state `asking`). */
  markAskedParent(id: string, title: string): void;
  /** Workers waiting for their parent's answer to a question (only `parentId`'s when given). */
  askingWorkers(parentId?: string): AskingWorker[];
  /** How many stored messages wait for the agent (not taken up by its process yet). */
  queuedFor(id: string): number;
  /** The agent's workers with their state, reports, tokens and seconds in the current turn (the `team` tool). */
  teamOf(parentId: string): TeamEntry[];
  /** Why a just-spawned worker's task did not start at once ("it starts when a worker slot is free (6 working, cap 6)"), or null. */
  spawnWait(id: string): string | null;
  /** The manager's timed work (stalls, idle workers, report batches, the usage limit, retries), run from the console's tick. */
  tick(now: number): void;
  /** The agent finished: retires the workers it spawned that owe it nothing (stops them, shelves them with their last report). Resolves with their names. */
  retireWorkers(parentId: string): Promise<string[]>;
  /** The parent retires one of its own workers (the `team` tool's `retire`); resolves once it is on the shelf, rejects with a short ApiError. */
  retireWorker(parentId: string, childId: string): Promise<void>;
  /** Back from the shelf, journaled as revived by `by` (a parent's `message` to its retired worker). Throws when it has not finished. */
  revive(id: string, by?: string): unknown;
  /** The user's own messages to the agent since it last finished (not the console's or another agent's), joined; null when there are none. */
  lastUserRequest(id: string): string | null;
}

/** The text of the owns-guard hook's block message (hooks/owns-guard-hook.mjs); a failed tool result containing it is a denied write. */
const DENIED_WRITE_MARK = 'is owned by another worker';

/** What the console remembers about one worker for the check on its reports. */
interface WorkerRecord {
  /** Paths of the worker's Write/Edit tool calls, as the tool reported them. */
  written: Set<string>;
  /** One bounce per report for a missing Verified section; reset when a report is delivered. */
  verifiedBounced: boolean;
  /** Writes the owns-guard hook denied since the last delivered report. */
  denied: number;
}

/** What the console decides about a worker's report before the parent sees it: send the worker back once, or deliver this text. */
export type ReportReview = { bounce: string } | { text: string };

/** What `spawn` answers, once, when the caller's team has members that were never given a task. Nobody is started. */
export const idleMembersReply = (names: readonly string[]): string =>
  `not started: your team already has ${names.join(', ')} with no task yet. Give this work to ${names.length === 1 ? 'it' : 'one of them'} with message, or call spawn again to start a new worker as well.`;

export const VERIFIED_BOUNCE = '[console] your report has no Verified section: run your check and report again';
/** The refusal of `spawn` and `team` for a top-level agent whose role is not orchestrator. */
export const NOT_ORCHESTRATOR = 'error: only an orchestrator can spawn workers';

const errorsWord = (n: number): string => `${n} error${n === 1 ? '' : 's'}`;

/** What the agent reads when the console opened its changed pages at `finish` and found errors: the finish is refused once. */
export function pageRefusal(bad: ReadonlyArray<Pick<PageCheck, 'label' | 'errors' | 'found'>>): string {
  const tail = 'Get this fixed and call finish again. A second finish goes through and shows the user these errors on your report.';
  const list = (p: Pick<PageCheck, 'errors' | 'found'>) => [...p.errors.map((e) => `- ${e}`), ...(p.found > p.errors.length ? [`- and ${p.found - p.errors.length} more`] : [])];
  if (bad.length === 1) {
    const page = bad[0]!;
    return [`error: you cannot finish yet: the console opened ${page.label} itself and found ${errorsWord(page.found)}:`, ...list(page), tail].join('\n');
  }
  return [
    `error: you cannot finish yet: the console opened ${bad.length} pages itself and found errors:`,
    ...bad.flatMap((p) => [`${p.label}: ${errorsWord(p.found)}`, ...list(p)]),
    tail,
  ].join('\n');
}

function routingOf(a: AgentLite): RoutingAgent {
  return { id: a.id, name: a.name, role: a.role, reportsTo: a.reportsTo, spawnedBy: a.spawnedBy };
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
  /** Opens one changed page headless at `finish` (the real one: runPageCheck with the check helper). Never rejects. */
  checkPage: (file: string) => Promise<PageCheckResult>;
}

/** The answer to a permission prompt, in the JSON shape Claude Code expects from a permission prompt tool. */
export type PermissionResult = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string };

export const REQUEST_KINDS = ['approval', 'question', 'suggestion'] as const satisfies readonly InboxKind[];
export type RequestKind = (typeof REQUEST_KINDS)[number];
/** The kinds a spawned worker may ask its parent: a decision it needs, never a suggestion. */
export const WORKER_REQUEST_KINDS = ['question', 'approval'] as const satisfies readonly RequestKind[];

const MAX_TITLE = 200;
const MAX_DETAIL = 2000;
const MAX_AGENT_SAYS = 400;
const MAX_NOTE = 20_000;
const MAX_MESSAGE = 8000;
const MAX_OUTCOME = 1500;
/** Longest `task` a worker is started with. */
const MAX_TASK = 20_000;
/** The heading before the user's request appended to every worker's task, and the most of the request that is kept. */
export const REQUEST_HEADING = "\n\nThe user's request, word for word (your brief above says which part of it is yours):\n";
const MAX_ATTACHED_REQUEST = 6000;
/** Reply to a worker that somehow calls a console tool other than `request` and `board`: it has none. */
const SUBAGENT_DENIED = 'error: workers have no console tools';
const MAX_DECISION = 300;
const MAX_DECISIONS = 8;
/** Open (unanswered) `request`s one agent may have in the user's inbox. */
export const MAX_OPEN_REQUESTS = 5;
/** Handled items the websocket hello replays besides the pending ones. */
export const HELLO_RESOLVED_ITEMS = 50;
/** How long a given answer to a permission prompt is kept, so a retried long-poll gets the same decision. */
export const DECISION_KEEP_MS = 10 * 60_000;
/** How often the server runs `tick` (the manager's timed work, stale-question nudges). */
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

/** Questions of an agent that wants to finish and has been waiting this long for the user are decided by the agent itself. */
export const STALE_QUESTION_MS = 10 * 60_000;
/** The note on a question the agent decided itself at `finish`. */
export const DECIDED_BY_AGENT_NOTE = 'decided by the agent (no answer after 10 min)';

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
 * Everything behind the console-mcp tools: per-agent tokens, the board, requests (to the user inbox or routed to an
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
  private readonly nudges: NudgeLog;
  private readonly workers = new Map<string, WorkerRecord>();
  /** Idle team members (made by the user, never given a task) an orchestrator was already pointed at, by orchestrator id. In memory: after a restart it is told once more. */
  private readonly idleTold = new Map<string, Set<string>>();
  /** Tool calls of the turn in progress, per top-level agent (the finish nudge). */
  private readonly turnCalls = new Map<string, number>();
  /** Top-level agents whose turn in progress started a background command: its end is not "unfinished", the command reports later. */
  private readonly turnBackground = new Set<string>();
  /** Top-level agents that called `request` in the turn in progress: such a turn waits for the user, even when the answer is already in. */
  private readonly turnAsked = new Set<string>();
  private readonly checkPage: (file: string) => Promise<PageCheckResult>;
  /** Agents whose `finish` is running the page check now: a second call waits for the first one's reply. */
  private readonly checking = new Set<string>();
  /** When an agent's `finish` was last refused for page errors. The refusal is spent once: see refusedForPages. In memory. */
  private readonly pageRefused = new Map<string, string>();
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(options: ConsoleServiceOptions) {
    this.store = options.store;
    this.agents = options.agents;
    this.checkPage = options.checkPage;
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

  // ---- board ----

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

  /** Persists a successful result, journals every item newly done ("Done 2 of 3: Write body"), and returns the reply line. */
  private storeBoard(ownerId: string, res: BoardResult, options: { ids: boolean }): string {
    if (!res.ok) return `error: ${res.error}`;
    this.agents.setBoard(ownerId, res.board);
    const total = boardCounts(res.board).total;
    for (const item of res.changed.done) this.journal.event(ownerId, 'milestone', `Done ${positionOf(res.board, item)} of ${total}: ${item.title}`);
    return `ok ${boardProgress(res.board, options)}`;
  }

  // ---- request ----

  /**
   * The `request` tool. A top-level agent asks the user (an inbox card) or, for a worker that reports to an orchestrator, that
   * orchestrator. A spawned worker asks its parent, kind question or approval only: the parent reads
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
      // A worker asking its own parent or orchestrator is family: the guard never refuses it (nothing to check).
      const boss = route.to === 'parent' ? route.parent : route.orchestrator;
      // The recipient reads the choices as part of the request text.
      if (options) detail = `${detail ? `${detail}\n` : ''}Options: ${options.join(' / ')}`;
      try {
        this.agents.sendMessage(boss.id, formatRoutedRequest(sender.name, kind, clip(title, MAX_TITLE), detail ? clip(detail, MAX_DETAIL) : null), { origin: 'agent', fromId: sender.id });
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
      // A worker that asked its parent still owes its result: the parent's `finish` waits for the answer and the report after it.
      if (route.to === 'parent') this.agents.markAskedParent(sender.id, clip(title, MAX_TITLE));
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
    const denied = messageDenial(sender, recipient, this.agents.messagePolicy(), list);
    if (denied) return denied;
    // A parent's message to its own retired worker revives it; anyone else's message to a finished agent is refused.
    const finished = this.isFinished(recipient.id);
    const revive = finished && recipient.spawnedBy === sender.id;
    if (finished && !revive) return `error: ${recipient.name} has finished`;
    const body = clip(text, MAX_MESSAGE);
    const verdict = this.guard.attempt(sender.id, recipient.id, { family: isFamily(sender, recipient) });
    if (!verdict.ok) return this.refuse(sender, recipient, verdict);
    if (revive) {
      try {
        this.agents.revive(recipient.id, sender.name);
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const result = this.send(sender, recipient, body);
    return revive && result === 'ok' ? `ok (revived ${recipient.name})` : result;
  }

  /** The roster line for the parent, or '' when it has no workers. */
  private rosterLine(parentId: string): string {
    return formatRoster(this.agents.teamOf(parentId));
  }

  /** Hands an agent's message to the recipient and logs it. Returns what the sender sees: 'ok' or a short error. */
  private send(sender: RoutingAgent, recipient: RoutingAgent, text: string): string {
    // A parent's follow-up to its own worker is a plain user message (more work on the same task); everything else carries the sender's name.
    const toWorker = recipient.spawnedBy === sender.id;
    const body = neutralizeResultText(text);
    try {
      this.agents.sendMessage(recipient.id, toWorker ? body : formatAgentMessage(sender.name, body), { origin: toWorker ? 'parent' : 'agent', fromId: sender.id });
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.journal.message(sender.id, recipient.id, text);
    this.journal.event(sender.id, 'message_sent', `Messaged ${recipient.name}`, recipient.id);
    this.journal.event(recipient.id, 'message_received', `Message from ${sender.name}`, sender.id);
    return 'ok';
  }

  // ---- the self-driving loop: nudges ----

  /**
   * The one entry point of the timed work: the manager's (stalls, idle workers, due report batches, the usage limit, retries of
   * interrupted turns), then the console's own: an agent told to decide a question the user has left unanswered for 10 minutes (once
   * per question, recorded in the store so a restart does not send it again). The server calls it every TICK_MS (`startTicking`);
   * tests call it with a fake clock.
   */
  tick(): void {
    const now = this.now();
    this.agents.tick(now);
    for (const n of staleRequestNudges(this.store.listInboxItems({ status: 'pending' }), now)) {
      if (n.itemId === undefined || this.store.nudgedAt(n.itemId) !== null) continue;
      if (this.nudge(n)) this.store.setNudgedAt(n.itemId, this.iso());
    }
    // A worker's question its parent left unanswered (the parent ended its turn before the question arrived, or ignored it).
    for (const w of this.agents.askingWorkers()) {
      if (!w.parentMidTurn && now - w.since >= ASKING_WAIT_MS) this.nudge(askingNudge(w));
    }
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
    if (text.trim() !== '') return;
    const worker = this.routingAgents().find((a) => a.id === workerId);
    if (!worker) return;
    this.nudge(noReportNudge({ id: worker.id, name: worker.name, parentId }));
  }

  /**
   * The parent's turn ended with every worker idle, reported or retired, nothing open on its board and no question waiting: it is
   * told once per 10 minutes to check the result and finish, or give a worker more work.
   */
  private nudgeIdleTeam(agentId: string, board: Board | null): void {
    if (this.openRequests(agentId).length > 0 || this.agents.runningSubagents(agentId).length > 0) return;
    const n = idleTeamNudge(agentId, this.agents.teamOf(agentId), openItems(board).length);
    if (n) this.nudge(n);
  }

  // ---- the finish nudge on the agent's own turns ----

  /** ConsoleHooks: a top-level agent made a tool call; the calls of a turn are counted, and a background command is remembered. */
  onAgentToolCall(agentId: string, name: string, input: Record<string, unknown>): void {
    this.turnCalls.set(agentId, (this.turnCalls.get(agentId) ?? 0) + 1);
    if (name === 'Bash' && input.run_in_background === true) this.turnBackground.add(agentId);
  }

  /**
   * ConsoleHooks: a top-level agent's turn ended; `text` is its final message, the chat the user sees. A working turn of an agent with no
   * workers that ends without `finish`, nothing open and no question, earns one FINISH_NUDGE (key `finish|id`, so at most once per 10 minutes).
   * A turn that started a background command is waiting for it, not unfinished: no nudge. A worker still waiting for this agent's
   * answer to its question earns one line each (key `asking|<worker>`), unless more messages wait for the agent (its next turn ends again).
   */
  onAgentTurnEnd(agentId: string, text: string): void {
    const toolCalls = this.turnCalls.get(agentId) ?? 0;
    this.turnCalls.delete(agentId);
    const asked = this.turnAsked.delete(agentId);
    const background = this.turnBackground.delete(agentId);
    const agent = this.lite(agentId);
    if (!agent || agent.finished || agent.spawnedBy != null) return;
    if (this.agents.queuedFor(agentId) === 0) for (const w of this.agents.askingWorkers(agentId)) this.nudge(askingNudge(w));
    if (background) return;
    // A message that asks the user something gets a question card a moment later (chatQuestion, once the agent is idle): that turn is waiting, not unfinished.
    if (!asked && detectChatQuestion(text) === null && unfinishedCheck({ toolCalls, text, teamSize: this.agents.teamOf(agentId).length, openRequests: this.openRequests(agentId).length })) {
      this.nudge({ key: `finish|${agentId}`, to: agentId, text: FINISH_NUDGE });
    }
  }

  /**
   * Writes the `[console]` line unless the same cause was mentioned in the last 10 minutes or the agent is gone or finished. True when
   * it was delivered.
   */
  private nudge(n: Nudge): boolean {
    if (!this.agents.hasAgent(n.to) || this.isFinished(n.to)) return false;
    if (!this.nudges.allow(n.key)) return false;
    if (!this.deliver(n.to, n.text)) return false;
    this.log(`nudge (${n.key}) -> ${n.to}`);
    this.journal.event(n.to, 'message_received', `Console: ${n.text.replace(/^\[console\] /, '')}`);
    return true;
  }

  // ---- spawn ----

  /**
   * The `spawn` tool: an orchestrator starts a worker on a brief and goes on (or ends its turn); the worker's report arrives later and it
   * can be sent follow-ups with `message`. Returns the one line the agent sees. The manager does the work (name, config, first message);
   * its short refusals ("the user paused you; end your turn") come back as text.
   */
  spawn(agentId: string, input: { name?: unknown; task?: unknown; owns?: unknown; items?: unknown }): string {
    const agent = this.lite(agentId);
    this.mustAgent(agentId);
    if (this.isSubagent(agentId)) return 'error: workers cannot spawn';
    if (agent?.role !== 'orchestrator') return NOT_ORCHESTRATOR;
    const task = str(input.task)?.trim() ?? '';
    if (!task) return 'error: task is required';
    const parsed = parseSpawnFields(input);
    if (!parsed.ok) return parsed.error;
    const { fields } = parsed;
    const idle = this.untoldIdleMembers(agentId);
    if (idle.length > 0) return idleMembersReply(idle);
    try {
      // The user's request goes after the brief, so the orchestrator writes only what is specific to the worker.
      const request = this.agents.lastUserRequest(agentId);
      const attached = typeof request === 'string' && request.trim() !== '' ? REQUEST_HEADING + clip(request, MAX_ATTACHED_REQUEST) : '';
      const sub = this.agents.spawnSubagent(agentId, { name: str(input.name)?.trim() ?? '', task: clip(task, MAX_TASK) + attached, owns: fields.brief.owns });
      this.workers.set(sub.config.id, { written: new Set(), verifiedBounced: false, denied: 0 });
      const planNote = this.agents.permissionMode() === 'plan' ? ' (workers run in Default mode; plan mode is for agents you talk to)' : '';
      const roster = this.rosterLine(agentId);
      const notes = [this.assignNote(agentId, sub.config.name, fields.items)].filter((n) => n !== '');
      // Stored, not started at once: no worker slot is free, or a usage limit is in force.
      const wait = this.agents.spawnWait(sub.config.id);
      const head = wait === null ? `Started ${sub.config.name}.` : `Queued ${sub.config.name}: ${wait}.`;
      return `${head} Its result will arrive as a message "[result from ${sub.config.name}]".${planNote}${notes.map((n) => `\n${n}`).join('')}${roster === '' ? '' : `\n${roster}`}`;
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /**
   * Team members that have never been given a task and that this orchestrator has not been pointed at yet. They are marked as told:
   * the first `spawn` after a member joins answers with their names instead of starting anyone, the next one goes through.
   * Without this an orchestrator spawns new workers next to a member the user made for it, and the member sits unused.
   */
  private untoldIdleMembers(agentId: string): string[] {
    const told = this.idleTold.get(agentId) ?? new Set<string>();
    const fresh = this.agents.teamOf(agentId).filter((e) => e.state === 'idle' && !told.has(e.name)).map((e) => e.name);
    for (const name of fresh) told.add(name);
    if (fresh.length > 0) this.idleTold.set(agentId, told);
    return fresh;
  }

  /** The `items` of a spawn get the worker as owner and status doing, server-side. Returns the line for the spawn reply, or '' when nothing was asked. */
  private assignNote(parentId: string, worker: string, items: string[]): string {
    if (items.length === 0) return '';
    const { board, assigned, skipped } = assignItems(this.agentById(parentId)?.board ?? null, items, worker);
    if (assigned.length > 0) this.agents.setBoard(parentId, board);
    return [assigned.length > 0 ? `items ${assigned.join(',')} assigned` : '', skipped.length > 0 ? `items ${skipped.join(',')} not open` : ''].filter((n) => n !== '').join('; ');
  }

  // ---- worker reports ----

  /** ConsoleHooks: a worker made a tool call. A worker that wrote a file must show a Verified section in its report. */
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
   * ConsoleHooks: a worker's turn ended with `text`. Null: deliver it as it is (no record of the worker, or nothing reported). A worker
   * that wrote a file and reports no Verified section is sent back once (VERIFIED_BOUNCE); otherwise the parent gets the text, with
   * "denied writes: N" appended when the owns guard refused any of its writes.
   */
  reviewWorkerReport(workerId: string, _parentId: string, reported: string): ReportReview | null {
    const rec = this.workers.get(workerId);
    if (!rec || reported.trim() === '') return null;
    if (!rec.verifiedBounced && rec.written.size > 0 && verifiedIsEmpty(parseReport(reported).verified)) {
      rec.verifiedBounced = true;
      return { bounce: VERIFIED_BOUNCE };
    }
    rec.verifiedBounced = false;
    const denied = rec.denied;
    rec.denied = 0;
    return { text: denied > 0 ? `${reported}\ndenied writes: ${denied}` : reported };
  }

  /** The `team` tool: one line per worker, so an orchestrator can decide to wait or move on without being woken by pushes. */
  team(agentId: string): string;
  /** With `retire` the reply is a promise: the workers are on the shelf when it resolves. */
  team(agentId: string, input: { retire?: unknown }): string | Promise<string>;
  team(agentId: string, input: { retire?: unknown } = {}): string | Promise<string> {
    const agent = this.lite(agentId);
    this.mustAgent(agentId);
    if (this.isSubagent(agentId)) return SUBAGENT_DENIED;
    if (agent?.role !== 'orchestrator') return NOT_ORCHESTRATOR;
    const retire = input.retire;
    if (retire === undefined || retire === null || (Array.isArray(retire) && retire.length === 0)) return formatTeam(this.agents.teamOf(agentId));
    if (!Array.isArray(retire) || retire.some((n) => typeof n !== 'string')) return 'error: retire must be a list of worker names';
    return this.retireByName(agentId, retire as string[]);
  }

  /**
   * `team { retire }`: each named worker of the caller is retired (its last report becomes its outcome). One line per problem:
   * a worker mid-turn is refused ("wait for its report or send it a message"), a retired one is already retired, an unknown name is unknown.
   */
  private async retireByName(agentId: string, names: string[]): Promise<string> {
    const workers = this.routingAgents().filter((a) => a.spawnedBy === agentId);
    const state = new Map(this.agents.teamOf(agentId).map((e) => [e.name, e.state]));
    const retired: string[] = [];
    const problems: string[] = [];
    const jobs: Promise<void>[] = [];
    for (const raw of new Set(names.map((n) => n.trim()).filter((n) => n !== ''))) {
      const worker = workers.find((w) => w.name.toLowerCase() === raw.toLowerCase());
      if (!worker) problems.push(`error: no worker named ${raw}`);
      else if (state.get(worker.name) === 'retired') problems.push(`${worker.name} already retired`);
      else if (RUNNING_TEAM_STATES.has(state.get(worker.name) ?? 'idle')) problems.push(`error: ${worker.name} is still working: wait for its report or send it a message`);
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
    return [`retired ${retired.join(', ')}`, ...problems, ...(roster === '' ? [] : [roster]), formatTeam(this.agents.teamOf(agentId))].join('\n');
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
   * The agent says its whole task is done: refused with a short reason, or accepted. Once accepted the manager stops it after the
   * current turn and fills in who it worked with, how long it took and the tokens used. Returns the short reply the agent sees.
   */
  async finish(agentId: string, input: { outcome?: unknown; decisions?: unknown }): Promise<string> {
    // A dry run first: every refusal and the "waiting:" reply come back before any page is opened, and nothing changes.
    const early = this.finishNow(agentId, input, null);
    if (early !== null) return early;
    if (this.checking.has(agentId)) return 'error: your finish is already being checked: wait for its reply';
    this.checking.add(agentId);
    let checks: PageCheck[];
    let notChecked: number;
    try {
      const { pages, notChecked: n } = this.agents.pagesForFinish(agentId);
      notChecked = n;
      checks = await Promise.all(pages.map(async (p) => ({ path: p.path, label: p.label, ...(await this.checkPage(p.path)) })));
    } finally {
      this.checking.delete(agentId);
    }
    // A page with errors refuses the finish once; whatever the next finish finds goes on the report. A page that could not be checked never refuses.
    const bad = checks.filter((c) => !c.ok && c.mode !== 'none');
    if (bad.length > 0 && !this.refusedForPages(agentId)) {
      this.pageRefused.set(agentId, this.iso());
      this.journal.event(agentId, 'error', `Page check: ${bad.map((c) => `${c.label} has ${errorsWord(c.found)}`).join(', ')}; finish refused once`);
      return pageRefusal(bad);
    }
    // Validated again: things may have changed while the pages were open.
    const reply = this.finishNow(agentId, input, { checks, pagesNotChecked: notChecked })!;
    if (!reply.startsWith('error:') && !reply.startsWith('waiting:')) this.pageRefused.delete(agentId);
    return reply;
  }

  /** True when this agent's finish was already refused for page errors since it last finished (by itself, or marked by the user). */
  private refusedForPages(agentId: string): boolean {
    const at = this.pageRefused.get(agentId);
    if (at === undefined) return false;
    const finishedAt = this.store.lastTimelineAt(agentId, 'finished');
    return finishedAt === null || finishedAt < at;
  }

  /**
   * The body of `finish`. With `accept` null it is a dry run: the refusal or "waiting:" reply, or null where the finish would be
   * accepted, and nothing changed. With `accept` it finishes and passes the page checks on to the report.
   */
  private finishNow(agentId: string, input: { outcome?: unknown; decisions?: unknown }, accept: { checks: PageCheck[]; pagesNotChecked: number } | null): string | null {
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
    // Not while messages for it wait unread (reports or the user's words that arrived during this turn): finishing would drop them.
    const unread = this.agents.queuedFor(agentId);
    if (unread > 0) {
      return `error: you cannot finish yet: ${unread} message${unread === 1 ? '' : 's'} arrived for you during this turn: end your turn, read them, then finish.`;
    }
    // Not while the agent's questions or workers are still open. Open board items alone do not block: refusing for them never changed
    // anything (the agent just marked them done and finished again), so calling `finish` closes them all.
    const board = this.agentById(agentId)?.board ?? null;
    const openCount = openItems(board).length;
    // Questions the user never answered: once every one of them is older than STALE_QUESTION_MS they no longer hold the finish up; they are
    // skipped below and listed in the report as the agent's own decisions (a CLI agent in the same spot would sit idle for hours).
    const stale = this.staleQuestions(agentId);
    // Running workers alone are a wait, not an error. Nothing changes: the agent stays alive, nothing is retired, the board is untouched,
    // and the reply has no `error:` prefix, so it is not counted as a refused finish.
    // A worker that asked a question waits for the parent's answer: that is the parent's move, so it is a refusal, not a wait.
    const running = this.runningWorkers(agentId);
    if (running.length > 0 && this.openWork(agentId, true, stale.length > 0, true) === null) {
      const roster = this.rosterLine(agentId);
      return `waiting: ${running.length} worker${running.length === 1 ? '' : 's'} still running (${running.slice(0, 4).join(', ')}${running.length > 4 ? ', ...' : ''}). End your turn now: the result arrives as a message, then call finish.${roster === '' ? '' : `\n${roster}`}`;
    }
    if (this.openWork(agentId, true, stale.length > 0) !== null) {
      // Full wording, board left untouched. Workers still out get the roster line, so the refusal shows who they are.
      const roster = running.length > 0 || this.askingWorkers(agentId).length > 0 ? this.rosterLine(agentId) : '';
      return `error: you cannot finish yet: ${this.openWork(agentId, false, stale.length > 0)}${roster === '' ? '' : `\n${roster}`}`;
    }
    const decided = stale.map((q) => `Decided myself: ${clip(q.title.replace(/\s+/g, ' ').trim(), MAX_DECISION - 30)} (no answer)`);
    decisions = [...decisions, ...decided].slice(0, MAX_DECISIONS);
    if (accept === null) return null;
    try {
      this.agents.requestFinish(agentId, { outcome: clip(outcome, MAX_OUTCOME), decisions, checks: accept.checks, pagesNotChecked: accept.pagesNotChecked });
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.skipStale(stale);
    // Accepted: its idle workers (all of them, the guard above saw none mid-turn) go to the shelf with their last report.
    void this.agents.retireWorkers(agentId).catch((err) => this.log(`could not retire the workers of ${agentId}: ${err instanceof Error ? err.message : String(err)}`));
    this.expireChatCards(agentId);
    // Only after finish was accepted, so a refusal never changes the board. The closed items are marked `closedAtFinish` and journaled as such.
    if (openCount > 0) {
      const { board: closedBoard, closed } = closeOpenItems(board);
      this.agents.setBoard(agentId, closedBoard);
      const total = boardCounts(closedBoard).total;
      for (const item of closed) this.journal.event(agentId, 'milestone', `Closed at finish, ${positionOf(closedBoard, item)} of ${total}: ${item.title}`);
    }
    const marked = openCount === 0 ? '' : `Marked ${openCount} open board item${openCount === 1 ? '' : 's'} done. `;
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
    // The user's plain answer to a chat-made question card is the user speaking; every other outcome is a console line.
    const delivered = this.deliver(item.agentId, this.outcomeText(item, decision === 'accept', answer, note), item.source === 'chat' ? 'user' : 'console');
    if (!delivered) this.store.setDeliveryFailed(id, true);
    const updated = this.store.getInboxItem(id)!;
    this.emit(updated);
    return updated;
  }

  /** Tries again to hand an accepted or vetoed request's answer to the agent after a failed delivery. */
  retryDelivery(id: string): InboxItem {
    const item = this.store.getInboxItem(id);
    if (!item) throw notFound(`inbox item ${id}`);
    if (item.blocking || (item.status !== 'accepted' && item.status !== 'vetoed')) throw badRequest('only an answered request can be delivered again');
    if (!item.deliveryFailed) throw new ApiError(409, 'not_failed', 'this answer was already delivered');
    if (this.deliver(item.agentId, this.outcomeText(item, item.status === 'accepted', item.answer ?? null, item.comment), item.source === 'chat' ? 'user' : 'console')) {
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
   * A guard refused the message: it is dropped, one quiet note goes to the inbox history, and the sender is told why and when it may
   * send it again.
   */
  private refuse(sender: RoutingAgent, recipient: RoutingAgent, verdict: Extract<GuardVerdict, { ok: false }>): string {
    const { reason, liftsAt } = verdict;
    const key = `${sender.id}|${recipient.id}|${reason}`;
    const t = this.now();
    const last = this.noted.get(key);
    if (last === undefined || t - last > 5 * 60_000) {
      this.noted.set(key, t);
      const note = refusalNote(reason, sender.name, recipient.name, liftsAt);
      this.systemNote(sender.id, note.title, note.detail);
      this.log(`loop guard (${reason}): ${sender.name} -> ${recipient.name}, lifts ${formatClock(liftsAt)}`);
    }
    return refusalReply(reason, recipient.name, liftsAt);
  }

  /** Hands a console-written message to the agent. False when it could not be delivered. */
  private deliver(agentId: string, text: string, origin: DeliveryOptions['origin'] = 'console'): boolean {
    try {
      this.agents.sendMessage(agentId, text, { origin });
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

  private lites(): AgentLite[] {
    return this.agents.agentLites();
  }

  private lite(id: string): AgentLite | undefined {
    return this.agents.agentLite(id);
  }

  private isSubagent(id: string): boolean {
    return this.lite(id)?.spawnedBy != null;
  }

  /** One short line saying what keeps the agent from finishing (open board items, workers not back yet), or null when nothing does. `ignoreBoard`: the caller (finish) closes open board items itself and only wants the other blockers. */
  private openWork(agentId: string, ignoreBoard = false, ignoreQuestions = false, ignoreWorkers = false): string | null {
    const parts: string[] = [];
    const open = ignoreBoard ? [] : openItems(this.agentById(agentId)?.board ?? null);
    if (open.length > 0) {
      const shown = open.slice(0, 3).map((i) => `"${clip(i.title, 40)}"`).join(', ');
      parts.push(`${open.length} board item${open.length === 1 ? '' : 's'} still open (${shown}${open.length > 3 ? ', ...' : ''}): finish ${open.length === 1 ? 'it' : 'them'}, then mark ${open.length === 1 ? 'it' : 'them'} done on the board.`);
    }
    // A question the user has not answered: finishing would throw the answer away (chat-made cards resolve themselves, so they do not count).
    const asked = ignoreQuestions ? [] : this.openRequests(agentId).filter((i) => i.source !== 'chat');
    if (asked.length > 0) {
      parts.push(`${asked.length === 1 ? `your question "${clip(asked[0]!.title, 60)}" is` : `${asked.length} of your questions are`} still unanswered: end your turn and wait for the reply (after 10 min you may finish).`);
    }
    // A worker waiting for the answer to its question: the parent must answer, so this blocks even where running workers do not.
    for (const name of this.askingWorkers(agentId)) parts.push(`${name} is waiting for your answer to its question: answer it with message.`);
    const running = ignoreWorkers ? [] : this.runningWorkers(agentId);
    if (running.length > 0) {
      parts.push(`${running.length} worker${running.length === 1 ? ' is' : 's are'} still working (${running.slice(0, 4).join(', ')}${running.length > 4 ? ', ...' : ''}): end your turn and wait for ${running.length === 1 ? 'its result' : 'their results'}.`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  }

  /** The agent's workers in the `asking` state (waiting for its answer to their question). */
  private askingWorkers(agentId: string): string[] {
    return this.agents.teamOf(agentId).filter((e) => e.state === 'asking').map((e) => e.name);
  }

  /** The agent's workers that keep it from finishing and wait for nothing from it (runningSubagents without the asking ones). */
  private runningWorkers(agentId: string): string[] {
    const asking = new Set(this.askingWorkers(agentId));
    return this.agents.runningSubagents(agentId).filter((n) => !asking.has(n));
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
