/**
 * Talks to the isolated console server: REST with the per-run UI secret, and /ws for live agent state.
 *
 * The UI secret is only served to requests addressed to the web app's host (`127.0.0.1:<web port>`), which in the real app is
 * the Vite proxy. There is no Vite here, so the harness sends GET /api/session straight to the server with that Host header
 * (node:http, because fetch does not let a script set Host). The server's CONSOLE_WEB_PORT is set to match.
 */
import fs from 'node:fs';
import http from 'node:http';
import type { MilestoneSnapshot } from './types.js';
import { snapshotOf } from './milestones.js';
import {
  USER_SECRET_HEADER,
  type AgentSummary,
  type CreateAgentRequest,
  type InboxItem,
  type ResolveInboxRequest,
  type ResolveInboxResponse,
  type SendMessageResponse,
  type ServerMessage,
  type SessionResponse,
  type TimelineEvent,
  type TranscriptItem,
  type TranscriptResponse,
} from '@console/shared';

class ApiFailure extends Error {
  constructor(
    readonly method: string,
    readonly url: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`${method} ${url} -> ${status} ${body.slice(0, 300)}`);
  }
}

/** GET with a custom Host header. */
function getWithHost(port: number, urlPath: string, host: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET', headers: { host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

export class ConsoleClient {
  readonly base: string;
  private secret: string | null = null;
  private ws: WebSocket | null = null;
  /** Live agent state from /ws (and from polling). */
  readonly agents = new Map<string, AgentSummary>();
  /** Every inbox item seen on /ws (latest state), by id. */
  readonly inbox = new Map<string, InboxItem>();
  /** Appends every ServerMessage (except streaming deltas) to a jsonl file when set. */
  private eventLog: number | null = null;
  private closing = false;

  constructor(
    readonly port: number,
    readonly webPort: number,
  ) {
    this.base = `http://127.0.0.1:${port}`;
  }

  async fetchSecret(): Promise<string> {
    const res = await getWithHost(this.port, '/api/session', `127.0.0.1:${this.webPort}`);
    if (res.status !== 200) throw new Error(`GET /api/session -> ${res.status} ${res.body.slice(0, 200)}`);
    this.secret = (JSON.parse(res.body) as SessionResponse).secret;
    return this.secret;
  }

  async api<T>(method: string, urlPath: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') {
      this.secret ??= await this.fetchSecret();
      headers[USER_SECRET_HEADER] = this.secret;
    }
    const res = await fetch(`${this.base}${urlPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new ApiFailure(method, urlPath, res.status, text);
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  // ---- typed calls ----

  createAgent(req: CreateAgentRequest): Promise<AgentSummary> {
    return this.api('POST', '/api/agents', req);
  }

  setCwd(id: string, folder: string): Promise<{ agent: AgentSummary }> {
    return this.api('POST', `/api/agents/${id}/cwd`, { path: folder, create: true });
  }

  send(id: string, text: string): Promise<SendMessageResponse> {
    return this.api('POST', `/api/agents/${id}/messages`, { text });
  }

  /** The user's answer to an inbox item (docs/interaction-spec.md: accept + answer, veto = skip, approve / deny for prompts). */
  resolveInbox(itemId: string, body: ResolveInboxRequest): Promise<ResolveInboxResponse> {
    return this.api('POST', `/api/inbox/${itemId}/resolve`, body);
  }

  /** The whole inbox over REST (the ws can lag): the safety net next to `inbox`. */
  async refreshInbox(): Promise<void> {
    for (const item of await this.api<InboxItem[]>('GET', '/api/inbox')) this.inbox.set(item.id, item);
  }

  /** Items of these agents, oldest first. */
  inboxOf(agentIds: ReadonlySet<string>): InboxItem[] {
    return [...this.inbox.values()].filter((i) => agentIds.has(i.agentId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** The user's Revive button (POST /api/agents/:id/revive, routes/graph.ts): back from the shelf, same session. */
  revive(id: string): Promise<{ agent: AgentSummary }> {
    return this.api('POST', `/api/agents/${id}/revive`, {});
  }

  /** The agent's journal (GET /api/agents/:id/timeline, newest 500 at most). */
  async timeline(id: string): Promise<TimelineEvent[]> {
    return (await this.api<{ events: TimelineEvent[] }>('GET', `/api/agents/${id}/timeline?limit=500`)).events;
  }

  stop(id: string): Promise<unknown> {
    return this.api('POST', `/api/agents/${id}/stop`, {});
  }

  listAgents(): Promise<AgentSummary[]> {
    return this.api('GET', '/api/agents');
  }

  /** The whole transcript of an agent (pages of 1000 until exhausted). */
  async transcript(id: string): Promise<TranscriptItem[]> {
    const all: TranscriptItem[] = [];
    let after = 0;
    for (;;) {
      const page = await this.api<TranscriptResponse>('GET', `/api/agents/${id}/transcript?after=${after}&limit=1000`);
      all.push(...page.items);
      const last = page.items[page.items.length - 1];
      if (!last || page.items.length < 1000) break;
      after = last.seq;
    }
    return all;
  }

  // ---- websocket ----

  /** Connects /ws and keeps `agents` current. Resolves once the server's hello arrived. */
  connect(eventLogFile?: string): Promise<void> {
    if (eventLogFile) this.eventLog = fs.openSync(eventLogFile, 'a');
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
      this.ws = ws;
      let opened = false;
      ws.addEventListener('message', (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'hello' && !opened) {
          opened = true;
          resolve();
        }
        this.apply(msg);
      });
      ws.addEventListener('error', () => {
        if (!opened) reject(new Error('could not open /ws'));
      });
      ws.addEventListener('close', () => {
        if (!this.closing && !opened) reject(new Error('/ws closed before hello'));
      });
    });
  }

  /** Every change of an agent's milestones as the server showed it, per agent id: the source of the milestone criteria. */
  readonly milestoneLog = new Map<string, MilestoneSnapshot[]>();
  private readonly milestoneKey = new Map<string, string>();

  private noteMilestones(agent: AgentSummary): void {
    const m = agent.status.board;
    const key = JSON.stringify(m ?? null);
    if (this.milestoneKey.get(agent.config.id) === key) return;
    this.milestoneKey.set(agent.config.id, key);
    if (!m) return;
    const list = this.milestoneLog.get(agent.config.id) ?? [];
    list.push({ at: new Date().toISOString(), ...snapshotOf(m) });
    this.milestoneLog.set(agent.config.id, list);
  }

  private apply(msg: ServerMessage): void {
    if (msg.type === 'snapshot') {
      // The state sent on connect: same as one agent.updated per agent and one inbox.updated per item.
      for (const agent of msg.agents) {
        this.agents.set(agent.config.id, agent);
        this.noteMilestones(agent);
      }
      for (const item of msg.inbox) this.inbox.set(item.id, item);
    }
    if (msg.type === 'agent.updated') {
      this.agents.set(msg.agent.config.id, msg.agent);
      this.noteMilestones(msg.agent);
    }
    if (msg.type === 'agent.removed') this.agents.delete(msg.agentId);
    else if (msg.type === 'inbox.updated') this.inbox.set(msg.item.id, msg.item);
    if (this.eventLog !== null && msg.type !== 'transcript.delta' && msg.type !== 'transcript.deltas' && msg.type !== 'usage.updated') {
      fs.writeSync(this.eventLog, JSON.stringify({ t: new Date().toISOString(), ...msg }) + '\n');
    }
  }

  /** Re-reads every agent over REST (the ws can lag or drop): the safety net for the wait loop. */
  async refresh(): Promise<void> {
    for (const a of await this.listAgents()) {
      this.agents.set(a.config.id, a);
      this.noteMilestones(a);
    }
  }

  /** The agent plus everything that reports a `spawnedBy` to it, from the latest known state. */
  subagentsOf(orchestratorId: string): AgentSummary[] {
    return [...this.agents.values()].filter((a) => a.config.spawnedBy === orchestratorId);
  }

  close(): void {
    this.closing = true;
    this.ws?.close();
    if (this.eventLog !== null) fs.closeSync(this.eventLog);
    this.eventLog = null;
  }
}
