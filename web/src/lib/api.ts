import type {
  AgentSummary,
  ApiErrorBody,
  BatchRequest,
  BatchResponse,
  CreateAgentRequest,
  CwdCheckResponse,
  InboxDecision,
  InboxItem,
  InboxStatus,
  PauseAllResponse,
  ResolveInboxResponse,
  SendMessageResponse,
  SetWorkspaceAllResponse,
  Settings,
  StatusRequestResponse,
  TalkTarget,
  TranscriptResponse,
  UpdateAgentRequest,
  UpdateAgentResponse,
  UpdateSettingsRequest,
  UsageSummary,
} from '@console/shared';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let code = 'http';
    try {
      const err = (await res.json()) as ApiErrorBody;
      message = err.error.message;
      code = err.error.code;
    } catch {
      /* the body was not our error shape: keep the status line */
    }
    throw new ApiRequestError(message, res.status, code);
  }
  return (await res.json()) as T;
}

/** Newest page of a transcript is requested with `before` set to this. */
export const LATEST = Number.MAX_SAFE_INTEGER;

export const api = {
  listAgents: () => request<AgentSummary[]>('GET', '/api/agents'),
  createAgent: (req: CreateAgentRequest) => request<AgentSummary>('POST', '/api/agents', req),
  updateAgent: (id: string, patch: UpdateAgentRequest) => request<UpdateAgentResponse>('PATCH', `/api/agents/${id}`, patch),
  sendMessage: (id: string, text: string) => request<SendMessageResponse>('POST', `/api/agents/${id}/messages`, { text }),
  pauseAll: () => request<PauseAllResponse>('POST', '/api/agents/pause-all'),
  // ---- right-click menu actions (server/src/routes/agent-actions.ts) ----
  batch: (req: BatchRequest) => request<BatchResponse>('POST', '/api/agents/batch', req),
  duplicate: (id: string) => request<AgentSummary>('POST', `/api/agents/${id}/duplicate`),
  freshSession: (id: string) => request<AgentSummary>('POST', `/api/agents/${id}/fresh-session`),
  statusRequest: (id: string) => request<StatusRequestResponse>('POST', `/api/agents/${id}/status-request`),
  talkTargets: (id: string) => request<TalkTarget[]>('GET', `/api/agents/${id}/talk-targets`),
  talk: (id: string, targetId: string, topic: string) => request<{ ok: true }>('POST', `/api/agents/${id}/talk`, { targetId, topic }),
  teamMessage: (id: string, text: string) => request<{ ok: true; recipients: number }>('POST', `/api/agents/${id}/team-message`, { text }),
  checkCwd: (path: string) => request<CwdCheckResponse>('POST', '/api/cwd/check', { path }),
  setCwd: (id: string, path: string | null, create = false) => request<UpdateAgentResponse>('POST', `/api/agents/${id}/cwd`, { path, create }),
  workspaceAll: (path: string, create = false) => request<SetWorkspaceAllResponse>('POST', '/api/workspace/all', { path, create }),
  stop: (id: string) => request<AgentSummary>('POST', `/api/agents/${id}/stop`),
  /** `before`: the newest `limit` items below that seq. `after`: items above that seq (catch-up). */
  transcript: (id: string, q: { before?: number; after?: number; limit?: number }) => {
    const params = new URLSearchParams();
    if (q.before !== undefined) params.set('before', String(q.before));
    if (q.after !== undefined) params.set('after', String(q.after));
    if (q.limit !== undefined) params.set('limit', String(q.limit));
    return request<TranscriptResponse>('GET', `/api/agents/${id}/transcript?${params}`);
  },
  getSettings: () => request<Settings>('GET', '/api/settings'),
  updateSettings: (patch: UpdateSettingsRequest) => request<Settings>('PATCH', '/api/settings', patch),
  usage: () => request<UsageSummary>('GET', '/api/usage'),
  inbox: (status?: InboxStatus) => request<InboxItem[]>('GET', status ? `/api/inbox?status=${status}` : '/api/inbox'),
  resolveInbox: (id: string, decision: InboxDecision, comment: string | null) =>
    request<ResolveInboxResponse>('POST', `/api/inbox/${id}/resolve`, { decision, ...(comment ? { comment } : {}) }),
};
