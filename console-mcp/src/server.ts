import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';

/**
 * The agents' only link to the dashboard (BUILD-PLAN 2.2). Each tool turns into one authenticated HTTP call to the
 * console server. Every token counts: one-line descriptions, flat schemas, enums, and "ok"/ids as replies.
 */

export interface ConsoleMcpOptions {
  agentId: string;
  /** Console server base URL, http://127.0.0.1:<port>. */
  baseUrl: string;
  /** This agent's secret, issued by the server at launch. */
  token: string;
  /** List the permission prompt tool `approve`. Only needed when the global permission mode is not bypassPermissions. */
  includeApprove?: boolean;
  /** A worker (spawned subagent): it gets only `request` (to its parent; docs/autonomy-plan.md T3) and `board` (to update the items it owns; looping-plan T8), plus `approve` when includeApprove is set. */
  subagent?: boolean;
  /** The spawn kinds switched on besides `build` (settings reviewWorkers -> 'review', testWriter -> 'tests'); the `kind` field is listed only when there is one, so an orchestrator never asks for a kind the console refuses (cycle 3 block A: every fixit run lost two spawn calls to refusals). */
  kinds?: readonly SpawnKind[];
  fetch?: typeof fetch;
  /** Wait per long-poll request while a permission prompt is open. */
  approveWaitMs?: number;
}

const str = { type: 'string' } as const;

/** The optional worker kinds a `spawn` may name besides `build`. */
export type SpawnKind = 'review' | 'tests';
/** What each optional kind does, one clause each; the listed description joins the clauses of the kinds that are on. */
const KIND_CLAUSES: Record<SpawnKind, string> = {
  review: 'review: read-only, answers PASS or FIX',
  tests: 'tests: writes the acceptance script, its Check becomes the gate',
};

/**
 * The `spawn` tool with only the kinds that are on: no `kind` field at all when none is (the default), else the enum of `build` plus
 * those kinds and a description of just them. The kinds come from the settings at launch (CONSOLE_KINDS), so an orchestrator is never
 * offered a kind the console would refuse.
 */
export function spawnTool(kinds: readonly SpawnKind[] = []): Tool {
  const full = TOOLS.find((t) => t.name === 'spawn')!;
  const { kind: _kind, ...rest } = full.inputSchema.properties as Record<string, object>;
  const on = (['review', 'tests'] as const).filter((k) => kinds.includes(k));
  const properties = on.length === 0 ? rest : { ...rest, kind: { type: 'string', enum: ['build', ...on], description: on.map((k) => KIND_CLAUSES[k]).join('; ') } };
  return { ...full, inputSchema: { ...full.inputSchema, properties } };
}

const boardStatus = { type: 'string', enum: ['todo', 'doing', 'done', 'blocked', 'dropped'] } as const;
/** One `update` entry: the item by id, then what changes. Kept flat (no nested `properties`) by listing the keys in the description. */
const boardUpdate = { type: 'object', description: '{id, status?, owner?: agent name, note?: one line}' } as const;

/** The `board` tool (docs/looping-plan.md 3.1): add items any time, update status/owner/note by id, drop, order. Workers get the `update` half only. */
export const BOARD_TOOL: Tool = {
  name: 'board',
  description: 'Your work items. add: titles any time; update: {id,status,owner,note} (blocked needs a note); drop/order: ids. Reply: done/total.',
  inputSchema: {
    type: 'object',
    properties: { add: { type: 'array', items: str }, update: { type: 'array', items: boardUpdate }, drop: { type: 'array', items: str }, order: { type: 'array', items: str } },
  },
};

/** The same tool for a worker: it may only update the items its parent assigned to it (the server enforces the owner rule). */
export const WORKER_BOARD_TOOL: Tool = {
  name: 'board',
  description: 'Update the board items you own: status (doing, done, blocked with a note) and note, by id.',
  inputSchema: { type: 'object', properties: { update: { type: 'array', items: { type: 'object', description: '{id, status?, note?}' } } }, required: ['update'] },
};

