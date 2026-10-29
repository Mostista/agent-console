import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentConfig,
  AgentState,
  AgentStatus,
  AgentSummary,
  CreateAgentRequest,
  NewTranscriptItem,
  ServerMessage,
  Settings,
  TranscriptItem,
  UpdateAgentRequest,
  UpdateAgentResponse,
  UpdateSettingsRequest,
  UsageSummary,
  UsageWindows,
} from '@console/shared';
import { badRequest, notFound } from '../errors.js';
import type { SessionRow, Store } from '../store.js';
import { buildHookSettings, buildLaunch, type Launch } from './launch.js';
import type { ParseOutput } from './parser.js';
import { AgentProcess, type ProcessExit, type ProcessStatus } from './process.js';

export const DEFAULT_HANDOFF_THRESHOLD = 100_000;
export const DEFAULT_MAX_CONCURRENT = 4;

/** Placeholder role prompts; phases 3 and 5 replace them with the console protocol. */
const ROLE_DEFAULTS: Record<AgentConfig['role'], { model: string; sprite: string; systemPrompt: string }> = {
  orchestrator: {
    model: 'claude-opus-5-5',
    sprite: 'wizard',
    systemPrompt:
      'You are the orchestrator of a small team of coding agents. You talk to the user, break their goals into tasks, and keep answers short.',
  },
  governor: { model: 'claude-haiku-5-5', sprite: 'sage', systemPrompt: '' },
  worker: { model: 'claude-sonnet-5-5', sprite: 'knight', systemPrompt: '' },
};

/** Config fields that only take effect when a new process starts. */
const LAUNCH_FIELDS = ['model', 'effort', 'mode', 'systemPrompt'] as const;

export interface ManagerOptions {
  store: Store;
  dataDir: string;
  claudeExe: string;
  /** Arguments placed before the CLI flags (tests run a fake CLI through node). */
  exePrefixArgs?: readonly string[];
  readGuardHook: string;
  /** Valid sprite ids (assets/sprites.json). */
  sprites: readonly string[];
  broadcast: (message: ServerMessage) => void;
  partialMessages?: boolean;
  /** Grace period between closing stdin and killing the process. */
  stopGraceMs?: number;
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
}

interface PendingMessage {
  agentId: string;
  text: string;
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
 * Config changes (model, effort, mode, role prompt) apply on the NEXT process start: a running process keeps
 * the flags it was launched with so its prompt cache stays valid. Handoffs (phase 6) are what restart
 * processes on purpose. Name, sprite and handoff threshold take effect immediately.
 */
export class AgentManager {
  private readonly runtimes = new Map<string, Runtime>();
  private pending: PendingMessage[] = [];
  private readonly store: Store;
  private readonly opts: ManagerOptions;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private windows: UsageWindows = { fiveHour: null, sevenDay: null, updatedAt: null };

  constructor(options: ManagerOptions) {
    this.opts = options;
    this.store = options.store;
    this.now = options.now ?? Date.now;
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
    fs.mkdirSync(this.getSettings().workspaceDir, { recursive: true });
  }

  // ---- settings ----

  getSettings(): Settings {
    const permission = this.store.getSetting('permissionMode');
    const workspace = this.store.getSetting('workspaceDir');
    const max = Number(this.store.getSetting('maxConcurrentAgents'));
    return {
      permissionMode: (permission as Settings['permissionMode'] | undefined) ?? 'bypassPermissions',
      workspaceDir: workspace ?? path.join(this.opts.dataDir, 'workspace'),
      maxConcurrentAgents: Number.isInteger(max) && max > 0 ? max : DEFAULT_MAX_CONCURRENT,
    };
  }

  /** Applies to processes started afterwards; running processes keep their launch flags. A raised cap drains the queue now. */
  updateSettings(patch: UpdateSettingsRequest): Settings {
    if (patch.workspaceDir !== undefined) fs.mkdirSync(patch.workspaceDir, { recursive: true });
    for (const [key, value] of Object.entries(patch)) this.store.setSetting(key, String(value));
    this.drain();
    return this.getSettings();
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

  createAgent(req: CreateAgentRequest): AgentSummary {
    const role = req.role ?? 'worker';
    const defaults = ROLE_DEFAULTS[role];
    const config: AgentConfig = {
      id: crypto.randomUUID(),
      name: req.name,
      role,
      model: req.model ?? defaults.model,
      effort: req.effort ?? 'medium',
      mode: req.mode ?? 'lean',
      handoffThreshold: req.handoffThreshold ?? DEFAULT_HANDOFF_THRESHOLD,
      sprite: req.sprite ?? defaults.sprite,
      systemPrompt: req.systemPrompt ?? defaults.systemPrompt,
    };
    if (!this.opts.sprites.includes(config.sprite)) throw badRequest(`unknown sprite "${config.sprite}"`);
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
    };
    this.runtimes.set(config.id, rt);
    this.emitAgent(rt);
    return this.summary(rt);
  }

