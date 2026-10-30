import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorMessage, fileUrl, openPath, openPathWithToast, resetOpenPathSecret } from './openPath';
import { useStore } from '../state/store';

type Handler = (url: string, init?: RequestInit) => Response;

/** Answers /api/session like the server (a new secret each time `secrets` advances) and everything else with `answer`. */
function server(answer: Handler, secrets = ['s1', 's2']) {
  let n = 0;
  const fn = vi.fn(async (url: string, init?: RequestInit) => (url === '/api/session' ? new Response(JSON.stringify({ secret: secrets[Math.min(n++, secrets.length - 1)] }), { status: 200 }) : answer(url, init)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  resetOpenPathSecret();
  useStore.setState({ toast: null });
});
afterEach(() => vi.unstubAllGlobals());

describe('openPath', () => {
  it('posts the path with the UI secret header and reports success', async () => {
    const fn = server(() => json({ ok: true }));
    expect(await openPath('C:\\agent-console\\data\\workspace\\hello.docx')).toEqual({ ok: true });
    const call = fn.mock.calls.find(([u]) => u === '/api/open')!;
    expect(call[1]?.method).toBe('POST');
    expect((call[1]?.headers as Record<string, string>)['x-console-secret']).toBe('s1');
    expect(JSON.parse(call[1]?.body as string)).toEqual({ path: 'C:\\agent-console\\data\\workspace\\hello.docx' });
  });

  it('sends reveal:true only when asked', async () => {
    const fn = server(() => json({ ok: true }));
    await openPath('C:\\x\\y.exe', true);
    expect(JSON.parse(fn.mock.calls.find(([u]) => u === '/api/open')![1]?.body as string)).toEqual({ path: 'C:\\x\\y.exe', reveal: true });
  });

  it('turns a 4xx into the server message, in either error shape', async () => {
    server(() => json({ error: 'C:\\nope does not exist' }, 404));
    expect(await openPath('C:\\nope')).toEqual({ ok: false, error: 'C:\\nope does not exist' });
    server(() => json({ error: { code: 'not_found', message: 'No such file' } }, 404));
    expect(await openPath('C:\\nope')).toEqual({ ok: false, error: 'No such file' });
    server(() => new Response('not json', { status: 404 }));
    expect((await openPath('C:\\nope')).ok).toBe(false);
  });

  it('fetches a new secret and retries once when the server restarted', async () => {
    const fn = server((_u, init) => ((init?.headers as Record<string, string>)['x-console-secret'] === 's1' ? json({ error: { code: 'bad_secret', message: 'stale' } }, 401) : json({ ok: true })));
    expect(await openPath('C:\\a.txt')).toEqual({ ok: true });
    expect(fn.mock.calls.filter(([u]) => u === '/api/open')).toHaveLength(2);
  });

  it('does not throw when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('failed'))));
    const r = await openPath('C:\\a.txt');
    expect(r.ok).toBe(false);
  });
});

describe('openPathWithToast', () => {
  it('stays quiet on success and toasts the server message on failure', async () => {
    server(() => json({ ok: true }));
    await openPathWithToast('C:\\a.txt');
    expect(useStore.getState().toast).toBeNull();
    server(() => json({ error: 'does not exist' }, 404));
    await openPathWithToast('C:\\agent-console\\missing.docx');
    expect(useStore.getState().toast).toBe('Could not open missing.docx: does not exist');
    await openPathWithToast('C:\\agent-console\\folder\\', true);
    expect(useStore.getState().toast).toBe('Could not show folder: does not exist');
  });
});

describe('fileUrl and errorMessage', () => {
  it('builds an encoded /api/file URL', () => {
    expect(fileUrl('C:\\tmp\\a b&c.png', 'sec')).toBe('/api/file?path=C%3A%5Ctmp%5Ca+b%26c.png&s=sec');
  });
  it('reads both error shapes and falls back', () => {
    expect(errorMessage({ error: 'x' }, 'f')).toBe('x');
    expect(errorMessage({ error: { message: 'y' } }, 'f')).toBe('y');
    expect(errorMessage({}, 'f')).toBe('f');
    expect(errorMessage(null, 'f')).toBe('f');
  });
});
