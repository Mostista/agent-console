import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import { api, ApiRequestError } from './api';
import { isStaleSecret, knownSecret, onSecret, resetSessionSecret, sessionSecret } from './session';
import { saveNotifications } from './settingsApi';
import { shelfApi } from './shelfApi';
import { fetchPairMessages, savePosition } from './graphApi';
import { openPath } from './openPath';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refused = (status: number, code = 'bad_secret') => json({ error: { code, message: 'refused' } }, status);
const sentSecret = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.['x-console-secret'];

/** A server whose current secret is `state.secret`: it answers /api/session with it and accepts a change only if it carries it. */
function server(state: { secret: string; sessionDown?: boolean }, refusal: () => Response = () => refused(401)) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/session') {
      if (state.sessionDown) throw new TypeError('Failed to fetch');
      return json({ secret: state.secret });
    }
    return sentSecret(init) === state.secret ? json({ released: 1, ok: true, events: [], agent: {}, notifications: DEFAULT_NOTIFICATIONS }) : refusal();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
type Fn = ReturnType<typeof server>;
const to = (fn: Fn, url: string) => fn.mock.calls.filter(([u]) => u === url);

beforeEach(() => resetSessionSecret());
afterEach(() => vi.unstubAllGlobals());

describe('isStaleSecret', () => {
  it('is true for the refusals a new secret can fix: 401 and 403', () => {
    expect([200, 204, 400, 401, 403, 404, 409, 500, 502].filter(isStaleSecret)).toEqual([401, 403]);
  });
});

describe('a change after the server restarted (the page still holds the old secret)', () => {
  it.each([
    ['401 bad_secret', () => refused(401)],
    ['403 from the guards in front of it', () => refused(403, 'bad_origin')],
    ['401 or 403 without our error body', () => new Response('', { status: 403 })],
  ])('fetches /api/session again and sends the change once more after a %s', async (_name, refusal) => {
    const state = { secret: 'old' };
    const fn = server(state, refusal);
    await sessionSecret(); // what the page fetched before the restart
    state.secret = 'new';

    await expect(api.resume()).resolves.toMatchObject({ released: 1 });

    const posts = to(fn, '/api/agents/resume');
    expect(posts.map(([, init]) => sentSecret(init))).toEqual(['old', 'new']);
    expect(to(fn, '/api/session')).toHaveLength(2);
    expect(knownSecret()).toBe('new');
  });

  it('works for every module that sends the secret: api uploads, graph, settings, shelf and open', async () => {
    const state = { secret: 'old' };
    const fn = server(state);
    const later = async (run: () => Promise<unknown>) => {
      state.secret = `s${Math.random()}`; // a restart before each call: the cached secret is always stale
      await run();
    };
    await sessionSecret();
    await later(() => api.uploadAttachment('a1', new File(['x'], 'x.txt')));
    await later(() => savePosition('a1', { x: 1, y: 2 }));
    await later(() => fetchPairMessages('a', 'b'));
    await later(() => saveNotifications(DEFAULT_NOTIFICATIONS));
    await later(() => shelfApi.revive('a1'));
    await expect(openPath('C:\\a.txt')).resolves.toEqual({ ok: true });
    // each of the six calls above was refused once and then accepted, on one shared secret: two sessions fetches per call at most
    expect(to(fn, '/api/session').length).toBeLessThanOrEqual(1 + 6 * 2);
  });

  it('retries only once: a second refusal shows the server error', async () => {
    const fn = vi.fn(async (url: string) => (url === '/api/session' ? json({ secret: 'never-accepted' }) : refused(403, 'bad_origin')));
    vi.stubGlobal('fetch', fn);
    await expect(api.resume()).rejects.toMatchObject({ name: 'ApiRequestError', status: 403, code: 'bad_origin', message: 'refused' });
    expect(fn.mock.calls.filter(([u]) => u === '/api/agents/resume')).toHaveLength(2);
  });

  it('shows "Cannot reach the server" only when fetching the new secret fails too', async () => {
    const state: { secret: string; sessionDown?: boolean } = { secret: 'old' };
    const fn = server(state);
    await sessionSecret();
    state.secret = 'new';
    state.sessionDown = true;
    await expect(api.resume()).rejects.toMatchObject({ status: 0, code: 'network', message: expect.stringContaining('Cannot reach the server') });
    expect(to(fn, '/api/agents/resume')).toHaveLength(1); // the first try went out with the old secret, there was no second

    state.sessionDown = false; // the server is back: the next change fetches the secret again and succeeds
    await expect(api.resume()).resolves.toMatchObject({ released: 1 });
  });

  it('a read does not carry the secret and is not retried', async () => {
    const fn = vi.fn(async () => refused(403, 'bad_host'));
    vi.stubGlobal('fetch', fn);
    await expect(api.listAgents()).rejects.toMatchObject({ status: 403 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('sessionSecret', () => {
  it('keeps one secret until asked to refresh, and tells listeners about each fetch', async () => {
    const state = { secret: 'a' };
    const fn = server(state);
    const heard: string[] = [];
    onSecret((s) => heard.push(s));
    expect(await sessionSecret()).toBe('a');
    expect(await sessionSecret()).toBe('a');
    expect(to(fn, '/api/session')).toHaveLength(1);
    state.secret = 'b';
    expect(await sessionSecret(true)).toBe('b');
    expect(heard).toEqual(['a', 'b']);
  });

  it('forgets a failed fetch so the next call tries again', async () => {
    const state: { secret: string; sessionDown?: boolean } = { secret: 'a', sessionDown: true };
    server(state);
    await expect(sessionSecret()).rejects.toBeInstanceOf(ApiRequestError);
    state.sessionDown = false;
    expect(await sessionSecret()).toBe('a');
  });

  it('a refused /api/session says to reload, not that the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => refused(403, 'bad_origin')));
    await expect(sessionSecret()).rejects.toMatchObject({ status: 403, code: 'no_session' });
  });
});
