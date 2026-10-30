/**
 * Opening files and folders from the chat, and loading image files through the server.
 * Browsers will not follow file:// links from an http page, so the server does it: POST /api/open {path, reveal?}.
 * The server refuses to run executables (it shows them in Explorer instead) and answers 4xx {error} for a missing path.
 */
import { useEffect, useState } from 'react';
import { USER_SECRET_HEADER } from '@console/shared';
import type { SessionResponse } from '@console/shared';
import { useStore } from '../state/store';

// Same scheme as lib/api.ts: the per-run UI secret comes from GET /api/session (same origin), is kept in memory, and is fetched
// again when the server restarted and rejects it. api.ts keeps its copy private, so this module has its own.
let secret: Promise<string> | null = null;
let known: string | null = null;
const waiting = new Set<(s: string) => void>();

function loadSecret(refresh = false): Promise<string> {
  if (refresh || secret === null) {
    const p = (async () => {
      const res = await fetch('/api/session');
      if (!res.ok) throw new Error('The server did not give this page a session. Reload the page.');
      const s = ((await res.json()) as SessionResponse).secret;
      known = s;
      for (const fn of waiting) fn(s);
      waiting.clear();
      return s;
    })();
    secret = p;
    p.catch(() => {
      if (secret === p) secret = null;
    });
  }
  return secret;
}

/** For tests. */
export function resetOpenPathSecret(): void {
  secret = null;
  known = null;
  waiting.clear();
}

/** The UI secret once it is known (null until then); fetches it on first use. Used to build `/api/file` URLs for <img>. */
export function useSecret(): string | null {
  const [s, setS] = useState<string | null>(known);
  useEffect(() => {
    if (known !== null) {
      setS(known);
      return;
    }
    let live = true;
    const fn = (v: string) => live && setS(v);
    waiting.add(fn);
    loadSecret().catch(() => undefined);
    return () => {
      live = false;
      waiting.delete(fn);
    };
  }, []);
  return s;
}

/** URL of an image file the server serves (images only). */
export function fileUrl(path: string, uiSecret: string): string {
  return `/api/file?${new URLSearchParams({ path, s: uiSecret })}`;
}

/** The message from an error reply, in either shape the server uses: `{error: "text"}` or `{error: {code, message}}`. */
export function errorMessage(body: unknown, fallback: string): string {
  const e = (body as { error?: unknown } | null)?.error;
  if (typeof e === 'string' && e !== '') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return fallback;
}

export type OpenResult = { ok: true } | { ok: false; error: string };

/** Asks the server to open `path` in its default app (or, with `reveal`, to show it in its folder). Never throws. */
export async function openPath(path: string, reveal = false, retried = false): Promise<OpenResult> {
  let res: Response;
  try {
    res = await fetch('/api/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [USER_SECRET_HEADER]: await loadSecret(retried) },
      body: JSON.stringify(reveal ? { path, reveal: true } : { path }),
    });
  } catch {
    return { ok: false, error: 'Cannot reach the server. Is `npm run dev` running?' };
  }
  let body: unknown = null;
  try {
    body = await res.clone().json();
  } catch {
    /* not JSON */
  }
  if (res.status === 401 && !retried) {
    const e = (body as { error?: { code?: string } } | null)?.error;
    if (typeof e === 'object' && e?.code === 'bad_secret') return openPath(path, reveal, true);
  }
  if (!res.ok) return { ok: false, error: errorMessage(body, res.status === 404 ? 'That file or folder does not exist.' : `The server said ${res.status}.`) };
  return { ok: true };
}

/** Click handler helper: opens, and tells the user briefly (toast) when it did not work. */
export async function openPathWithToast(path: string, reveal = false): Promise<void> {
  const r = await openPath(path, reveal);
  if (!r.ok) useStore.getState().showToast(`Could not ${reveal ? 'show' : 'open'} ${shortName(path)}: ${r.error}`);
}

function shortName(path: string): string {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  return name ? name : path;
}
