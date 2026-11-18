import type { FastifyInstance } from 'fastify';
import type { AgentChangesResponse, AgentMessageRecord, AgentSummary, FileDiffResponse, GenerationInfo, TimelineEvent } from '@console/shared';
import type { AgentManager } from '../agent/manager.js';
import { badRequest } from '../errors.js';
import { parseMessagesQuery, parseTimelineQuery } from '../validate.js';

export interface GraphRoutesDeps {
  manager: AgentManager;
}

/**
 * The graph's routes (contract: shared/src/graph.ts): positions reset, finish and revive, the Completed shelf, the message log
 * and the timelines. All of them are the user's side (the per-run secret is checked for every change in app.ts).
 */
export async function registerGraphRoutes(app: FastifyInstance, deps: GraphRoutesDeps): Promise<void> {
  const { manager } = deps;

  // "Tidy up": forget every dragged position.
  app.post('/api/agents/positions/reset', async () => ({ cleared: manager.resetPositions() }));

  // "Mark as finished". The body is optional; `force` is needed when the agent is working (409 without it).
  app.post<{ Params: { id: string } }>('/api/agents/:id/finish', async (req): Promise<{ agent: AgentSummary }> => {
    const b = req.body;
    if (b !== undefined && b !== null && (typeof b !== 'object' || Array.isArray(b))) throw badRequest('request body must be a JSON object');
    const force = (b as { force?: unknown } | null | undefined)?.force;
    if (force !== undefined && typeof force !== 'boolean') throw badRequest('force must be true or false');
    return { agent: await manager.finishByUser(req.params.id, force === true) };
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/revive', async (req): Promise<{ agent: AgentSummary }> => ({
    agent: manager.revive(req.params.id),
  }));

  // "Remove all" on the Completed shelf: archives every finished agent. (One agent: DELETE /api/agents/:id.)
  app.post('/api/shelf/remove-all', async (): Promise<{ removed: number }> => ({ removed: await manager.removeFinished() }));

  app.get('/api/messages', async (req): Promise<{ messages: AgentMessageRecord[] }> => {
    const { a, b, limit } = parseMessagesQuery(req.query);
    return { messages: manager.messages(a, b, limit) };
  });

  app.get<{ Params: { id: string } }>('/api/agents/:id/timeline', async (req): Promise<{ events: TimelineEvent[] }> => {
    const { limit } = parseTimelineQuery(req.query);
    return { events: manager.timeline(req.params.id, limit) };
  });

  // What the agent and its workers changed (contract: shared/src/changes.ts).
  app.get<{ Params: { id: string } }>('/api/agents/:id/changes', async (req): Promise<AgentChangesResponse> => manager.changes(req.params.id));

  // Every change to one file; `path` is ChangedFile.path.
  app.get<{ Params: { id: string } }>('/api/agents/:id/changes/diff', async (req): Promise<FileDiffResponse> => {
    const p = (req.query as { path?: unknown } | undefined)?.path;
    if (typeof p !== 'string' || p.trim() === '') throw badRequest('path is required');
    return manager.fileDiff(req.params.id, p);
  });

  // The whole team's timeline, newest first.
  app.get('/api/timeline', async (req): Promise<{ events: TimelineEvent[] }> => {
    const { limit } = parseTimelineQuery(req.query);
    return { events: manager.teamTimeline(limit) };
  });

  // The handoff chain behind the gen pill (contract: GenerationInfo in shared/src/graph.ts), oldest first.
  app.get<{ Params: { id: string } }>('/api/agents/:id/generations', async (req): Promise<{ generations: GenerationInfo[] }> => ({
    generations: manager.generations(req.params.id),
  }));
}
