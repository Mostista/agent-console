import { describe, expect, it } from 'vitest';
import { GUARD_WINDOW_MS, LoopGuard } from './guard.js';

function setup() {
  let t = 1_000_000;
  const guard = new LoopGuard(() => t);
  return { guard, advance: (ms: number) => (t += ms) };
}

const SIX = [['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a']] as const;

describe('LoopGuard', () => {
  it('allows 6 messages per sender in 5 minutes, then says rate', () => {
    const { guard } = setup();
    // one-way messages to different agents, so the pair chain is not what trips
    for (let i = 0; i < 6; i++) expect(guard.attempt('a', `t${i}`)).toEqual({ ok: true });
    expect(guard.attempt('a', 't9')).toEqual({ ok: false, reason: 'rate' });
    expect(guard.attempt('b', 't9')).toEqual({ ok: true }); // another sender is unaffected
  });

  it('the window slides: old messages stop counting after 5 minutes', () => {
    const { guard, advance } = setup();
    for (let i = 0; i < 6; i++) guard.attempt('a', `t${i}`);
    advance(GUARD_WINDOW_MS + 1);
    expect(guard.attempt('a', 'x')).toEqual({ ok: true });
  });

  it('a refused message is not counted', () => {
    const { guard, advance } = setup();
    for (let i = 0; i < 6; i++) guard.attempt('a', `t${i}`);
    for (let i = 0; i < 20; i++) guard.attempt('a', 'y');
    advance(GUARD_WINDOW_MS + 1);
    for (let i = 0; i < 6; i++) expect(guard.attempt('a', `u${i}`)).toEqual({ ok: true });
  });

  it('allows 3 back-and-forths between a pair, then blocks with loop', () => {
    const { guard } = setup();
    for (const [f, t] of SIX) expect(guard.attempt(f, t)).toEqual({ ok: true });
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop' });
    // the reply that would continue the ping-pong stays blocked while the chain is full
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop' });
  });

  it('one report and one reply is nowhere near the limit', () => {
    const { guard } = setup();
    expect(guard.attempt('worker', 'boss')).toEqual({ ok: true });
    expect(guard.attempt('boss', 'worker')).toEqual({ ok: true });
    expect(guard.attempt('worker', 'boss')).toEqual({ ok: true });
  });

  it('a user message to either agent starts the chain over', () => {
    const { guard } = setup();
    for (const [f, t] of SIX) guard.attempt(f, t);
    expect(guard.attempt('a', 'b')).toMatchObject({ ok: false });
    guard.noteUserMessage('b');
    expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });

  it('chains of other pairs are independent, and a quiet chain expires', () => {
    const { guard, advance } = setup();
    for (const [f, t] of SIX) guard.attempt(f, t);
    expect(guard.attempt('a', 'c')).toEqual({ ok: true });
    advance(GUARD_WINDOW_MS + 1);
    expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });

  it('the same sender writing twice in a row does not extend the chain', () => {
    const { guard } = setup();
    for (let i = 0; i < 5; i++) expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });
});
