import type { SessionResponse } from '@console/shared';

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

/**
 * The per-run UI secret, shared by every call in lib/ (api, graphApi, settingsApi, shelfApi, openPath) and by the websocket.
 * The server only accepts changes that carry it, and only gives it to this page (same origin, through the Vite proxy).
 * It is fetched once and kept in memory. When the server restarted it has a new secret: a call that is refused (401 bad_secret,
 * or a 403 from the guards in front of it) fetches it again with `sessionSecret(true)` and is sent once more, and the socket
 * refreshes it every time it reconnects. The "Cannot reach the server" error is only shown when that fetch fails too.
 */
let secret: Promise<string> | null = null;
let known: string | null = null;
const listeners = new Set<(s: string) => void>();

async function fetchSecret(): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/session');
  } catch {
    throw new ApiRequestError('Cannot reach the server. Is `npm run dev` running?', 0, 'network');
  }
  if (!res.ok) throw new ApiRequestError('The server did not give this page a session. Reload the page.', res.status, 'no_session');
  const s = ((await res.json()) as SessionResponse).secret;
  known = s;
  for (const fn of listeners) fn(s);
  return s;
}

/** The cached secret, or a new one when `refresh` is set (after a refusal, or a reconnect) or nothing is cached yet. */
export function sessionSecret(refresh = false): Promise<string> {
  if (refresh || secret === null) {
    const p = fetchSecret();
    secret = p;
    p.catch(() => {
      if (secret === p) secret = null; // try again on the next call
    });
  }
  return secret;
}

/** True for the statuses that mean "the secret this page holds is not the server's": 401 bad_secret, or a 403 from its guards. */
export function isStaleSecret(status: number): boolean {
  return status === 401 || status === 403;
}

/** The secret once it is known (null until then). `<img>` URLs carry it, because an image request cannot send headers. */
export function knownSecret(): string | null {
  return known;
}

/** Calls `fn` whenever a secret was fetched (including a changed one). Returns the unsubscribe function. */
export function onSecret(fn: (s: string) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** For tests: forget the cached secret. */
export function resetSessionSecret(): void {
  secret = null;
  known = null;
  listeners.clear();
}
