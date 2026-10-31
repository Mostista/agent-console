import type { FastifyInstance } from 'fastify';
import {
  STATUS_REQUEST_PROMPT,
  formatTalkInstruction,
  formatTeamInstruction,
  type AgentSummary,
  type BatchResponse,
  type BatchResult,
  type CwdCheckResponse,
  type SetWorkspaceAllResponse,
  type MessagePolicy,
  type StatusRequestResponse,
  type UpdateAgentResponse,
} from '@console/shared';
import type { AgentManager } from '../agent/manager.js';
import { messageDenial, type RoutingAgent } from '../console/routing.js';
import type { ConsoleService } from '../console/service.js';
import { ApiError, badRequest } from '../errors.js';
import { parseSendMessage, parseUpdateAgent } from '../validate.js';
import { checkCwd, ensureCwd } from './cwd.js';

export interface AgentActionsDeps {
  manager: AgentManager;
  console: ConsoleService;
  sprites: readonly string[];
  /** How long a status update may take before the request gives up. Default 90 s. */
  statusTimeoutMs?: number;
  /** Poll interval while waiting for the reply. Default 200 ms. */
  statusPollMs?: number;
}

type Body = Record<string, unknown>;

function asBody(body: unknown): Body {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('request body must be a JSON object');
  return body as Body;
}

function str(b: Body, field: string, max: number): string {
  const v = b[field];
  if (typeof v !== 'string' || v.trim() === '') throw badRequest(`${field} must be a non-empty string`);
  if (v.length > max) throw badRequest(`${field} is too long (max ${max} characters)`);
  return v.trim();
}

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Why `me` may not message `target`, worded for the person looking at the dialog (the routing rules' own text is
 * addressed to the agent). Null when the rules allow it. The decision itself is messageDenial's.
 */
export function talkDenial(me: RoutingAgent, target: RoutingAgent, policy: MessagePolicy, agents: readonly RoutingAgent[]): string | null {
  if (messageDenial(me, target, policy, agents) === null) return null;
  return me.reportsTo === null
    ? `${me.name} has no orchestrator to talk through. Set one with Organise > Reports to.`
    : policy === 'orchestrator'
      ? `${me.name} can only message the orchestrator it reports to.`
      : `${me.name} can only message its own team (its orchestrator and agents under the same one).`;
}

/**
 * Waits for the agent's reply to a status-update prompt that was just sent: the first turn_end after the echoed
 * user message. Polls the stored transcript, so it needs nothing from the manager beyond `transcript`.
 * Returns null on timeout.
 */
