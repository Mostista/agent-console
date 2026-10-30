import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import { getTimeline, resetSettingsApiSecret, saveNotifications } from './settingsApi';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

afterEach(() => {
  vi.unstubAllGlobals();
  resetSettingsApiSecret();
});

describe('settingsApi', () => {
  it('saves notifications with PATCH /api/settings, the UI secret header and only the notifications block', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => (url === '/api/session' ? ok({ secret: 's1' }) : ok({ permissionMode: 'manual', notifications: JSON.parse(String(init?.body)).notifications })));
    vi.stubGlobal('fetch', fetchMock);
    const res = await saveNotifications(DEFAULT_NOTIFICATIONS);
    expect(res.notifications).toEqual(DEFAULT_NOTIFICATIONS);
    const [url, init] = fetchMock.mock.calls[1]! as unknown as [string, RequestInit];
    expect(url).toBe('/api/settings');
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['x-console-secret']).toBe('s1');
    expect(JSON.parse(String(init.body))).toEqual({ notifications: DEFAULT_NOTIFICATIONS });
  });

  it('fetches a new secret once when the server restarted and rejects the old one', async () => {
    let secret = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/session') return ok({ secret: `s${++secret}` });
      const sent = (init?.headers as Record<string, string>)['x-console-secret'];
      return sent === 's2' ? ok({ ok: true }) : new Response(JSON.stringify({ error: { code: 'bad_secret', message: 'bad' } }), { status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await saveNotifications(DEFAULT_NOTIFICATIONS);
    expect(secret).toBe(2);
  });

  it('reads the timeline list and turns a server error into a message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/session') return ok({ secret: 's' });
        return url.includes('/bad/') ? new Response(JSON.stringify({ error: { code: 'x', message: 'no such agent' } }), { status: 404 }) : ok({ events: [{ id: 'e1' }] });
      }),
    );
    expect(await getTimeline('a b', 50)).toEqual([{ id: 'e1' }]);
    await expect(getTimeline('bad')).rejects.toThrow('no such agent');
  });
});
