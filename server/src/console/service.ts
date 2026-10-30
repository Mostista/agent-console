import crypto from 'node:crypto';
import {
  formatAgentMessage,
  formatRequestAnswer,
  formatRoutedRequest,
  type AgentSummary,
  type InboxDecision,
  type InboxItem,
  type InboxKind,
  type InboxStatus,
  type Milestones,
  type ServerMessage,
} from '@console/shared';
import { ApiError, badRequest, notFound } from '../errors.js';
import type { Store } from '../store.js';
import { LoopGuard } from './guard.js';
import { applyMilestones, milestoneProgress, type MilestoneInput } from './milestones.js';
import { findRecipient, messageDenial, routeRequest, type RoutingAgent } from './routing.js';

/** What the service needs from the agent manager. */
export interface ConsoleAgents {
  listAgents(): AgentSummary[];
  sendMessage(id: string, text: string): unknown;
  setMilestones(id: string, milestones: Milestones): void;
}

export interface ConsoleServiceOptions {
  store: Store;
  agents: ConsoleAgents;
  broadcast: (message: ServerMessage) => void;
  now?: () => number;
  log?: (message: string) => void;
  guard?: LoopGuard;
}

/** The answer to a permission prompt, in the JSON shape Claude Code expects from a permission prompt tool. */
export type PermissionResult = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string };

export const REQUEST_KINDS = ['approval', 'question', 'suggestion'] as const satisfies readonly InboxKind[];
export type RequestKind = (typeof REQUEST_KINDS)[number];

const MAX_TITLE = 200;
const MAX_DETAIL = 2000;
const MAX_NOTE = 20_000;
const MAX_MESSAGE = 8000;

interface Waiter {
  agentId: string;
  input: Record<string, unknown>;
  promise: Promise<PermissionResult>;
  settle: (r: PermissionResult) => void;
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const shortId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 10);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Title and detail for a permission prompt card: the command for Bash, the path for file tools, else the input as JSON. */
export function describeToolUse(tool: string, input: Record<string, unknown>): { title: string; detail: string | null } {
  const detail =
    str(input.command) ?? str(input.file_path) ?? str(input.path) ?? str(input.url) ?? str(input.pattern) ?? (Object.keys(input).length > 0 ? JSON.stringify(input) : null);
  const title = str(input.description) ?? `Wants to use ${tool}`;
  return { title: clip(title, MAX_TITLE), detail: detail === null ? null : clip(detail, MAX_DETAIL) };
}

/**
 * Everything behind the console-mcp tools: per-agent tokens, milestones, requests (to the user inbox or routed to an
 * orchestrator), agent-to-agent messages with the loop guard, handoff notes, and permission prompts (the only blocking case).
 * Each tool handler returns the short text the agent sees.
 */
export class ConsoleService {
  readonly guard: LoopGuard;
  private readonly store: Store;
  private readonly agents: ConsoleAgents;
  private readonly broadcast: (m: ServerMessage) => void;
  private readonly now: () => number;
  private readonly log: (m: string) => void;
  private readonly tokens = new Map<string, string>();
  private readonly waiters = new Map<string, Waiter>();
  /** Rate-limit notes already logged, so a runaway loop writes one note, not hundreds. */
  private readonly noted = new Map<string, number>();

  constructor(options: ConsoleServiceOptions) {
    this.store = options.store;
    this.agents = options.agents;
    this.broadcast = options.broadcast;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.guard = options.guard ?? new LoopGuard(this.now);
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

  /** True when `token` is the agent's token and the agent exists. Constant-time comparison. */
  authenticate(agentId: string | undefined, token: string | undefined): boolean {
    if (!agentId || !token) return false;
    const expected = this.tokens.get(agentId);
    if (!expected) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    return this.agentList().some((x) => x.config.id === agentId);
  }

  // ---- milestones ----

  milestones(agentId: string, input: MilestoneInput): string {
    const current = this.agentById(agentId)?.milestones ?? null;
    const res = applyMilestones(current, input);
    if (!res.ok) return `error: ${res.error}`;
    this.agents.setMilestones(agentId, res.milestones);
    return `ok ${milestoneProgress(res.milestones)}`;
  }

  // ---- request ----

  request(agentId: string, input: { title?: unknown; detail?: unknown; kind?: unknown }): string {
    const sender = this.mustAgent(agentId);
    const title = str(input.title)?.trim();
    if (!title) return 'error: title is required';
    const kind = REQUEST_KINDS.find((k) => k === input.kind);
    if (!kind) return `error: kind must be one of ${REQUEST_KINDS.join(', ')}`;
    const detail = str(input.detail)?.trim() ?? null;

    const route = routeRequest(sender, this.routingAgents());
    if (route.to === 'orchestrator') {
      const boss = route.orchestrator;
      const verdict = this.guard.attempt(sender.id, boss.id);
      if (!verdict.ok) return this.refuse(sender, boss, verdict.reason);
      this.agents.sendMessage(boss.id, formatRoutedRequest(sender.name, kind, clip(title, MAX_TITLE), detail ? clip(detail, MAX_DETAIL) : null));
      return `ok ${shortId()} sent to ${boss.name}`;
    }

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
    };
    this.store.insertInboxItem(item);
    this.emit(item);
    return `ok ${item.id}`;
  }