export async function waitForReply(
  manager: Pick<AgentManager, 'transcript'>,
  agentId: string,
  prompt: string,
  afterSeq: number,
  timeoutMs: number,
  pollMs: number,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  let cursor = afterSeq;
  let seenPrompt = false;
  let lastText = '';
  for (;;) {
    const { items } = manager.transcript(agentId, cursor, 500);
    for (const item of items) {
      cursor = item.seq;
      if (item.parentToolUseId) continue;
      if (!seenPrompt) {
        if (item.kind === 'user_message' && item.text.trim() === prompt) seenPrompt = true;
        continue;
      }
      if (item.kind === 'assistant_text') lastText = item.text;
      else if (item.kind === 'turn_end') return (item.resultText.trim() || lastText.trim() || '(no reply)').split('\n')[0]!.trim();
      else if (item.kind === 'error') return `Error: ${item.message}`;
    }
    if (Date.now() >= deadline) return null;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** The right-click menu endpoints. Registered with one line in app.ts; everything else lives here. */
export async function registerAgentActions(app: FastifyInstance, deps: AgentActionsDeps): Promise<void> {
  const { manager, console: consoleSvc, sprites } = deps;

  const send = (id: string, text: string) => {
    manager.sendMessage(id, text);
    consoleSvc.noteUserMessage(id);
  };

  // ---- batch first: registered before the :id routes ----
  app.post('/api/agents/batch', async (req): Promise<BatchResponse> => {
    const b = asBody(req.body);
    if (!Array.isArray(b.ids) || b.ids.length === 0 || b.ids.length > 100 || b.ids.some((i) => typeof i !== 'string')) {
      throw badRequest('ids must be a list of 1-100 agent ids');
    }
    const ids = [...new Set(b.ids as string[])];
    const action = b.action;
    // Validate the shared argument once, so a bad request fails as a whole instead of once per agent.
    let run: (id: string) => Promise<void> | void;
    switch (action) {
      case 'pause':
        run = (id) => void manager.pause(id);
        break;
      case 'resume':
        run = (id) => void manager.resume(id);
        break;
      case 'stop':
        run = async (id) => {
          manager.refuseIfExternal(id, 'stopped');
          await manager.stop(id);
        };
        break;
      case 'delete':
        run = (id) => manager.archiveAgent(id);
        break;
      case 'update': {
        const patch = parseUpdateAgent(b.patch, sprites);
        run = (id) => void manager.updateAgent(id, patch);
        break;
      }
      case 'cwd': {
        const folder = b.path === null ? null : ensureCwd(b.path, b.create === true);
        run = (id) => void manager.setCwd(id, folder);
        break;
      }
      case 'message': {
        const text = parseSendMessage({ text: b.text });
        run = (id) => send(id, text);
        break;
      }
      default:
        throw badRequest('action must be one of: pause, resume, stop, delete, update, cwd, message');
    }
    const results: BatchResult[] = [];
    for (const id of ids) {
      try {
        await run(id);
        results.push({ id, ok: true, error: null });
      } catch (e) {
        results.push({ id, ok: false, error: errMessage(e) });
      }
    }
    return { results };
  });

  // ---- working folders ----
  app.post('/api/cwd/check', async (req): Promise<CwdCheckResponse> => checkCwd(asBody(req.body).path));

  // Empty-canvas menu: the global workspace folder, and every per-agent override cleared.
  app.post('/api/workspace/all', async (req): Promise<SetWorkspaceAllResponse> => {
    const b = asBody(req.body);
    const folder = ensureCwd(b.path, b.create === true);
    manager.updateSettings({ workspaceDir: folder });
    return { cleared: manager.clearAllCwd() };
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/cwd', async (req): Promise<UpdateAgentResponse> => {
    const b = asBody(req.body);
    const folder = b.path === null ? null : ensureCwd(b.path, b.create === true);
    return manager.setCwd(req.params.id, folder);
  });

  // ---- session ----
  app.post<{ Params: { id: string } }>('/api/agents/:id/pause', async (req): Promise<AgentSummary> => manager.pause(req.params.id));
  app.post<{ Params: { id: string } }>('/api/agents/:id/resume', async (req): Promise<AgentSummary> => manager.resume(req.params.id));
  app.post<{ Params: { id: string } }>('/api/agents/:id/fresh-session', async (req): Promise<AgentSummary> => {
    manager.refuseIfExternal(req.params.id, 'restarted with a fresh session');
    return manager.freshSession(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/duplicate', async (req, reply) => {
    const copy = manager.duplicateAgent(req.params.id);
    return reply.status(201).send(copy);
  });

  app.delete<{ Params: { id: string } }>('/api/agents/:id', async (req) => {
    await manager.archiveAgent(req.params.id);
    return { ok: true };
  });

  // ---- talk ----

  /** Everyone this agent may message, with the routing rule's reason when it may not. */
  app.get<{ Params: { id: string } }>('/api/agents/:id/talk-targets', async (req) => {
    const me = manager.getAgent(req.params.id).config;
    const policy = manager.getSettings().messagePolicy;
    const all = manager.listAgents().map((a) => a.config);
    return manager
      .listAgents()
      .filter((a) => a.config.id !== me.id && !a.finished)
      .map((a) => {
        const denial = talkDenial(me, a.config, policy, all);
        return { id: a.config.id, name: a.config.name, allowed: denial === null, reason: denial };
      });
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/talk', async (req) => {
    const b = asBody(req.body);
    const targetId = str(b, 'targetId', 100);
    const topic = str(b, 'topic', 2000);
    const me = manager.getAgent(req.params.id).config;
    const target = manager.getAgent(targetId).config;
    const denial = talkDenial(me, target, manager.getSettings().messagePolicy, manager.listAgents().map((a) => a.config));
    if (denial !== null) throw new ApiError(409, 'not_allowed', denial);
    send(me.id, formatTalkInstruction(target.name, topic));
    return { ok: true };
  });

  /** Orchestrators only: tells the orchestrator to message every agent that reports to it. */
  app.post<{ Params: { id: string } }>('/api/agents/:id/team-message', async (req) => {
    const text = str(asBody(req.body), 'text', 4000);
    const me = manager.getAgent(req.params.id).config;
    if (me.role !== 'orchestrator') throw new ApiError(409, 'not_orchestrator', 'Only an orchestrator has a team.');
    const team = manager.listAgents().filter((a) => a.config.reportsTo === me.id);
    if (team.length === 0) throw new ApiError(409, 'no_team', 'No agent reports to this orchestrator yet.');
    send(me.id, formatTeamInstruction(team.map((a) => a.config.name), text));
    return { ok: true, recipients: team.length };
  });

  // ---- status update ----
  app.post<{ Params: { id: string } }>('/api/agents/:id/status-request', async (req): Promise<StatusRequestResponse> => {
    manager.refuseIfExternal(req.params.id, 'asked for a status update (it answers when it chooses to)');
    const agent = manager.getAgent(req.params.id);
    if (agent.status.paused) throw new ApiError(409, 'paused', 'This agent is paused. Resume it first.');
    const timeoutMs = deps.statusTimeoutMs ?? 90_000;
    const after = manager.transcript(agent.config.id, 0, 1).lastSeq;
    manager.sendMessage(agent.config.id, STATUS_REQUEST_PROMPT);
    const text = await waitForReply(manager, agent.config.id, STATUS_REQUEST_PROMPT, after, timeoutMs, deps.statusPollMs ?? 200);
    if (text === null) throw new ApiError(504, 'timeout', `No reply within ${Math.round(timeoutMs / 1000)} seconds.`);
    return { text };
  });
}
