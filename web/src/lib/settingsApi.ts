/**
 * Small calls the Settings page and the Timeline tab make. They carry the per-run UI secret the same way api.ts does
 * (fetched once from /api/session, kept in memory, fetched again when the server restarted and rejects it).
 */
import type { ApiErrorBody, NotificationSettings, Settings, TimelineEvent, UpdateSettingsRequest } from '@console/shared';
import { USER_SECRET_HEADER } from '@console/shared';
import { ApiRequestError, isStaleSecret, sessionSecret } from './session';

/** For tests. */
export { resetSessionSecret as resetSettingsApiSecret } from './session';

async function call<T>(method: 'GET' | 'PATCH', url: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = { [USER_SECRET_HEADER]: await sessionSecret(retried) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (isStaleSecret(res.status) && !retried) return call<T>(method, url, body, true);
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

/** PATCH /api/settings. Returns the saved settings. */
const patchSettings = (patch: UpdateSettingsRequest): Promise<Settings> => call<Settings>('PATCH', '/api/settings', patch);

/** Saves the whole notification block. */
export const saveNotifications = (notifications: NotificationSettings): Promise<Settings> => patchSettings({ notifications });

/** GET /api/agents/:id/timeline: newest first. */
export async function getTimeline(agentId: string, limit = 200): Promise<TimelineEvent[]> {
  const res = await call<{ events: TimelineEvent[] }>('GET', `/api/agents/${encodeURIComponent(agentId)}/timeline?limit=${limit}`);
  return res.events;
}

/** GET /api/timeline: every agent's events in one list, newest first (the inbox column's Activity view). */
export async function getTeamTimeline(limit = 200): Promise<TimelineEvent[]> {
  const res = await call<{ events: TimelineEvent[] }>('GET', `/api/timeline?limit=${limit}`);
  return res.events;
}
