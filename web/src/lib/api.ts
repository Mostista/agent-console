import type {
  AgentFilesResponse,
  AgentSummary,
  ImageInput,
  UploadAttachmentResponse,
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
  ResumeResponse,
  SendMessageResponse,
  SessionResponse,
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
import { USER_SECRET_HEADER } from '@console/shared';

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

// The server only accepts changes that carry this per-run secret, and only gives it to this page (same origin, through the
// Vite proxy). It is fetched once, kept in memory only, and fetched again if the server restarted and rejects it.
let secret: Promise<string> | null = null;

async function fetchSecret(): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/session');
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (!res.ok) throw new ApiRequestError('The server did not give this page a session. Reload the page.', res.status, 'no_session');
  return ((await res.json()) as SessionResponse).secret;
}

function sessionSecret(refresh = false): Promise<string> {
  if (refresh || secret === null) {
    const p = fetchSecret();
    secret = p;
    p.catch(() => {
      if (secret === p) secret = null; // try again on the next change
    });
  }
  return secret;
}

/** For tests: forget the cached secret. */
export function resetSessionSecret(): void {
  secret = null;
}

async function request<T>(method: string, url: string, body?: unknown, retried = false): Promise<T> {
  const changes = method !== 'GET';
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (changes) headers[USER_SECRET_HEADER] = await sessionSecret(retried);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (res.status === 401 && changes && !retried) {
    // The server restarted and issued a new secret: fetch it and send the change once more.
    let code = '';
    try {
      code = ((await res.clone().json()) as ApiErrorBody).error.code;
    } catch {
      /* not our error shape */
    }
    if (code === 'bad_secret') return request<T>(method, url, body, true);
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

/**
 * A request that is not JSON-in/JSON-out (a raw upload) or that reads local files (so it needs the secret on a GET too).
 * Same secret handling as `request`: fetched once, fetched again when the server restarted and rejects it.
 */
async function secretFetch(url: string, init: RequestInit, retried = false): Promise<Response> {
  const headers = { ...(init.headers as Record<string, string> | undefined), [USER_SECRET_HEADER]: await sessionSecret(retried) };
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (res.status === 401 && !retried) {
    let code = '';
    try {
      code = ((await res.clone().json()) as ApiErrorBody).error.code;
    } catch {
      /* not our error shape */
    }
    if (code === 'bad_secret') return secretFetch(url, init, true);
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let code = 'http';
    try {
      const err = (await res.json()) as ApiErrorBody;
      message = err.error.message;
      code = err.error.code;
    } catch {
      /* keep the status line */
    }
    throw new ApiRequestError(message, res.status, code);
  }
  return res;
}

/** Newest page of a transcript is requested with `before` set to this. */
export const LATEST = Number.MAX_SAFE_INTEGER;

export const api = {
  listAgents: () => request<AgentSummary[]>('GET', '/api/agents'),
  createAgent: (req: CreateAgentRequest) => request<AgentSummary>('POST', '/api/agents', req),
  updateAgent: (id: string, patch: UpdateAgentRequest) => request<UpdateAgentResponse>('PATCH', `/api/agents/${id}`, patch),
  sendMessage: (id: string, text: string, images?: ImageInput[]) =>
    request<SendMessageResponse>('POST', `/api/agents/${id}/messages`, images && images.length > 0 ? { text, images } : { text }),
  /** Saves a file in the agent's working folder (attachments/) and returns where. */
  uploadAttachment: async (id: string, file: File): Promise<UploadAttachmentResponse> => {
    const res = await secretFetch(`/api/agents/${id}/attachments`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file });
    return (await res.json()) as UploadAttachmentResponse;
  },
  /** Files and folders in the agent's working folder that match `q`, for the @ picker. */
  agentFiles: async (id: string, q: string, signal?: AbortSignal): Promise<AgentFilesResponse> => {
    const res = await secretFetch(`/api/agents/${id}/files?q=${encodeURIComponent(q)}`, { signal });
    return (await res.json()) as AgentFilesResponse;
  },
  pauseAll: () => request<PauseAllResponse>('POST', '/api/agents/pause-all'),
  /** Ends a pause-all without sending a message. */
  resume: () => request<ResumeResponse>('POST', '/api/agents/resume'),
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
  /** Pending items and the last handled ones: what the websocket sends on connect. */
  inboxSnapshot: () => request<InboxItem[]>('GET', '/api/inbox?snapshot=1'),
  retryDelivery: (id: string) => request<ResolveInboxResponse>('POST', `/api/inbox/${id}/retry-delivery`),
  resolveInbox: (id: string, decision: InboxDecision, comment: string | null, answer: string | null = null) =>
    request<ResolveInboxResponse>('POST', `/api/inbox/${id}/resolve`, { decision, ...(comment ? { comment } : {}), ...(answer ? { answer } : {}) }),
};