  // ---- message ----

  message(agentId: string, input: { to?: unknown; text?: unknown }): string {
    const sender = this.mustAgent(agentId);
    const text = str(input.text);
    if (!text) return 'error: text is required';
    if (typeof input.to !== 'string') return 'error: "to" is required';
    const list = this.routingAgents();
    const recipient = findRecipient(input.to, list);
    if (typeof recipient === 'string') return recipient;
    const denied = messageDenial(sender, recipient);
    if (denied) return denied;
    const verdict = this.guard.attempt(sender.id, recipient.id);
    if (!verdict.ok) return this.refuse(sender, recipient, verdict.reason);
    this.agents.sendMessage(recipient.id, formatAgentMessage(sender.name, clip(text, MAX_MESSAGE)));
    return 'ok';
  }

  // ---- handoff note ----

  handoffNote(agentId: string, text: unknown): string {
    this.mustAgent(agentId);
    const note = str(text);
    if (!note) return 'error: text is required';
    this.store.addHandoffNote(agentId, clip(note, MAX_NOTE), this.iso());
    return 'ok';
  }

  // ---- permission prompts (the only blocking case) ----

  /** A tool call needs the user's answer: creates a blocking approval card and starts waiting. */
  approveStart(agentId: string, input: { tool_name?: unknown; input?: unknown }): { id: string } {
    this.mustAgent(agentId);
    const tool = str(input.tool_name) ?? 'a tool';
    const toolInput = typeof input.input === 'object' && input.input !== null && !Array.isArray(input.input) ? (input.input as Record<string, unknown>) : {};
    const { title, detail } = describeToolUse(tool, toolInput);
    const item: InboxItem = {
      id: shortId(),
      agentId,
      kind: 'approval',
      title,
      detail,
      tool,
      status: 'pending',
      comment: null,
      createdAt: this.iso(),
      resolvedAt: null,
      blocking: true,
    };
    let settle!: (r: PermissionResult) => void;
    const promise = new Promise<PermissionResult>((resolve) => {
      settle = resolve;
    });
    this.waiters.set(item.id, { agentId, input: toolInput, promise, settle });
    this.store.insertInboxItem(item);
    this.emit(item);
    return { id: item.id };
  }

