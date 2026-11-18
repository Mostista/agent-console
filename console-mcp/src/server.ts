import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';

/**
 * The agents' only link to the dashboard. Each tool turns into one authenticated HTTP call to the console server.
 * Every token counts: one-line descriptions, flat schemas, enums, and "ok"/ids as replies.
 */

export interface ConsoleMcpOptions {
  agentId: string;
  /** Console server base URL, http://127.0.0.1:<port>. */
  baseUrl: string;
  /** This agent's secret, issued by the server at launch. */
  token: string;
  /** List the permission prompt tool `approve`. Only needed when the global permission mode is not bypassPermissions. */
  includeApprove?: boolean;
  /** A worker (spawned, or a member the user made under an orchestrator): it gets only `request` (to its parent) and `board` (to update the items it owns), plus `approve` when includeApprove is set. */
  worker?: boolean;
  /** A top-level agent whose role is orchestrator: it also gets `spawn` and `team`. */
  orchestrator?: boolean;
  fetch?: typeof fetch;
  /** Wait per long-poll request while a permission prompt is open. */
  approveWaitMs?: number;
}

const str = { type: 'string' } as const;

/** Reply of `spawn` and `team` to a top-level agent that is not an orchestrator (the server answers the same). */
export const NOT_ORCHESTRATOR = 'error: only an orchestrator can spawn workers';
/** The tools only an orchestrator is offered. */
const ORCHESTRATOR_ONLY = new Set(['spawn', 'team']);

/** One `update` entry: the item by id, then what changes. Kept flat (no nested `properties`) by listing the keys in the description. */
const boardUpdate = { type: 'object', description: '{id, status?, owner?: agent name, note?: one line}' } as const;

/** The `board` tool: add items any time, update status/owner/note by id, drop, order. Workers get the `update` half only. */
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
    description: 'Ask the user; never blocks. One decision each; options (kind question only) for real choices.',
    inputSchema: {
      type: 'object',
      properties: { title: str, detail: str, kind: { type: 'string', enum: ['approval', 'question', 'suggestion'] }, options: { type: 'array', items: str } },
      required: ['title', 'kind'],
    },
  },
  {
    name: 'message',
    description: 'Message another agent by name or id. Who you may message is set by the user; a refusal says why.',
    inputSchema: {
      type: 'object',
      properties: { to: str, text: str, owns: { type: 'array', items: str, description: 'more files your worker may write from now on' } },
      required: ['to', 'text'],
    },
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
        owns: { type: 'array', items: str, description: 'files it writes, or []' },
        items: { type: 'array', items: str, description: 'board ids' },
      },
      required: ['name', 'task', 'owns'],
    },
  },
  {
    name: 'team',
    description: 'Your workers: state, tokens, time. retire: workers you no longer need now (deliver retires the rest). Message a retired worker to revive it.',
    inputSchema: { type: 'object', properties: { retire: { type: 'array', items: str } } },
  },
  {
    name: 'handoff_note',
    description: 'Save your handoff note when asked.',
    inputSchema: { type: 'object', properties: { text: str }, required: ['text'] },
  },
  {
    name: 'deliver',
    description: 'Hand in the result of this round, checked the way the user will use it. You stay on.',
    inputSchema: {
      type: 'object',
      properties: {
        outcome: { type: 'string', description: '1-2 short sentences' },
        decisions: { type: 'array', items: str },
        next: { type: 'array', items: str, description: 'what you would do next, most valuable first; [] when nothing is worth doing' },
      },
      required: ['outcome', 'next'],
    },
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

/**
 * The tools an agent sees: the worker's `request` and `board` (workers); every console tool (a top-level orchestrator); the console
 * tools without `spawn` and `team` (any other top-level agent). Plus `approve` when a person answers permission prompts.
 */
export function listedTools(options: Pick<ConsoleMcpOptions, 'includeApprove' | 'worker' | 'orchestrator'>): Tool[] {
  const own = options.worker ? [WORKER_REQUEST_TOOL, WORKER_BOARD_TOOL] : options.orchestrator ? TOOLS : TOOLS.filter((t) => !ORCHESTRATOR_ONLY.has(t.name));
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
        case 'spawn':
        case 'team':
          if (options.worker) return text(`error: unknown tool ${name}`, true);
          if (!options.orchestrator) return text(NOT_ORCHESTRATOR, true);
          return text((await call<{ text: string }>('POST', `/api/console/${name}`, args)).text);
        case 'message':
        case 'deliver':
          if (options.worker) return text(`error: unknown tool ${name}`, true);
          return text((await call<{ text: string }>('POST', `/api/console/${name}`, args)).text);
        case 'handoff_note':
          if (options.worker) return text(`error: unknown tool ${name}`, true);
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
