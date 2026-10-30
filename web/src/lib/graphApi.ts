/**
 * The graph's server calls (phase 4): save a dragged position, "Tidy up", and the messages two agents exchanged.
 * Same secret handling as api.ts: the per-run UI secret is fetched once from /api/session and sent as x-console-secret;
 * it is fetched again when the server restarted and rejects it.
 */
import type { AgentMessageRecord, ApiErrorBody, SessionResponse, UpdateAgentResponse } from '@console/shared';
import { USER_SECRET_HEADER } from '@console/shared';
import type { AgentPosition } from '@console/shared';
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

async function call<T>(method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { [USER_SECRET_HEADER]: await sessionSecret(retried) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
    if (code === 'bad_secret') return call<T>(method, url, body, true);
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

/** Remembers where the user dropped an agent. `null` clears it (the agent goes back to the automatic layout). */
export function savePosition(agentId: string, position: AgentPosition | null): Promise<UpdateAgentResponse> {
  return call<UpdateAgentResponse>('PATCH', `/api/agents/${encodeURIComponent(agentId)}`, { position });
}

/** "Tidy up": forget every saved position. */
export function resetPositions(): Promise<unknown> {
  return call<unknown>('POST', '/api/agents/positions/reset');
}

/** The messages two agents exchanged, newest first, both directions. */
export async function fetchPairMessages(a: string, b: string, limit = 50): Promise<AgentMessageRecord[]> {
  const params = new URLSearchParams({ a, b, limit: String(limit) });
  const res = await call<{ messages: AgentMessageRecord[] }>('GET', `/api/messages?${params}`);
  return res.messages;
}