  /** Long poll: the answer, or `null` when it did not arrive within `waitMs` (the caller asks again). */
  async approveWait(agentId: string, id: string, waitMs: number): Promise<PermissionResult | null> {
    const item = this.store.getInboxItem(id);
    if (!item || item.agentId !== agentId || !item.blocking) throw notFound(`approval ${id}`);
    const waiter = this.waiters.get(id);
    if (!waiter) return { behavior: 'deny', message: 'The request expired before the user answered.' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, Math.min(waitMs, 60_000)));
    });
    try {
      const result = await Promise.race([waiter.promise, timeout]);
      // Answered: the caller has it now. (The waiter stays until then, so an answer that lands between two polls is not lost.)
      if (result !== null) this.waiters.delete(id);
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- the user's side ----

  list(filter: { status?: InboxStatus } = {}): InboxItem[] {
    return this.store.listInboxItems(filter);
  }

  /**
   * The user answers a card. A permission prompt wakes the waiting tool call (approve/deny); a request is delivered to
   * the agent as a normal message (accept/veto). The user speaking also resets the loop guard for that agent.
   */
  resolve(id: string, decision: InboxDecision, comment: string | null): InboxItem {
    const item = this.store.getInboxItem(id);
    if (!item) throw notFound(`inbox item ${id}`);
    if (item.kind === 'system') throw badRequest('notes cannot be answered');
    const allowed: InboxDecision[] = item.blocking ? ['approve', 'deny'] : ['accept', 'veto'];
    if (!allowed.includes(decision)) throw badRequest(`this item needs ${allowed.join(' or ')}, not ${decision}`);
    if (item.status !== 'pending') throw new ApiError(409, 'already_resolved', `this item is already ${item.status}`);

    const note = comment?.trim() ? comment.trim().slice(0, MAX_DETAIL) : null;
    const status: InboxStatus = { accept: 'accepted', veto: 'vetoed', approve: 'approved', deny: 'denied' }[decision] as InboxStatus;
    if (!this.store.resolveInboxItem(id, status, note, this.iso())) throw new ApiError(409, 'already_resolved', 'this item was just answered');
    const updated = this.store.getInboxItem(id)!;
    this.emit(updated);
    this.guard.noteUserMessage(item.agentId);

    if (item.blocking) {
      const waiter = this.waiters.get(id);
      if (decision === 'approve') {
        waiter?.settle({ behavior: 'allow', updatedInput: waiter.input });
        // An allow carries no text, so a comment travels as a normal message.
        if (note) this.deliver(item.agentId, `[console] You approved ${item.tool ?? 'the action'}. Comment: ${note}`);
      } else {
        waiter?.settle({ behavior: 'deny', message: note ? `The user denied this action. Comment: ${note}` : 'The user denied this action.' });
      }
    } else {
      this.deliver(item.agentId, formatRequestAnswer(item.title, decision === 'accept', note));
    }
    return updated;
  }

  /** The agent's process ended: whatever it was waiting for will never be read. */
  onAgentStopped(agentId: string): void {
    // The process is gone, so nobody will collect answers that were already given either.
    for (const [id, w] of this.waiters) if (w.agentId === agentId && this.store.getInboxItem(id)?.status !== 'pending') this.waiters.delete(id);
    for (const id of this.store.expirePendingBlocking(this.iso(), agentId)) {
      this.waiters.get(id)?.settle({ behavior: 'deny', message: 'The agent stopped before the user answered.' });
      this.waiters.delete(id);
      const item = this.store.getInboxItem(id);
      if (item) this.emit(item);
    }
  }

  /** The user wrote to an agent directly. */
  noteUserMessage(agentId: string): void {
    this.guard.noteUserMessage(agentId);
  }

  // ---- internals ----

  /** Returns "rate limited" to the sender and leaves one quiet note in the inbox history. */
  private refuse(sender: RoutingAgent, recipient: RoutingAgent, reason: 'rate' | 'loop'): string {
    const key = `${sender.id}|${recipient.id}|${reason}`;
    const t = this.now();
    const last = this.noted.get(key);
    if (last === undefined || t - last > 5 * 60_000) {
      this.noted.set(key, t);
      const item: InboxItem = {
        id: shortId(),
        agentId: sender.id,
        kind: 'system',
        title: reason === 'rate' ? `Messages from ${sender.name} were rate limited` : `${sender.name} and ${recipient.name} were going back and forth`,
        detail:
          reason === 'rate'
            ? `${sender.name} tried to send more than 6 messages in 5 minutes (last one to ${recipient.name}). It was told "rate limited".`
            : `${sender.name} and ${recipient.name} exchanged 3 round trips without you saying anything. The next message was blocked until you write to either of them.`,
        tool: null,
        status: 'expired',
        comment: null,
        createdAt: this.iso(),
        resolvedAt: this.iso(),
        blocking: false,
      };
      this.store.insertInboxItem(item);
      this.emit(item);
      this.log(`loop guard (${reason}): ${sender.name} -> ${recipient.name}`);
    }
    return 'rate limited';
  }

  private deliver(agentId: string, text: string): void {
    try {
      this.agents.sendMessage(agentId, text);
    } catch (err) {
      this.log(`could not deliver to ${agentId}: ${err instanceof Error ? err.message : String(err)}`);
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

  private agentById(id: string): { milestones: Milestones | null } | undefined {
    const a = this.agentList().find((x) => x.config.id === id);
    return a ? { milestones: a.status.milestones } : undefined;
  }

  private routingAgents(): RoutingAgent[] {
    return this.agentList().map((a) => ({ id: a.config.id, name: a.config.name, role: a.config.role, reportsTo: a.config.reportsTo }));
  }

  private mustAgent(id: string): RoutingAgent {
    const a = this.routingAgents().find((x) => x.id === id);
    if (!a) throw notFound(`agent ${id}`);
    return a;
  }
}