export const TOOLS: Tool[] = [
  BOARD_TOOL,
  {
    name: 'request',
    description: 'Ask the user (or your orchestrator); never blocks. One decision each; options (kind question only) for real choices.',
    inputSchema: {
      type: 'object',
      properties: { title: str, detail: str, kind: { type: 'string', enum: ['approval', 'question', 'suggestion'] }, options: { type: 'array', items: str } },
      required: ['title', 'kind'],
    },
  },
  {
    name: 'message',
    description: 'Message another agent by name or id. Who you may message is set by the user; a refusal says why.',
    inputSchema: { type: 'object', properties: { to: str, text: str }, required: ['to', 'text'] },
  },
  {
    name: 'spawn',
    description: 'Start a worker on a full brief.',
    inputSchema: {
      type: 'object',
      properties: {
        name: str,
        task: {
          type: 'string',
          description:
            'The full brief: goal, folder and files, rules, how to verify, what done looks like, what to report back. The worker keeps working until it is done, then its report arrives as a message; send it follow-ups with `message`.',
        },
        model: { type: 'string', enum: ['haiku', 'sonnet'] },
        maxTurns: { type: 'integer' },
        goal: str,
        owns: { type: 'array', items: str, description: 'files it writes' },
        given: { type: 'string', description: 'decided facts' },
        done: { type: 'array', items: str, description: '2-6 bullets' },
        check: { type: 'string', description: 'shell command' },
        items: { type: 'array', items: str, description: 'board ids' },
        kind: {
          type: 'string',
          enum: ['build', 'review', 'tests'],
          description: 'review: read-only, answers PASS or FIX; tests: writes the acceptance script, its Check becomes the gate',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'team',
    description: 'Your workers: state, tokens, time. retire: names whose piece is done (their last report becomes their outcome). Message a retired worker to revive it.',
    inputSchema: { type: 'object', properties: { retire: { type: 'array', items: str }, shapes: { type: 'boolean', description: 'return the three team shapes' } } },
  },
  {
    name: 'handoff_note',
    description: 'Save your handoff note when asked.',
    inputSchema: { type: 'object', properties: { text: str }, required: ['text'] },
  },
  {
    name: 'finish',
    description: 'Call when your task is fully done.',
    inputSchema: { type: 'object', properties: { outcome: { type: 'string', description: '1-2 short sentences' }, decisions: { type: 'array', items: str } }, required: ['outcome'] },
  },
];

/**
 * The one console tool a worker has: a question or approval for its parent (never a suggestion, never the user). The server routes it as
 * "[request from <name>]" and the parent answers with `message`. Kept tiny: it is in every worker's context on every request.
 */
export const WORKER_REQUEST_TOOL: Tool = {
  name: 'request',
  description: 'Ask your parent; never blocks. One decision each; options (kind question only) for real choices.',
  inputSchema: {
    type: 'object',
    properties: { title: str, detail: str, kind: { type: 'string', enum: ['question', 'approval'] }, options: { type: 'array', items: str } },
    required: ['title', 'kind'],
  },
};

export const APPROVE_TOOL: Tool = {
  name: 'approve',
  description: 'Internal: permission prompt handler.',
  inputSchema: { type: 'object', properties: { tool_name: str, input: { type: 'object' }, tool_use_id: str }, required: ['tool_name', 'input'] },
};

type Args = Record<string, unknown>;
type TextResult = CallToolResult;

const text = (t: string, isError = false): TextResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The tools an agent sees: the console tools (top-level agents) or the worker's `request` and `board` (subagents), plus `approve` when a person answers permission prompts. */
export function listedTools(options: Pick<ConsoleMcpOptions, 'includeApprove' | 'subagent' | 'kinds'>): Tool[] {
  const own = options.subagent ? [WORKER_REQUEST_TOOL, WORKER_BOARD_TOOL] : TOOLS.map((t) => (t.name === 'spawn' ? spawnTool(options.kinds) : t));
  return options.includeApprove ? [...own, APPROVE_TOOL] : own;
}

export function createServer(options: ConsoleMcpOptions): Server {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/$/, '');
  const headers = { 'content-type': 'application/json', 'x-agent-id': options.agentId, 'x-agent-token': options.token };

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await doFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) throw new Error(`console server said ${res.status}`);
    return (await res.json()) as T;
  }

  /** Permission prompt: open the card, then long-poll until the user answers. Returns the JSON text Claude Code expects. */
  async function approve(args: Args): Promise<TextResult> {
    const deny = (message: string) => text(JSON.stringify({ behavior: 'deny', message }));
    let id: string;
    try {
      id = (await call<{ id: string }>('POST', '/api/console/approve', args)).id;
    } catch {
      return deny('The console could not be reached, so the action was not approved.');
    }
    let failures = 0;
    for (;;) {
      try {
        const res = await call<{ done: boolean; result?: unknown }>('GET', `/api/console/approve/${id}?waitMs=${options.approveWaitMs ?? 25_000}`);
        if (res.done) return text(JSON.stringify(res.result));
        failures = 0;
      } catch {
        if (++failures >= 5) return deny('The console stopped answering, so the action was not approved.');
        await sleep(1000);
      }
    }
  }

  const server = new Server({ name: 'console', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listedTools(options) }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Args;
    try {
      switch (name) {
        case 'board':
          // Workers too: the server applies the owner rule (a worker may only update the items it owns on its parent's board).
          return text((await call<{ text: string }>('POST', '/api/console/board', args)).text);
        case 'request':
          // The same endpoint for both: the server routes a worker's request to its parent and limits its kinds.
          return text((await call<{ text: string }>('POST', '/api/console/request', args)).text);
        case 'message':
        case 'spawn':
        case 'team':
        case 'finish':
          if (options.subagent) return text(`error: unknown tool ${name}`, true);
          return text((await call<{ text: string }>('POST', `/api/console/${name}`, args)).text);
        case 'handoff_note':
          if (options.subagent) return text(`error: unknown tool ${name}`, true);
          return text((await call<{ text: string }>('POST', '/api/console/handoff-note', args)).text);
        case 'approve':
          if (!options.includeApprove) return text(`error: unknown tool ${name}`, true);
          return await approve(args);
        default:
          return text(`error: unknown tool ${name}`, true);
      }
    } catch (err) {
      return text(`error: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  });
  return server;
}