  updateAgent(id: string, patch: UpdateAgentRequest): UpdateAgentResponse {
    const rt = this.mustGet(id);
    const before = rt.config;
    const next: AgentConfig = { ...before, ...patch };
    this.store.updateAgentConfig(next);
    rt.config = next;
    const launchChanged = LAUNCH_FIELDS.some((f) => before[f] !== next[f]);
    this.emitAgent(rt);
    return { agent: this.summary(rt), appliesOnNextStart: launchChanged && rt.proc !== null && rt.proc.alive };
  }

  // ---- messages ----

  /**
   * Sends text to the agent, starting its process lazily. A message to an already-working agent goes straight
   * to the CLI (which queues it). Otherwise it needs a free working slot; without one it waits in the queue.
   */
  sendMessage(id: string, text: string): { queued: boolean; agent: AgentSummary } {
    const rt = this.mustGet(id);
    if (this.isActive(rt) || this.hasFreeSlot()) {
      this.dispatch(rt, text);
      return { queued: false, agent: this.summary(rt) };
    }
    this.pending.push({ agentId: id, text });
    this.emitAgent(rt);
    return { queued: true, agent: this.summary(rt) };
  }

  /** Drops the agent's queued messages and stops its process (graceful, then kill). */
  async stop(id: string): Promise<AgentSummary> {
    const rt = this.mustGet(id);
    const hadQueue = this.pending.some((p) => p.agentId === id);
    this.pending = this.pending.filter((p) => p.agentId !== id);
    if (rt.proc?.alive) await rt.proc.stop(this.opts.stopGraceMs);
    else if (hadQueue) this.emitAgent(rt);
    else if (rt.state !== 'idle' && rt.state !== 'stopped') this.setState(rt, 'stopped', null);
    return this.summary(rt);
  }

  async shutdown(): Promise<void> {
    this.pending = [];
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
    const since = this.now() - 3_600_000;
    return {
      pastHourTokens: this.store.tokensSince(since),
      windows: this.windows,
      perAgent: [...this.runtimes.values()].map((rt) => {
        const totals = this.store.agentTotals(rt.config.id);
        return {
          agentId: rt.config.id,
          name: rt.config.name,
          tokensUsedTotal: totals.tokensUsed,
          tokensThisGen: rt.session?.tokensUsed ?? 0,
          costUsd: totals.costUsd,
          pastHourTokens: this.store.tokensSince(since, rt.config.id),
        };
      }),
    };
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
    if (this.pending.length === 0) return;
    const order = [...new Set(this.pending.map((p) => p.agentId))];
    for (const agentId of order) {
      const rt = this.runtimes.get(agentId);
      if (!rt) continue;
      if (!this.isActive(rt) && !this.hasFreeSlot()) continue;
      const mine = this.pending.filter((p) => p.agentId === agentId);
      this.pending = this.pending.filter((p) => p.agentId !== agentId);
      for (const m of mine) this.dispatch(rt, m.text);
    }
  }

  private dispatch(rt: Runtime, text: string): void {
    const proc = this.ensureProcess(rt);
    proc.send(text);
  }

  // ---- internals: process lifecycle ----

