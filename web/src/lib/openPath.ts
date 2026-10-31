/**
 * Opening files and folders from the chat, and loading image files through the server.
 * Browsers will not follow file:// links from an http page, so the server does it: POST /api/open {path, reveal?}.
 * The server refuses to run executables (it shows them in Explorer instead) and answers 4xx {error} for a missing path.
 */
import { useEffect, useState } from 'react';
import { USER_SECRET_HEADER } from '@console/shared';
import { useStore } from '../state/store';
import { isStaleSecret, knownSecret, onSecret, sessionSecret } from './session';

// The per-run UI secret is shared with every other call (lib/session.ts): fetched once, fetched again when the server restarted.

/** For tests. */
export { resetSessionSecret as resetOpenPathSecret } from './session';

/** The UI secret once it is known (null until then); fetches it on first use. Used to build `/api/file` URLs for <img>. */
export function useSecret(): string | null {
  const [s, setS] = useState<string | null>(knownSecret());
  useEffect(() => {
    // Follows a changed secret too (after a server restart the old one no longer loads images).
    const off = onSecret(setS);
    sessionSecret().then(setS, () => undefined);
    return off;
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
      headers: { 'content-type': 'application/json', [USER_SECRET_HEADER]: await sessionSecret(retried) },
      body: JSON.stringify(reveal ? { path, reveal: true } : { path }),
    });
  } catch {
    return { ok: false, error: 'Cannot reach the server. Is `npm run dev` running?' };
  }
  if (isStaleSecret(res.status) && !retried) return openPath(path, reveal, true);
  let body: unknown = null;
  try {
    body = await res.clone().json();
  } catch {
    /* not JSON */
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
