import { describe, expect, it } from 'vitest';
import { backoffMs, wsUrl } from './ws.js';

describe('ws helpers', () => {
  it('builds ws and wss urls', () => {
    expect(wsUrl({ protocol: 'http:', host: '127.0.0.1:5173' })).toBe('ws://127.0.0.1:5173/ws');
    expect(wsUrl({ protocol: 'https:', host: 'x.test' })).toBe('wss://x.test/ws');
  });

  it('backs off exponentially up to 5s', () => {
    expect([0, 1, 2, 3, 4, 10].map(backoffMs)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
  });
});
