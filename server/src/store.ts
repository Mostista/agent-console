import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentConfig,
  AgentMessageRecord,
  AgentPosition,
  FinishedInfo,
  TimelineEvent,
  TimelineKind,
  InboxItem,
  InboxKind,
  InboxStatus,
  Board,
  AgentMode,
  AgentRole,
  AgentState,
  EffortLevel,
  ImageInput,
  InterruptCause,
  NewTranscriptItem,
  TranscriptItem,
} from '@console/shared';
import type { TokenRecord } from './agent/parser.js';
import { boardFromMilestones } from './console/board.js';

/** Ordered, append-only list of migrations. Later phases add entries; never edit old ones. */
export const MIGRATIONS: ReadonlyArray<{ id: number; name: string; sql: string; /** Runs after `sql` in the same transaction, for conversions SQL cannot express. */ after?: (db: DatabaseSync) => void }> = [
  {
    id: 1,
    name: 'init',
    sql: `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  },
  {
    id: 2,
    name: 'agent-runtime',
    sql: `
      CREATE TABLE agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        model TEXT NOT NULL,
        effort TEXT NOT NULL,
        mode TEXT NOT NULL,
        handoff_threshold INTEGER NOT NULL,
        sprite TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'idle',
        error TEXT,
        created_at TEXT NOT NULL
      );
      -- One row per generation. ended_at/reason describe the latest process exit (cleared on resume);
      -- a handoff (phase 6) will end a generation for good with reason 'handoff'.
      CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        gen INTEGER NOT NULL,
        session_id TEXT NOT NULL UNIQUE,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        reason TEXT,
        model TEXT,
        confirmed INTEGER NOT NULL DEFAULT 0,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        cum_tokens INTEGER NOT NULL DEFAULT 0,
        cum_cost REAL NOT NULL DEFAULT 0,
        context_tokens INTEGER NOT NULL DEFAULT 0,
        context_window INTEGER,
        UNIQUE (agent_id, gen)
      );
      CREATE TABLE transcript_items (
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        session_id TEXT NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (agent_id, seq)
      );
      CREATE TABLE token_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        cache_creation_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        input_side INTEGER NOT NULL,
        main_loop INTEGER NOT NULL,
        UNIQUE (session_id, message_id)
      );
      CREATE INDEX token_records_ts ON token_records (ts);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE usage_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        agent_id TEXT,
        five_hour_utilization REAL,
        five_hour_resets_at TEXT,
        seven_day_utilization REAL,
        seven_day_resets_at TEXT
      );
    `,
  },
  {
    id: 3,
    name: 'agent-roles-fallback-fast',
    // Existing rows keep their data: new columns default to "none set". The phase-1 placeholder orchestrator
    // prompt is cleared so the role's default prompt (server/src/agent/roles.ts) applies instead.
    sql: `
      ALTER TABLE agents ADD COLUMN custom_role TEXT;
      ALTER TABLE agents ADD COLUMN fallback_model TEXT;
      ALTER TABLE agents ADD COLUMN fast_mode INTEGER NOT NULL DEFAULT 0;
      UPDATE agents SET system_prompt = ''
        WHERE system_prompt = 'You are the orchestrator of a small team of coding agents. You talk to the user, break their goals into tasks, and keep answers short.';
    `,
  },
  {
    id: 4,
    name: 'console-mcp-inbox',
    // Existing agents keep everything: reports_to and milestones start empty. Inbox rows reference the asking agent.
    sql: `
      ALTER TABLE agents ADD COLUMN reports_to TEXT;
      ALTER TABLE agents ADD COLUMN milestones TEXT;
      CREATE TABLE inbox_items (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT,
        tool TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        comment TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT,
        blocking INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX inbox_items_status ON inbox_items (status, created_at);
      CREATE INDEX inbox_items_agent ON inbox_items (agent_id, created_at);
      -- Stored for phase 6 (handoffs); nothing reads it yet.
      CREATE TABLE handoff_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        ts TEXT NOT NULL,
        text TEXT NOT NULL
      );
    `,
  },
  {
    id: 5,
    name: 'inbox-review-fixes',
    // Existing rows: no agent description, not long, no failed delivery.
    sql: `
      ALTER TABLE inbox_items ADD COLUMN agent_says TEXT;
      ALTER TABLE inbox_items ADD COLUMN long_input INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE inbox_items ADD COLUMN delivery_failed INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 6,
    name: 'agent-actions',
    // Existing agents keep everything: no folder override, not archived. Archived agents keep all their rows
    // (sessions, transcript, usage); they are just hidden from listAgents.
    sql: `
      ALTER TABLE agents ADD COLUMN cwd TEXT;
      ALTER TABLE agents ADD COLUMN archived_at TEXT;
    `,
  },
  {
    id: 7,
    name: 'graph-finish-messages-timeline',
    // Graph, finishing, messages, timeline. Existing agents keep everything: no saved position, not finished. pos_x/pos_y are UI-only (never part of
    // the launch signature). finished_report holds the CompletionReport as JSON. agent_messages is the log of delivered
    // agent-to-agent messages; timeline_events is the per-agent event list.
    sql: `
      ALTER TABLE agents ADD COLUMN pos_x REAL;
      ALTER TABLE agents ADD COLUMN pos_y REAL;
      ALTER TABLE agents ADD COLUMN finished_at TEXT;
      ALTER TABLE agents ADD COLUMN finished_duration_ms INTEGER;
      ALTER TABLE agents ADD COLUMN finished_tokens INTEGER;
      ALTER TABLE agents ADD COLUMN finished_report TEXT;
      CREATE TABLE agent_messages (
        id TEXT PRIMARY KEY,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        at TEXT NOT NULL,
        text TEXT NOT NULL
      );
      CREATE INDEX agent_messages_pair ON agent_messages (from_id, to_id, at);
      CREATE INDEX agent_messages_to ON agent_messages (to_id, from_id);
      CREATE TABLE timeline_events (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        at TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        other_agent_id TEXT
      );
      CREATE INDEX timeline_events_agent ON timeline_events (agent_id, at);
    `,
  },
  {
    id: 8,
    name: 'subagents',
    // spawned_by: the parent of a subagent (null for agents the user made). result_sent: the
    // subagent's first turn has been reported to its parent (or the parent was told it failed); later turns report nothing.
    // Existing agents keep everything: not subagents.
    sql: `
      ALTER TABLE agents ADD COLUMN spawned_by TEXT;
      ALTER TABLE agents ADD COLUMN result_sent INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 9,
    name: 'question-options',
    // options: JSON array of the choices a question offers (null: free text only). answer: what the
    // user answered. Existing items keep everything: no options, no answer.
    sql: `
      ALTER TABLE inbox_items ADD COLUMN options TEXT;
      ALTER TABLE inbox_items ADD COLUMN answer TEXT;
    `,
  },
  {
    id: 10,
    name: 'inbox-source',
    // A question card the console made from an agent's plain chat message ('chat'); null for everything else.
    sql: `
      ALTER TABLE inbox_items ADD COLUMN source TEXT;
    `,
  },
  {
    id: 11,
    name: 'worker-reports',
    // reports: how many results a worker has delivered to its parent. result_sent now means "nothing owed":
    // 0 while the worker has a task or follow-up whose result is still to come, 1 once that result was delivered.
    sql: `
      ALTER TABLE agents ADD COLUMN reports INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 12,
    name: 'external-agents',
    // A removed feature (agents without a CLI process). The migration stays so every database has the same schema history; nothing
    // reads or writes the column or the table any more.
    sql: `
      ALTER TABLE agents ADD COLUMN external INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE external_queue (
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        ts TEXT NOT NULL,
        text TEXT NOT NULL,
        delivered_at TEXT,
        PRIMARY KEY (agent_id, seq)
      );
    `,
  },
  {
    id: 13,
    name: 'board',
    // board: the agent's work items as JSON ({ items: [{id, title, status, owner?, note?}], next }).
    // Existing milestones are converted into board rows by `after` (the old column stays, unread). Agents without milestones keep null.
    sql: `
      ALTER TABLE agents ADD COLUMN board TEXT;
    `,
    after: (db) => {
      const rows = db.prepare('SELECT id, milestones FROM agents WHERE milestones IS NOT NULL').all() as Array<{ id: string; milestones: string }>;
      const update = db.prepare('UPDATE agents SET board = ? WHERE id = ?');
      for (const r of rows) {
        let board: Board | null = null;
        try {
          board = boardFromMilestones(JSON.parse(r.milestones));
        } catch {
          board = null;
        }
        if (board) update.run(JSON.stringify(board), r.id);
      }
    },
  },
  {
    id: 14,
    name: 'perf-indexes',
    // Indexes for the per-agent token record scans and the delivery_failed lookups in the inbox list.
    sql: `
      CREATE INDEX IF NOT EXISTS token_records_agent_ts ON token_records (agent_id, ts);
      CREATE INDEX IF NOT EXISTS inbox_items_delivery_failed ON inbox_items (delivery_failed);
    `,
  },
  {
    id: 15,
    name: 'reliability',
    // agent_queue: every message for an agent, stored before it is acted on; a row is deleted once the CLI has taken the message
    // up (its echo). paused: paused by the user on its own. interrupted / interrupted_doing: a turn cut short (pause, limit,
    // restart, stall, error) and what it was doing, continued later on the same session. owns: the files a worker owns (JSON
    // list). user_requests: the user's messages since the agent last finished (JSON list). asked_parent: a worker waiting for
    // its parent's answer. nudged_at: when the stale-question nudge went out for an inbox item.
    sql: `
      CREATE TABLE agent_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        at TEXT NOT NULL,
        origin TEXT NOT NULL,
        from_id TEXT,
        text TEXT NOT NULL,
        images TEXT
      );
      CREATE INDEX agent_queue_agent ON agent_queue (agent_id, id);
      ALTER TABLE agents ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents ADD COLUMN interrupted TEXT;
      ALTER TABLE agents ADD COLUMN interrupted_doing TEXT;
      ALTER TABLE agents ADD COLUMN owns TEXT;
      ALTER TABLE agents ADD COLUMN user_requests TEXT;
      ALTER TABLE agents ADD COLUMN asked_parent INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE inbox_items ADD COLUMN nudged_at TEXT;
    `,
  },
  {
    id: 16,
    name: 'spawned',
    // spawned: the agent was created by `spawn`. spawned_by now also names the orchestrator of a member the user made (not an
    // orchestrator itself, reporting to one), so every agent that had a parent before this migration was spawned; such members
    // made before it join their orchestrator's team now, owing nothing. The index serves the team-wide timeline (newest first).
    sql: `
      ALTER TABLE agents ADD COLUMN spawned INTEGER NOT NULL DEFAULT 0;
      UPDATE agents SET spawned = 1 WHERE spawned_by IS NOT NULL;
      UPDATE agents SET spawned_by = reports_to, result_sent = 1 WHERE spawned_by IS NULL AND reports_to IS NOT NULL AND role != 'orchestrator';
      CREATE INDEX timeline_events_at ON timeline_events (at);
    `,
  },
  {
    id: 17,
    name: 'asked-title-stopped-by-user',
    // asked_title: the title of the question a worker asked its parent (with asked_parent; null for an older mark). stopped_by_user:
    // the user's Stop holds: only the user's own message starts the agent again.
    sql: `
      ALTER TABLE agents ADD COLUMN asked_title TEXT;
      ALTER TABLE agents ADD COLUMN stopped_by_user INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 18,
    name: 'delivery-rounds',
    // Agents deliver instead of finishing. delivered: the latest delivery (FinishedInfo as JSON). round_started_at: when the round in
    // progress began (ms; null between a delivery and the next message it takes up). self_rounds: rounds in a row an orchestrator
    // started on its own since the user last wrote to it.
    sql: `
      ALTER TABLE agents ADD COLUMN delivered TEXT;
      ALTER TABLE agents ADD COLUMN round_started_at INTEGER;
      ALTER TABLE agents ADD COLUMN self_rounds INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

/** Who a queued message is from: the user, the agent's parent, another agent, or the console itself. */
export type MessageOrigin = 'user' | 'parent' | 'agent' | 'console';
export const MESSAGE_ORIGINS: readonly MessageOrigin[] = ['user', 'parent', 'agent', 'console'];

/** One stored message for an agent (agent_queue). */
export interface QueueRow {
  id: number;
  agentId: string;
  at: string;
  origin: MessageOrigin;
  fromId: string | null;
  text: string;
  images: ImageInput[] | null;
}

const INTERRUPT_CAUSES: readonly InterruptCause[] = ['pause', 'limit', 'outage', 'restart', 'stall', 'error'];

/** Keep this many newest transcript items for an agent that has been archived long enough. */
export const RETENTION_KEEP_ITEMS = 5000;
/** An agent counts as long archived after this many days. */
export const RETENTION_ARCHIVE_DAYS = 7;
/** Newest usage snapshots kept. */
export const RETENTION_KEEP_SNAPSHOTS = 10000;

/**
 * Startup retention sweep. The only deletions are: (1) transcript_items older than the newest
 * RETENTION_KEEP_ITEMS of an agent that was archived more than RETENTION_ARCHIVE_DAYS ago (live and recently
 * archived agents keep everything; agents, sessions, token records and inbox items are never touched), and
 * (2) usage_snapshots beyond the newest RETENTION_KEEP_SNAPSHOTS rows. Returns the rows removed.
 */
export function runRetention(
  db: DatabaseSync,
  now: Date = new Date(),
  opts: { keepItems?: number; archiveDays?: number; keepSnapshots?: number } = {},
): { transcriptItems: number; usageSnapshots: number } {
  const keepItems = opts.keepItems ?? RETENTION_KEEP_ITEMS;
  const cutoff = new Date(now.getTime() - (opts.archiveDays ?? RETENTION_ARCHIVE_DAYS) * 86_400_000).toISOString();
  const keepSnapshots = opts.keepSnapshots ?? RETENTION_KEEP_SNAPSHOTS;
  let transcriptItems = 0;
  const agents = db.prepare('SELECT id FROM agents WHERE archived_at IS NOT NULL AND archived_at < ?').all(cutoff) as Array<{ id: string }>;
  const del = db.prepare(
    `DELETE FROM transcript_items WHERE agent_id = ? AND seq <= (SELECT MAX(seq) FROM transcript_items WHERE agent_id = ?) - ?`,
  );
  for (const a of agents) transcriptItems += Number(del.run(a.id, a.id, keepItems).changes);
  const snaps = db.prepare('DELETE FROM usage_snapshots WHERE id <= (SELECT MAX(id) FROM usage_snapshots) - ?').run(keepSnapshots);
  return { transcriptItems, usageSnapshots: Number(snaps.changes) };
}

export interface AgentRow {
  config: AgentConfig;
  finished: FinishedInfo | null;
  board: Board | null;
  state: AgentState;
  error: string | null;
  createdAt: string;
  /** Workers only: false while a task or follow-up is waiting for its result to be delivered to the parent. */
  resultSent: boolean;
  /** Workers only: results delivered to the parent so far. */
  reports: number;
  /** Paused by the user on its own. */
  paused: boolean;
  /** A turn cut short that waits to be continued, and what it was doing. */
  interrupted: InterruptCause | null;
  interruptedDoing: string | null;
  /** Workers: the files it owns (null: no list). */
  owns: string[] | null;
  /** The user's messages since the agent's last report. */
  userRequests: string[];
  /** A worker waiting for its parent's answer to its question. */
  askedParent: boolean;
  /** The title of that question (null without one, or for a mark made before titles were kept). */
  askedTitle: string | null;
  /** The user's Stop holds: messages from the console and from agents wait until the user writes to it. */
  stoppedByUser: boolean;
  /** Top-level agents: the latest delivery (the report of its last round), or null. */
  delivered: FinishedInfo | null;
  /** When the round in progress began (ms), or null: it has taken up nothing since its last report (or ever). */
  roundStartedAt: number | null;
  /** Orchestrators: rounds in a row it started on its own since the user last wrote to it. */
  selfRounds: number;
}

export interface SessionRow {
  agentId: string;
  gen: number;
  sessionId: string;
  startedAt: string;
  endedAt: string | null;
  reason: string | null;
  model: string | null;
  /** True once the CLI has emitted `system/init` for this session id, i.e. it can be resumed. */
  confirmed: boolean;
  tokensUsed: number;
  costUsd: number;
  /** Cumulative totals as last reported by the process (baseline for the next resume). */
  cumTokens: number;
  cumCost: number;
  contextTokens: number;
  contextWindow: number | null;
}

export interface UsageSnapshotRow {
  ts: string;
  agentId: string | null;
  fiveHourUtilization: number | null;
  fiveHourResetsAt: string | null;
  sevenDayUtilization: number | null;
  sevenDayResetsAt: string | null;
}

type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;

  /** `file` is a path, or ':memory:' for tests. */
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  /** Startup sweep, see runRetention. Called once by the app after construction. */
  sweepRetention(now: Date = new Date()): { transcriptItems: number; usageSnapshots: number } {
    this.seqCache.clear();
    return runRetention(this.db, now);
  }

  private readonly stmts = new Map<string, StatementSync>();
  private readonly seqCache = new Map<string, number>();
  private txDepth = 0;

  /** One prepared statement per distinct SQL text. */
  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  private migrate(): void {
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS migrations (
         id INTEGER PRIMARY KEY,
         name TEXT NOT NULL,
         applied_at TEXT NOT NULL
       );`,
    );
    const applied = new Set(
      (this.db.prepare('SELECT id FROM migrations').all() as Array<{ id: number }>).map((r) => r.id),
    );
    for (const m of MIGRATIONS) {
      if (applied.has(m.id)) continue;
      this.db.exec('BEGIN');
      try {
        this.db.exec(m.sql);
        m.after?.(this.db);
        this.db
          .prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)')
          .run(m.id, m.name, new Date().toISOString());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  appliedMigrations(): Array<{ id: number; name: string }> {
    return this.db.prepare('SELECT id, name FROM migrations ORDER BY id').all() as Array<{
      id: number;
      name: string;
    }>;
  }

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.stmt(sql).all(...params) as Row[];
  }
  private get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.stmt(sql).get(...params) as Row | undefined;
  }
  private run(sql: string, ...params: SQLInputValue[]): void {
    this.stmt(sql).run(...params);
  }

  /** Runs `fn` in one transaction. */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      // Nested: a savepoint, so a failure undoes only this part and the outer transaction decides about the rest.
      const name = `sp${this.txDepth}`;
      this.db.exec(`SAVEPOINT ${name}`);
      this.txDepth++;
      try {
        const result = fn();
        this.db.exec(`RELEASE ${name}`);
        return result;
      } catch (err) {
        this.db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
        this.seqCache.clear();
        throw err;
      } finally {
        this.txDepth--;
      }
    }
    this.db.exec('BEGIN');
    this.txDepth++;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.seqCache.clear();
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  // ---- agents ----

  insertAgent(config: AgentConfig, createdAt: string): void {
    this.run(
      `INSERT INTO agents (id, name, role, custom_role, model, effort, fallback_model, fast_mode, mode, handoff_threshold, sprite, system_prompt, reports_to, cwd, spawned_by, spawned, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)`,
      config.id, config.name, config.role, config.customRole, config.model, config.effort ?? '', config.fallbackModel, config.fastMode ? 1 : 0, config.mode,
      config.handoffThreshold, config.sprite, config.systemPrompt, config.reportsTo, config.cwd, config.spawnedBy ?? null, config.spawned ? 1 : 0, createdAt,
    );
  }

  listAgents(): AgentRow[] {
    return this.all('SELECT * FROM agents WHERE archived_at IS NULL ORDER BY rowid').map(toAgentRow);
  }

  /** Ids of every agent whose parent is `parentId` (spawned_by), archived ones included, in creation order. */
  listTeamIds(parentId: string): string[] {
    return this.all('SELECT id FROM agents WHERE spawned_by = ? ORDER BY rowid', parentId).map((r) => String(r.id));
  }

  getAgent(id: string): AgentRow | undefined {
    const row = this.get('SELECT * FROM agents WHERE id = ?', id);
    return row ? toAgentRow(row) : undefined;
  }

  updateAgentConfig(config: AgentConfig): void {
    this.run(
      `UPDATE agents SET name = ?, custom_role = ?, model = ?, effort = ?, fallback_model = ?, fast_mode = ?, mode = ?, handoff_threshold = ?, sprite = ?, system_prompt = ?, reports_to = ?, cwd = ?, spawned_by = ? WHERE id = ?`,
      config.name, config.customRole, config.model, config.effort ?? '', config.fallbackModel, config.fastMode ? 1 : 0, config.mode, config.handoffThreshold, config.sprite, config.systemPrompt, config.reportsTo, config.cwd, config.spawnedBy ?? null, config.id,
    );
  }

  /** A worker's current task or follow-up has been reported to its parent (true), or a new one was given to it (false). */
  setResultSent(id: string, sent: boolean): void {
    this.run('UPDATE agents SET result_sent = ? WHERE id = ?', sent ? 1 : 0, id);
  }

  /** The number of results a worker has delivered to its parent. */
  setReports(id: string, reports: number): void {
    this.run('UPDATE agents SET reports = ? WHERE id = ?', reports, id);
  }

  setPaused(id: string, paused: boolean): void {
    this.run('UPDATE agents SET paused = ? WHERE id = ?', paused ? 1 : 0, id);
  }

  /** Marks a turn cut short (with one line of what it was doing), or clears the mark with null. */
  setInterrupted(id: string, cause: InterruptCause | null, doing: string | null): void {
    this.run('UPDATE agents SET interrupted = ?, interrupted_doing = ? WHERE id = ?', cause, cause === null ? null : doing, id);
  }

  setOwns(id: string, owns: string[] | null): void {
    this.run('UPDATE agents SET owns = ? WHERE id = ?', owns === null ? null : JSON.stringify(owns), id);
  }

  setUserRequests(id: string, requests: string[]): void {
    this.run('UPDATE agents SET user_requests = ? WHERE id = ?', requests.length === 0 ? null : JSON.stringify(requests), id);
  }

  /** Marks a worker as waiting for its parent's answer to the question `title`, or clears the mark with null. */
  setAskedParent(id: string, title: string | null): void {
    this.run('UPDATE agents SET asked_parent = ?, asked_title = ? WHERE id = ?', title === null ? 0 : 1, title, id);
  }

  setStoppedByUser(id: string, stopped: boolean): void {
    this.run('UPDATE agents SET stopped_by_user = ? WHERE id = ?', stopped ? 1 : 0, id);
  }

  /** The agent's latest delivery, or null. */
  setDelivered(id: string, info: FinishedInfo | null): void {
    this.run('UPDATE agents SET delivered = ? WHERE id = ?', info === null ? null : JSON.stringify(info), id);
  }

  /** When the round in progress began (ms), or null when it has taken up nothing since its last report. */
  setRoundStartedAt(id: string, at: number | null): void {
    this.run('UPDATE agents SET round_started_at = ? WHERE id = ?', at, id);
  }

  /** Rounds in a row an orchestrator started on its own. */
  setSelfRounds(id: string, rounds: number): void {
    this.run('UPDATE agents SET self_rounds = ? WHERE id = ?', rounds, id);
  }

  /** Hides the agent (deleting archives it: all its rows stay, except the messages still queued for it). */
  archiveAgent(id: string, archivedAt: string): void {
    this.transaction(() => {
      this.run('UPDATE agents SET archived_at = ? WHERE id = ?', archivedAt, id);
      this.run('DELETE FROM agent_queue WHERE agent_id = ?', id);
    });
  }

  // ---- the message queue ----

  /** Stores a message for an agent; returns its row id (ids grow with arrival order). */
  enqueue(row: Omit<QueueRow, 'id'>): number {
    const res = this.stmt('INSERT INTO agent_queue (agent_id, at, origin, from_id, text, images) VALUES (?, ?, ?, ?, ?, ?)').run(
      row.agentId, row.at, row.origin, row.fromId, row.text, row.images && row.images.length > 0 ? JSON.stringify(row.images) : null,
    );
    return Number(res.lastInsertRowid);
  }

  /** The agent's stored messages, oldest first. */
  listQueue(agentId: string): QueueRow[] {
    return this.all('SELECT * FROM agent_queue WHERE agent_id = ? ORDER BY id', agentId).map(toQueueRow);
  }

  /** Every stored message, oldest first. */
  listAllQueues(): QueueRow[] {
    return this.all('SELECT * FROM agent_queue ORDER BY id').map(toQueueRow);
  }

  deleteQueued(id: number): void {
    this.run('DELETE FROM agent_queue WHERE id = ?', id);
  }

  clearQueue(agentId: string): void {
    this.run('DELETE FROM agent_queue WHERE agent_id = ?', agentId);
  }

  archivedAt(id: string): string | null {
    const row = this.get('SELECT archived_at FROM agents WHERE id = ?', id);
    return row && row.archived_at !== null ? String(row.archived_at) : null;
  }

  /** Clears every per-agent folder override. Returns how many agents had one. */
  clearAllCwd(): number {
    const row = this.get('SELECT COUNT(*) AS n FROM agents WHERE cwd IS NOT NULL AND archived_at IS NULL');
    this.run('UPDATE agents SET cwd = NULL WHERE cwd IS NOT NULL');
    return Number(row?.n ?? 0);
  }

  // ---- graph position, finishing ----

  /** Saves where the user dragged the agent; null clears it (auto layout). UI-only: no effect on a running process. */
  setPosition(id: string, position: AgentPosition | null): void {
    this.run('UPDATE agents SET pos_x = ?, pos_y = ? WHERE id = ?', position?.x ?? null, position?.y ?? null, id);
  }

  /** Clears every saved position ("Tidy up"). Returns how many live agents had one. */
  clearAllPositions(): number {
    const row = this.get('SELECT COUNT(*) AS n FROM agents WHERE pos_x IS NOT NULL AND archived_at IS NULL');
    this.run('UPDATE agents SET pos_x = NULL, pos_y = NULL WHERE pos_x IS NOT NULL');
    return Number(row?.n ?? 0);
  }

  /** Marks the agent finished (with its report) or, with null, brings it back. */
  setFinished(id: string, info: FinishedInfo | null): void {
    this.run(
      'UPDATE agents SET finished_at = ?, finished_duration_ms = ?, finished_tokens = ?, finished_report = ? WHERE id = ?',
      info?.at ?? null, info?.durationMs ?? null, info?.tokens ?? null, info ? JSON.stringify(info.report) : null, id,
    );
  }

  /** When the agent's first session started: the start of its duration. */
  firstStartedAt(agentId: string): string | undefined {
    const row = this.get('SELECT MIN(started_at) AS t FROM sessions WHERE agent_id = ?', agentId);
    return row && row.t !== null && row.t !== undefined ? String(row.t) : undefined;
  }

  // ---- agent-to-agent message log ----

  insertAgentMessage(m: AgentMessageRecord): void {
    this.run('INSERT INTO agent_messages (id, from_id, to_id, at, text) VALUES (?, ?, ?, ?, ?)', m.id, m.from, m.to, m.at, m.text);
  }

  /** Messages between two agents in both directions, newest first. Without `b`: everything `a` sent or received. */
  listAgentMessages(a: string, b: string | null, limit: number): AgentMessageRecord[] {
    const rows =
      b === null
        ? this.all('SELECT * FROM agent_messages WHERE from_id = ? OR to_id = ? ORDER BY at DESC, rowid DESC LIMIT ?', a, a, limit)
        : this.all(
            'SELECT * FROM agent_messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY at DESC, rowid DESC LIMIT ?',
            a, b, b, a, limit,
          );
    return rows.map((r) => ({ id: String(r.id), from: String(r.from_id), to: String(r.to_id), at: String(r.at), text: String(r.text) }));
  }

  /** Every agent this one messaged or was messaged by, in the order they first appeared in the log. */
  messagePartners(agentId: string): string[] {
    return this.all(
      `SELECT other FROM (
         SELECT to_id AS other, rowid AS r FROM agent_messages WHERE from_id = ?
         UNION ALL
         SELECT from_id AS other, rowid AS r FROM agent_messages WHERE to_id = ?
       ) GROUP BY other ORDER BY MIN(r)`,
      agentId, agentId,
    ).map((r) => String(r.other));
  }

  // ---- timeline ----

  insertTimelineEvent(e: TimelineEvent): void {
    this.run(
      'INSERT INTO timeline_events (id, agent_id, at, kind, text, other_agent_id) VALUES (?, ?, ?, ?, ?, ?)',
      e.id, e.agentId, e.at, e.kind, e.text, e.otherAgentId ?? null,
    );
  }

  /** Newest first. */
  listTimeline(agentId: string, limit: number): TimelineEvent[] {
    return this.all('SELECT * FROM timeline_events WHERE agent_id = ? ORDER BY at DESC, rowid DESC LIMIT ?', agentId, limit).map(toTimelineEvent);
  }

  /** The `at` of the agent's newest timeline event of that kind (of any of those kinds), or null when it has none. */
  lastTimelineAt(agentId: string, kind: TimelineKind | readonly TimelineKind[]): string | null {
    const kinds = typeof kind === 'string' ? [kind] : kind;
    if (kinds.length === 0) return null;
    const row = this.get(
      `SELECT at FROM timeline_events WHERE agent_id = ? AND kind IN (${kinds.map(() => '?').join(', ')}) ORDER BY at DESC, rowid DESC LIMIT 1`,
      agentId, ...kinds,
    );
    return row ? String(row.at) : null;
  }

  /** How many timeline events of those kinds the agent has after `since` (all of them when null). */
  countTimelineSince(agentId: string, kinds: readonly TimelineKind[], since: string | null): number {
    if (kinds.length === 0) return 0;
    const marks = kinds.map(() => '?').join(', ');
    const row = since === null
      ? this.get(`SELECT COUNT(*) AS n FROM timeline_events WHERE agent_id = ? AND kind IN (${marks})`, agentId, ...kinds)
      : this.get(`SELECT COUNT(*) AS n FROM timeline_events WHERE agent_id = ? AND kind IN (${marks}) AND at > ?`, agentId, ...kinds, since);
    return Number(row?.n ?? 0);
  }

  /** The whole team's timeline (every agent, deleted ones included), newest first. */
  listTeamTimeline(limit: number): TimelineEvent[] {
    return this.all('SELECT * FROM timeline_events ORDER BY at DESC, rowid DESC LIMIT ?', limit).map(toTimelineEvent);
  }

  /** Expires every pending inbox item of an agent (it was deleted, nobody can act on them). */
  expirePendingForAgent(agentId: string, resolvedAt: string): void {
    this.run(`UPDATE inbox_items SET status = 'expired', resolved_at = ? WHERE agent_id = ? AND status = 'pending'`, resolvedAt, agentId);
  }

  setBoard(id: string, board: Board | null): void {
    this.run('UPDATE agents SET board = ? WHERE id = ?', board ? JSON.stringify(board) : null, id);
  }

  setAgentState(id: string, state: AgentState, error: string | null): void {
    this.run('UPDATE agents SET state = ?, error = ? WHERE id = ?', state, error, id);
  }

  /**
   * Crash recovery: agents recorded as starting/working/waiting had a process that died with the server.
   * Marks them stopped and closes their open sessions. The ones that were mid-turn (starting or working, live, not finished) are
   * marked interrupted with cause `restart` unless they already carry a mark. Returns the affected ids and the interrupted ones.
   */
  recoverAfterCrash(nowIso: string): { recovered: string[]; interrupted: string[] } {
    return this.transaction(() => {
      const recovered = this.all(`SELECT id FROM agents WHERE state IN ('starting', 'working', 'waiting')`).map((r) => String(r.id));
      const interrupted = this.all(
        `SELECT id FROM agents WHERE state IN ('starting', 'working') AND interrupted IS NULL AND archived_at IS NULL AND finished_at IS NULL`,
      ).map((r) => String(r.id));
      const mark = this.stmt(`UPDATE agents SET interrupted = 'restart', interrupted_doing = 'working' WHERE id = ?`);
      for (const id of interrupted) mark.run(id);
      this.run(`UPDATE agents SET state = 'stopped', error = NULL WHERE state IN ('starting', 'working', 'waiting')`);
      this.run(`UPDATE sessions SET ended_at = ?, reason = 'server_restart' WHERE ended_at IS NULL`, nowIso);
      return { recovered, interrupted };
    });
  }

  // ---- sessions ----

  createSession(s: { agentId: string; gen: number; sessionId: string; startedAt: string; model: string | null }): void {
    this.run(
      'INSERT INTO sessions (agent_id, gen, session_id, started_at, model) VALUES (?, ?, ?, ?, ?)',
      s.agentId, s.gen, s.sessionId, s.startedAt, s.model,
    );
  }

  latestSession(agentId: string): SessionRow | undefined {
    const row = this.get('SELECT * FROM sessions WHERE agent_id = ? ORDER BY gen DESC LIMIT 1', agentId);
    return row ? toSessionRow(row) : undefined;
  }

  listSessions(agentId: string): SessionRow[] {
    return this.all('SELECT * FROM sessions WHERE agent_id = ? ORDER BY gen', agentId).map(toSessionRow);
  }

  confirmSession(sessionId: string): void {
    this.run('UPDATE sessions SET confirmed = 1 WHERE session_id = ?', sessionId);
  }

  endSession(sessionId: string, reason: string, endedAt: string): void {
    this.run('UPDATE sessions SET ended_at = ?, reason = ? WHERE session_id = ?', endedAt, reason, sessionId);
  }

  reopenSession(sessionId: string): void {
    this.run('UPDATE sessions SET ended_at = NULL, reason = NULL WHERE session_id = ?', sessionId);
  }

  addSessionUsage(sessionId: string, u: { tokensDelta: number; costDelta: number; cumTokens: number; cumCost: number }): void {
    this.run(
      `UPDATE sessions SET tokens_used = tokens_used + ?, cost_usd = cost_usd + ?, cum_tokens = ?, cum_cost = ? WHERE session_id = ?`,
      u.tokensDelta, u.costDelta, u.cumTokens, u.cumCost, sessionId,
    );
  }

  setSessionContext(sessionId: string, contextTokens: number, contextWindow: number | null): void {
    this.run(
      'UPDATE sessions SET context_tokens = ?, context_window = COALESCE(?, context_window) WHERE session_id = ?',
      contextTokens, contextWindow, sessionId,
    );
  }

  /** Sums over all generations of an agent. */
  agentTotals(agentId: string): { tokensUsed: number; costUsd: number } {
    const row = this.get(
      'SELECT COALESCE(SUM(tokens_used), 0) AS t, COALESCE(SUM(cost_usd), 0) AS c FROM sessions WHERE agent_id = ?',
      agentId,
    );
    return { tokensUsed: Number(row?.t ?? 0), costUsd: Number(row?.c ?? 0) };
  }

  // ---- transcript ----

  lastSeq(agentId: string): number {
    const cached = this.seqCache.get(agentId);
    if (cached !== undefined) return cached;
    const row = this.get('SELECT COALESCE(MAX(seq), 0) AS s FROM transcript_items WHERE agent_id = ?', agentId);
    const seq = Number(row?.s ?? 0);
    this.seqCache.set(agentId, seq);
    return seq;
  }

  /** Stores items and returns them with their assigned seq. */
  appendItems(agentId: string, sessionId: string, items: NewTranscriptItem[]): TranscriptItem[] {
    if (items.length === 0) return [];
    try {
      return this.appendOnce(agentId, sessionId, items);
    } catch (err) {
      // Another writer (a second server on the same file) used the seq the cache expected: read the real last seq and try once more.
      if ((err as { errcode?: number }).errcode !== 1555) throw err;
      this.seqCache.delete(agentId);
      return this.appendOnce(agentId, sessionId, items);
    }
  }

  private appendOnce(agentId: string, sessionId: string, items: NewTranscriptItem[]): TranscriptItem[] {
    return this.transaction(() => {
      let seq = this.lastSeq(agentId);
      const stmt = this.stmt('INSERT INTO transcript_items (agent_id, seq, session_id, json) VALUES (?, ?, ?, ?)');
      const stored = items.map((item) => {
        seq++;
        const row = { ...item, seq } as TranscriptItem;
        stmt.run(agentId, seq, sessionId, JSON.stringify(row));
        return row;
      });
      this.seqCache.set(agentId, seq);
      return stored;
    });
  }

  listTranscript(agentId: string, after: number, limit: number): TranscriptItem[] {
    return this.all(
      'SELECT json FROM transcript_items WHERE agent_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      agentId, after, limit,
    ).map((r) => JSON.parse(String(r.json)) as TranscriptItem);
  }

  /** The agent's Write / Edit / MultiEdit / NotebookEdit calls and every tool result, in seq order (no chat text is loaded). */
  listEditItems(agentId: string): TranscriptItem[] {
    return this.all(
      `SELECT json FROM transcript_items WHERE agent_id = ?
         AND ((json_extract(json, '$.kind') = 'tool_call' AND json_extract(json, '$.name') IN ('Write', 'Edit', 'MultiEdit', 'NotebookEdit'))
              OR json_extract(json, '$.kind') = 'tool_result')
       ORDER BY seq`,
      agentId,
    ).map((r) => JSON.parse(String(r.json)) as TranscriptItem);
  }

  /** The last `limit` items with seq below `before`, in ascending order. */
  listTranscriptBefore(agentId: string, before: number, limit: number): TranscriptItem[] {
    return this.all(
      'SELECT json FROM (SELECT seq, json FROM transcript_items WHERE agent_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?) ORDER BY seq',
      agentId, before, limit,
    ).map((r) => JSON.parse(String(r.json)) as TranscriptItem);
  }

  // ---- token records ----

  upsertTokenRecord(agentId: string, sessionId: string, r: TokenRecord): void {
    this.run(
      `INSERT INTO token_records (agent_id, session_id, message_id, ts, model, input_tokens, cache_creation_tokens,
                                  cache_read_tokens, output_tokens, input_side, main_loop)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (session_id, message_id) DO UPDATE SET output_tokens = excluded.output_tokens`,
      agentId, sessionId, r.messageId, r.ts, r.model, r.input, r.cacheCreation, r.cacheRead, r.output, r.inputSide, r.mainLoop ? 1 : 0,
    );
  }

  tokenRecordCount(agentId: string): number {
    return Number(this.get('SELECT COUNT(*) AS n FROM token_records WHERE agent_id = ?', agentId)?.n ?? 0);
  }

  /**
   * Tokens (input, cache creation, cache read and output) the given agents used from `sinceMs` on (everything when null), summed from
   * the per-request records.
   */
  tokensOfSince(agentIds: readonly string[], sinceMs: number | null): number {
    if (agentIds.length === 0) return 0;
    const marks = agentIds.map(() => '?').join(', ');
    const sum = 'COALESCE(SUM(input_tokens + cache_creation_tokens + cache_read_tokens + output_tokens), 0) AS t';
    const row = sinceMs === null
      ? this.get(`SELECT ${sum} FROM token_records WHERE agent_id IN (${marks})`, ...agentIds)
      : this.get(`SELECT ${sum} FROM token_records WHERE agent_id IN (${marks}) AND ts >= ?`, ...agentIds, sinceMs);
    return Number(row?.t ?? 0);
  }

  /** Per-request input-side + output tokens since `sinceMs`, for one agent or all of them. */
  tokensSince(sinceMs: number, agentId?: string): number {
    const row = agentId
      ? this.get('SELECT COALESCE(SUM(input_side + output_tokens), 0) AS t FROM token_records WHERE ts >= ? AND agent_id = ?', sinceMs, agentId)
      : this.get('SELECT COALESCE(SUM(input_side + output_tokens), 0) AS t FROM token_records WHERE ts >= ?', sinceMs);
    return Number(row?.t ?? 0);
  }

  // ---- inbox ----

  insertInboxItem(item: InboxItem): void {
    this.run(
      `INSERT INTO inbox_items (id, agent_id, kind, title, detail, tool, status, comment, created_at, resolved_at, blocking, agent_says, long_input, delivery_failed, options, answer, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      item.id, item.agentId, item.kind, item.title, item.detail, item.tool, item.status, item.comment, item.createdAt, item.resolvedAt, item.blocking ? 1 : 0,
      item.agentSays, item.longInput ? 1 : 0, item.deliveryFailed ? 1 : 0, item.options ? JSON.stringify(item.options) : null, item.answer ?? null, item.source ?? null,
    );
  }

  /** Pending items of one agent that are not permission prompts (the `request` tool's open requests). */
  countPendingRequests(agentId: string): number {
    const row = this.get(`SELECT COUNT(*) AS n FROM inbox_items WHERE agent_id = ? AND status = 'pending' AND blocking = 0`, agentId);
    return Number(row?.n ?? 0);
  }

  /** Everything pending or with a failed delivery, plus the `resolvedLimit` most recently handled items. Newest first. */
  inboxSnapshot(resolvedLimit: number): InboxItem[] {
    const open = this.all(`SELECT * FROM inbox_items WHERE status = 'pending' OR delivery_failed = 1`).map(toInboxItem);
    const handled = this.all(
      `SELECT * FROM inbox_items WHERE status != 'pending' AND delivery_failed = 0 ORDER BY COALESCE(resolved_at, created_at) DESC, rowid DESC LIMIT ?`,
      resolvedLimit,
    ).map(toInboxItem);
    return [...open, ...handled].sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1));
  }

  /** Records that the stale-question nudge went out for this item (it is sent once per item, across restarts). */
  setNudgedAt(id: string, at: string): void {
    this.run('UPDATE inbox_items SET nudged_at = ? WHERE id = ?', at, id);
  }

  /** When the stale-question nudge went out for this item, or null. */
  nudgedAt(id: string): string | null {
    const row = this.get('SELECT nudged_at FROM inbox_items WHERE id = ?', id);
    return row && row.nudged_at !== null && row.nudged_at !== undefined ? String(row.nudged_at) : null;
  }

  /** Records whether handing the user's answer to the agent worked. */
  setDeliveryFailed(id: string, failed: boolean): void {
    this.run('UPDATE inbox_items SET delivery_failed = ? WHERE id = ?', failed ? 1 : 0, id);
  }

  getInboxItem(id: string): InboxItem | undefined {
    const row = this.get('SELECT * FROM inbox_items WHERE id = ?', id);
    return row ? toInboxItem(row) : undefined;
  }

  /** Newest first. */
  listInboxItems(filter: { status?: InboxStatus; agentId?: string } = {}): InboxItem[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.agentId) {
      where.push('agent_id = ?');
      params.push(filter.agentId);
    }
    const sql = `SELECT * FROM inbox_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC`;
    return this.all(sql, ...params).map(toInboxItem);
  }

  /** Marks a pending item as resolved. Returns false when it was not pending (already answered or expired). */
  resolveInboxItem(id: string, status: InboxStatus, comment: string | null, resolvedAt: string, answer: string | null = null): boolean {
    const res = this.db
      .prepare(`UPDATE inbox_items SET status = ?, comment = ?, resolved_at = ?, answer = ? WHERE id = ? AND status = 'pending'`)
      .run(status, comment, resolvedAt, answer, id);
    return Number(res.changes) > 0;
  }

  /** Expires every pending blocking item (their waiting tool calls died with the previous server). Returns the affected ids. */
  expirePendingBlocking(resolvedAt: string, agentId?: string): string[] {
    return this.transaction(() => {
      const ids = this.all(`SELECT id FROM inbox_items WHERE status = 'pending' AND blocking = 1${agentId ? ' AND agent_id = ?' : ''}`, ...(agentId ? [agentId] : [])).map((r) => String(r.id));
      for (const id of ids) this.run(`UPDATE inbox_items SET status = 'expired', resolved_at = ? WHERE id = ?`, resolvedAt, id);
      return ids;
    });
  }

  // ---- handoff notes ----

  addHandoffNote(agentId: string, text: string, ts: string): void {
    this.run('INSERT INTO handoff_notes (agent_id, ts, text) VALUES (?, ?, ?)', agentId, ts, text);
  }

  latestHandoffNote(agentId: string): { ts: string; text: string } | undefined {
    const r = this.get('SELECT ts, text FROM handoff_notes WHERE agent_id = ? ORDER BY id DESC LIMIT 1', agentId);
    return r ? { ts: String(r.ts), text: String(r.text) } : undefined;
  }

  // ---- settings ----

  getSetting(key: string): string | undefined {
    const row = this.get('SELECT value FROM settings WHERE key = ?', key);
    return row ? String(row.value) : undefined;
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
  }

  deleteSetting(key: string): void {
    this.run('DELETE FROM settings WHERE key = ?', key);
  }

  // ---- usage snapshots ----

  insertUsageSnapshot(s: UsageSnapshotRow): void {
    this.run(
      `INSERT INTO usage_snapshots (ts, agent_id, five_hour_utilization, five_hour_resets_at, seven_day_utilization, seven_day_resets_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      s.ts, s.agentId, s.fiveHourUtilization, s.fiveHourResetsAt, s.sevenDayUtilization, s.sevenDayResetsAt,
    );
  }

  latestUsageSnapshot(): UsageSnapshotRow | undefined {
    const r = this.get('SELECT * FROM usage_snapshots ORDER BY id DESC LIMIT 1');
    if (!r) return undefined;
    return {
      ts: String(r.ts),
      agentId: r.agent_id === null ? null : String(r.agent_id),
      fiveHourUtilization: r.five_hour_utilization === null ? null : Number(r.five_hour_utilization),
      fiveHourResetsAt: r.five_hour_resets_at === null ? null : String(r.five_hour_resets_at),
      sevenDayUtilization: r.seven_day_utilization === null ? null : Number(r.seven_day_utilization),
      sevenDayResetsAt: r.seven_day_resets_at === null ? null : String(r.seven_day_resets_at),
    };
  }

  close(): void {
    this.db.close();
  }
}

function toTimelineEvent(r: Row): TimelineEvent {
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    at: String(r.at),
    kind: String(r.kind) as TimelineKind,
    text: String(r.text),
    ...(r.other_agent_id === null ? {} : { otherAgentId: String(r.other_agent_id) }),
  };
}

function toAgentRow(r: Row): AgentRow {
  return {
    config: {
      id: String(r.id),
      name: String(r.name),
      // A role that no longer exists (the removed internal 'governor') loads as none.
      role: AGENT_ROLES.find((x) => x === r.role) ?? 'none',
      customRole: r.custom_role === null || r.custom_role === undefined ? null : String(r.custom_role),
      model: String(r.model),
      effort: r.effort === null || r.effort === undefined || String(r.effort) === '' ? null : (String(r.effort) as EffortLevel),
      fallbackModel: r.fallback_model === null || r.fallback_model === undefined ? null : String(r.fallback_model),
      fastMode: Number(r.fast_mode ?? 0) === 1,
      // 'ultra' no longer exists: such an agent runs lean.
      mode: (String(r.mode) === 'off' ? 'off' : 'lean') as AgentMode,
      handoffThreshold: Number(r.handoff_threshold),
      sprite: String(r.sprite),
      systemPrompt: String(r.system_prompt),
      reportsTo: r.reports_to === null || r.reports_to === undefined ? null : String(r.reports_to),
      cwd: r.cwd === null || r.cwd === undefined ? null : String(r.cwd),
      spawnedBy: r.spawned_by === null || r.spawned_by === undefined ? null : String(r.spawned_by),
      spawned: Number(r.spawned ?? 0) === 1,
      position: typeof r.pos_x === 'number' && typeof r.pos_y === 'number' ? { x: r.pos_x, y: r.pos_y } : null,
    },
    finished: parseFinished(r),
    board: parseBoard(r.board),
    state: String(r.state) as AgentState,
    error: r.error === null ? null : String(r.error),
    createdAt: String(r.created_at),
    resultSent: Number(r.result_sent ?? 0) === 1,
    reports: Number(r.reports ?? 0),
    paused: Number(r.paused ?? 0) === 1,
    interrupted: INTERRUPT_CAUSES.find((c) => c === r.interrupted) ?? null,
    interruptedDoing: typeof r.interrupted_doing === 'string' ? r.interrupted_doing : null,
    owns: parseStringList(r.owns),
    userRequests: parseStringList(r.user_requests) ?? [],
    askedParent: Number(r.asked_parent ?? 0) === 1,
    askedTitle: typeof r.asked_title === 'string' ? r.asked_title : null,
    stoppedByUser: Number(r.stopped_by_user ?? 0) === 1,
    delivered: parseDelivered(r.delivered),
    roundStartedAt: typeof r.round_started_at === 'number' || typeof r.round_started_at === 'bigint' ? Number(r.round_started_at) : null,
    selfRounds: Number(r.self_rounds ?? 0),
  };
}

const AGENT_ROLES: readonly AgentRole[] = ['orchestrator', 'worker', 'reviewer', 'none'];

function parseStringList(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
  } catch {
    return null;
  }
}

function toQueueRow(r: Row): QueueRow {
  let images: ImageInput[] | null = null;
  if (typeof r.images === 'string' && r.images !== '') {
    try {
      const v: unknown = JSON.parse(r.images);
      images = Array.isArray(v) ? (v as ImageInput[]) : null;
    } catch {
      images = null;
    }
  }
  return {
    id: Number(r.id),
    agentId: String(r.agent_id),
    at: String(r.at),
    origin: MESSAGE_ORIGINS.find((o) => o === r.origin) ?? 'console',
    fromId: r.from_id === null || r.from_id === undefined ? null : String(r.from_id),
    text: String(r.text),
    images,
  };
}

function parseFinished(r: Row): FinishedInfo | null {
  if (typeof r.finished_at !== 'string' || typeof r.finished_report !== 'string') return null;
  try {
    return { at: r.finished_at, durationMs: Number(r.finished_duration_ms ?? 0), tokens: Number(r.finished_tokens ?? 0), report: JSON.parse(r.finished_report) as FinishedInfo['report'] };
  } catch {
    return null;
  }
}

function parseDelivered(raw: unknown): FinishedInfo | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const v = JSON.parse(raw) as FinishedInfo;
    return typeof v.at === 'string' && typeof v.report === 'object' && v.report !== null ? v : null;
  } catch {
    return null;
  }
}

function parseBoard(raw: unknown): Board | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const b = JSON.parse(raw) as Board;
    return Array.isArray(b.items) ? { items: b.items, next: Number.isInteger(b.next) ? b.next : b.items.length + 1 } : null;
  } catch {
    return null;
  }
}

function toInboxItem(r: Row): InboxItem {
  const opt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    kind: String(r.kind) as InboxKind,
    title: String(r.title),
    detail: opt(r.detail),
    tool: opt(r.tool),
    status: String(r.status) as InboxStatus,
    comment: opt(r.comment),
    createdAt: String(r.created_at),
    resolvedAt: opt(r.resolved_at),
    blocking: Number(r.blocking) === 1,
    agentSays: opt(r.agent_says),
    longInput: Number(r.long_input) === 1,
    deliveryFailed: Number(r.delivery_failed) === 1,
    options: parseOptionsColumn(r.options),
    answer: opt(r.answer),
    ...(r.source === 'chat' ? { source: 'chat' as const } : {}),
  };
}

function parseOptionsColumn(v: unknown): string[] | null {
  if (typeof v !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) && parsed.every((o) => typeof o === 'string') ? parsed : null;
  } catch {
    return null;
  }
}

function toSessionRow(r: Row): SessionRow {
  return {
    agentId: String(r.agent_id),
    gen: Number(r.gen),
    sessionId: String(r.session_id),
    startedAt: String(r.started_at),
    endedAt: r.ended_at === null ? null : String(r.ended_at),
    reason: r.reason === null ? null : String(r.reason),
    model: r.model === null ? null : String(r.model),
    confirmed: Number(r.confirmed) === 1,
    tokensUsed: Number(r.tokens_used),
    costUsd: Number(r.cost_usd),
    cumTokens: Number(r.cum_tokens),
    cumCost: Number(r.cum_cost),
    contextTokens: Number(r.context_tokens),
    contextWindow: r.context_window === null ? null : Number(r.context_window),
  };
}
