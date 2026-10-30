/**
 * Calls for finishing, reviving and clearing the Completed shelf (routes in shared/src/graph.ts). Same per-run UI secret
 * handling as api.ts: fetched once from the web origin, kept in memory, fetched again when the server restarted.
 */
import type { AgentSummary, ApiErrorBody, FinishAgentRequest, SessionResponse } from '@console/shared';
import { USER_SECRET_HEADER } from '@console/shared';
import { ApiRequestError } from './api';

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
      if (secret === p) secret = null;
    });
  }
  return secret;
}

/** For tests: forget the cached secret. */
export function resetShelfSecret(): void {
  secret = null;
}

async function post<T>(url: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { [USER_SECRET_HEADER]: await sessionSecret(retried) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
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
    if (code === 'bad_secret') return post<T>(url, body, true);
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
  return (await res.json()) as T;
}

export const shelfApi = {
  /** "Mark as finished". `force` stops a working agent's current turn first; without it a working agent answers 409. */
  finish: (id: string, req: FinishAgentRequest = {}) => post<{ agent: AgentSummary }>(`/api/agents/${id}/finish`, req),
  /** Back on the graph, same conversation. */
  revive: (id: string) => post<{ agent: AgentSummary }>(`/api/agents/${id}/revive`),
  /** Archives every finished agent. */
  removeAll: () => post<{ removed: number }>('/api/shelf/remove-all'),
};
