import { describe, expect, it } from 'vitest';
import { SERVER_HOST, SERVER_PORT, type CliEvent, type ServerMessage } from './index.js';

describe('shared types', () => {
  it('binds to loopback only', () => {
    expect(SERVER_HOST).toBe('127.0.0.1');
    expect(SERVER_PORT).toBe(4318);
  });

  it('narrows the CLI event union on type + subtype', () => {
    const ev = JSON.parse(
      '{"type":"system","subtype":"compact_boundary","compact_metadata":{"trigger":"manual","pre_tokens":6349,"post_tokens":839}}',
    ) as CliEvent;
    if (ev.type === 'system' && ev.subtype === 'compact_boundary') {
      expect(ev.compact_metadata.pre_tokens - ev.compact_metadata.post_tokens).toBe(5510);
    } else {
      throw new Error('not narrowed');
    }
  });

  it('serialises a hello message', () => {
    const m: ServerMessage = { type: 'hello', serverTime: '2026-10-29T00:00:00Z', version: '0.0.0' };
    expect(JSON.parse(JSON.stringify(m)).type).toBe('hello');
  });
});
