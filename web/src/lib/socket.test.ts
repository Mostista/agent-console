import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleSocket } from './socket';
import { knownSecret, resetSessionSecret } from './session';

/** Just enough WebSocket for ConsoleSocket: it records itself, and the test fires onopen / onclose by hand. */
class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  close() {
    /* the test decides when onclose fires */
  }
}

const sessionAnswer = (secret: string) => new Response(JSON.stringify({ secret }), { status: 200 });

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  resetSessionSecret();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:', host: '127.0.0.1:5173' } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ConsoleSocket reconnect', () => {
  it('fetches the UI secret again before it connects again (the server may have restarted with a new one)', async () => {
    let release!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    vi.stubGlobal('fetch', fetchMock);
    const socket = new ConsoleSocket();
    socket.start();
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0]!.url).toBe('ws://127.0.0.1:5173/ws');

    FakeSocket.all[0]!.onclose!(); // the server went away
    await vi.advanceTimersByTimeAsync(500); // the first backoff step
    expect(fetchMock).toHaveBeenCalledWith('/api/session');
    expect(FakeSocket.all).toHaveLength(1); // not before the secret is here

    release(sessionAnswer('new-secret'));
    await vi.advanceTimersByTimeAsync(0);
    expect(knownSecret()).toBe('new-secret');
    expect(FakeSocket.all).toHaveLength(2);
    socket.stop();
  });

  it('connects again even when the secret cannot be fetched, and keeps trying with the backoff', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);
    const socket = new ConsoleSocket();
    socket.start();
    FakeSocket.all[0]!.onclose!();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]!.onclose!(); // a handshake the server refused ends the same way: close without open
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    socket.stop();
  });

  it('a socket that was stopped while the secret was being fetched does not come back', async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (release = resolve))));
    const socket = new ConsoleSocket();
    socket.start();
    FakeSocket.all[0]!.onclose!();
    await vi.advanceTimersByTimeAsync(500);
    socket.stop();
    release(sessionAnswer('s'));
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