  private ensureProcess(rt: Runtime): AgentProcess {
    if (rt.proc?.alive) return rt.proc;

    const settings = this.getSettings();
    fs.mkdirSync(settings.workspaceDir, { recursive: true });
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
    const hookSettingsPath = path.join(agentDir, 'settings.json');
    if (lean) {
      fs.mkdirSync(agentDir, { recursive: true });
      fs.writeFileSync(hookSettingsPath, JSON.stringify(buildHookSettings(this.opts.readGuardHook), null, 2));
    }
    const hookLogDir = path.join(this.opts.dataDir, 'logs', agentId, 'hooks');
    if (lean) fs.mkdirSync(hookLogDir, { recursive: true });

    const launch = buildLaunch(
      {
        model: rt.config.model,
        effort: rt.config.effort,
        mode: rt.config.mode,
        rolePrompt: rt.config.systemPrompt,
        sessionId: session.sessionId,
        resume,
        hookSettingsPath: lean ? hookSettingsPath : null,
        hookLogDir: lean ? hookLogDir : null,
      },
      {
        claudeExe: this.opts.claudeExe,
        exePrefixArgs: this.opts.exePrefixArgs,
        permissionMode: settings.permissionMode,
        workspaceDir: settings.workspaceDir,
        partialMessages: this.opts.partialMessages,
      },
    );
    rt.lastLaunch = launch;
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
    return proc;
  }

  private onProcessStatus(rt: Runtime, status: ProcessStatus): void {
    // Terminal states are handled in onProcessExit, together with the exit details.
    if (status === 'starting' || status === 'working' || status === 'waiting') {
      this.setState(rt, status, null);
      if (status === 'waiting') this.drain();
    }
  }

  private onProcessExit(rt: Runtime, sessionId: string, proc: AgentProcess, exit: ProcessExit): void {
    rt.proc = null;
    const crashed = proc.status === 'error';
    const nowIso = this.iso();
    if (crashed) {
      const message = exit.stderrTail || `claude exited unexpectedly (code ${exit.code ?? exit.signal ?? 'unknown'})`;
      this.store.endSession(sessionId, 'crashed', nowIso);
      this.record(rt, [{ kind: 'error', ts: nowIso, message }]);
      this.setState(rt, 'error', message);
    } else {
      this.store.endSession(sessionId, exit.requested ? 'stopped' : 'exited', nowIso);
      this.record(rt, [{ kind: 'status', ts: nowIso, status: 'stopped' }]);
      this.setState(rt, 'stopped', null);
    }
    this.drain();
  }

  private onOutput(rt: Runtime, sessionId: string, out: ParseOutput): void {
    const agentId = rt.config.id;
    if (out.init && rt.session && !rt.session.confirmed) {
      rt.session.confirmed = true;
      this.store.confirmSession(sessionId);
    }
    if (out.items.length > 0) this.record(rt, out.items);
    for (const delta of out.deltas) this.opts.broadcast({ type: 'transcript.delta', agentId, delta });
    for (const r of out.tokenRecords) this.store.upsertTokenRecord(agentId, sessionId, r);

    let changed = out.init !== undefined;
    if (out.context !== undefined || out.contextWindow !== undefined) {
      if (out.context !== undefined) rt.contextTokens = out.context;
      if (out.contextWindow !== undefined) rt.contextWindow = out.contextWindow;
      this.store.setSessionContext(sessionId, rt.contextTokens, rt.contextWindow);
      changed = true;
    }
    if (out.turnEnded && rt.session) {
      const t = out.turnEnded;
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
    if (out.rateLimit) this.updateWindows(agentId, out.rateLimit.fiveHour, out.rateLimit.sevenDay);
    if (changed) this.emitAgent(rt);
    if (out.turnEnded || out.rateLimit) this.emitUsage();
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
    const stored = this.store.appendItems(rt.config.id, sessionId, items);
    if (stored.length > 0) this.opts.broadcast({ type: 'transcript.appended', agentId: rt.config.id, items: stored });
  }

  private setState(rt: Runtime, state: AgentState, error: string | null): void {
    rt.state = state;
    rt.error = error;
    this.store.setAgentState(rt.config.id, state, error);
    this.emitAgent(rt);
  }

  private summary(rt: Runtime): AgentSummary {
    return { config: rt.config, status: this.status(rt) };
  }

  private status(rt: Runtime): AgentStatus {
    const totals = this.store.agentTotals(rt.config.id);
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
      queued: this.pending.filter((p) => p.agentId === rt.config.id).length,
      error: rt.error,
      updatedAt: rt.updatedAt,
    };
  }

  private emitAgent(rt: Runtime): void {
    rt.updatedAt = this.iso();
    this.opts.broadcast({ type: 'agent.updated', agent: this.summary(rt) });
  }

  private emitUsage(): void {
    this.opts.broadcast({ type: 'usage.updated', usage: this.usage() });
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
