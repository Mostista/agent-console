import { describe, expect, it } from 'vitest';
import { GUARD_WINDOW_MS, LOOP_BLOCK_MS, LoopGuard, MAX_INCOMING_PER_WINDOW, MAX_MESSAGES_PER_WINDOW } from './guard.js';

const T0 = 1_000_000;

function setup() {
  let t = T0;
  const guard = new LoopGuard(() => t);
  return { guard, advance: (ms: number) => (t += ms), now: () => t };
}

const SIX = [['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a']] as const;
const FAMILY = { family: true };

describe('LoopGuard: the per-pair rate limit', () => {
  it('allows 6 messages from one sender to the same recipient in 5 minutes, then says rate and when it lifts', () => {
    const { guard } = setup();
    for (let i = 0; i < MAX_MESSAGES_PER_WINDOW; i++) expect(guard.attempt('a', 'b')).toEqual({ ok: true });
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'rate', liftsAt: T0 + GUARD_WINDOW_MS });
    expect(guard.attempt('a', 'c')).toEqual({ ok: true }); // the limit is per pair: another recipient is unaffected
    expect(guard.attempt('c', 'b')).toEqual({ ok: true }); // and another sender
  });

  it('the window slides: it lifts exactly when the oldest message leaves the window', () => {
    const { guard, advance } = setup();
    guard.attempt('a', 'b');
    advance(1000);
    for (let i = 1; i < MAX_MESSAGES_PER_WINDOW; i++) guard.attempt('a', 'b');
    const refused = guard.attempt('a', 'b');
    expect(refused).toEqual({ ok: false, reason: 'rate', liftsAt: T0 + GUARD_WINDOW_MS });
    advance(GUARD_WINDOW_MS - 1001);
    expect(guard.attempt('a', 'b')).toMatchObject({ ok: false });
    advance(1); // now == liftsAt
    expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });

  it('a refused message is not counted', () => {
    const { guard, advance } = setup();
    for (let i = 0; i < 6; i++) guard.attempt('a', 'b');
    for (let i = 0; i < 20; i++) guard.attempt('a', 'b');
    advance(GUARD_WINDOW_MS + 1);
    for (let i = 0; i < 6; i++) expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });
});

describe('LoopGuard: a parent and its own worker (family)', () => {
  it('are never rate limited, loop blocked or counted: a parent briefs 6 workers and exchanges 10 messages with each in a minute', () => {
    const { guard, advance } = setup();
    const workers = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];
    for (const w of workers) expect(guard.attempt('boss', w, FAMILY)).toEqual({ ok: true }); // the briefs
    for (let i = 0; i < 10; i++) {
      for (const w of workers) {
        expect(guard.attempt('boss', w, FAMILY)).toEqual({ ok: true });
        expect(guard.attempt(w, 'boss', FAMILY)).toEqual({ ok: true });
        advance(100);
      }
    }
    // nothing of it counts: the workers are still free to message a peer, and the boss to receive from peers
    for (const w of workers) expect(guard.attempt(w, 'peer')).toEqual({ ok: true });
    for (let i = 0; i < MAX_INCOMING_PER_WINDOW; i++) expect(guard.attempt(`p${i}`, 'boss')).toEqual({ ok: true });
  });

  it('a family message goes through even while the same pair would be blocked as peers', () => {
    const { guard } = setup();
    for (const [f, t] of SIX) guard.attempt(f, t);
    expect(guard.attempt('a', 'b')).toMatchObject({ ok: false, reason: 'loop' });
    expect(guard.attempt('a', 'b', FAMILY)).toEqual({ ok: true });
  });
});

describe('LoopGuard: the loop guard between peers', () => {
  it('allows 3 back-and-forths between a pair, then blocks with loop and the time it lifts', () => {
    const { guard } = setup();
    for (const [f, t] of SIX) expect(guard.attempt(f, t)).toEqual({ ok: true });
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop', liftsAt: T0 + LOOP_BLOCK_MS });
    // the reply that would continue the ping-pong stays blocked while the chain is full
    expect(guard.attempt('b', 'a')).toEqual({ ok: false, reason: 'loop', liftsAt: T0 + LOOP_BLOCK_MS });
    expect(guard.isBlocked('a', 'b')).toBe(true);
  });

  it('one report and one reply is nowhere near the limit', () => {
    const { guard } = setup();
    expect(guard.attempt('x', 'y')).toEqual({ ok: true });
    expect(guard.attempt('y', 'x')).toEqual({ ok: true });
    expect(guard.attempt('x', 'y')).toEqual({ ok: true });
  });

  it('a user message to either agent starts the chain over', () => {
    const { guard } = setup();
    for (const [f, t] of SIX) guard.attempt(f, t);
    expect(guard.attempt('a', 'b')).toMatchObject({ ok: false });
    guard.noteUserMessage('b');
    expect(guard.isBlocked('a', 'b')).toBe(false);
    expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });

  it('a blocked pair lifts by itself after 10 minutes, without the user', () => {
    const { guard, advance } = setup();
    for (const [f, t] of SIX) guard.attempt(f, t);
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop', liftsAt: T0 + LOOP_BLOCK_MS });
    advance(LOOP_BLOCK_MS - 1);
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop', liftsAt: T0 + LOOP_BLOCK_MS }); // the time it lifts does not move
    expect(guard.attempt('a', 'c')).toEqual({ ok: true }); // other pairs are unaffected
    advance(1);
    expect(guard.isBlocked('a', 'b')).toBe(false);
    // started over: a full 3 round trips again
    for (const [f, t] of SIX) expect(guard.attempt(f, t)).toEqual({ ok: true });
    expect(guard.attempt('a', 'b')).toEqual({ ok: false, reason: 'loop', liftsAt: T0 + 2 * LOOP_BLOCK_MS });
  });

  it('chains of other pairs are independent, and a quiet chain that never hit the limit expires', () => {
    const { guard, advance } = setup();
    for (const [f, t] of SIX.slice(0, 4)) guard.attempt(f, t);
    expect(guard.attempt('a', 'c')).toEqual({ ok: true });
    advance(GUARD_WINDOW_MS + 1);
    for (const [f, t] of SIX) expect(guard.attempt(f, t)).toEqual({ ok: true });
  });

  it('the same sender writing twice in a row does not extend the chain', () => {
    const { guard } = setup();
    for (let i = 0; i < 5; i++) expect(guard.attempt('a', 'b')).toEqual({ ok: true });
  });
});

describe('LoopGuard: the incoming cap', () => {
  it('caps incoming peer messages per recipient (10 in 5 minutes, all senders together) and says when it lifts', () => {
    const { guard, advance } = setup();
    for (let i = 0; i < MAX_INCOMING_PER_WINDOW; i++) expect(guard.attempt(`s${i % 5}`, 'x')).toEqual({ ok: true });
    expect(guard.attempt('s9', 'x')).toEqual({ ok: false, reason: 'inbound', liftsAt: T0 + GUARD_WINDOW_MS });
    expect(guard.attempt('s9', 'y')).toEqual({ ok: true }); // another recipient is fine
    advance(GUARD_WINDOW_MS);
    expect(guard.attempt('s9', 'x')).toEqual({ ok: true });
  });

  it("excludes the recipient's own parent and workers: they neither count nor are refused", () => {
    const { guard } = setup();
    for (let i = 0; i < MAX_INCOMING_PER_WINDOW; i++) guard.attempt(`s${i % 5}`, 'boss');
    expect(guard.attempt('s9', 'boss')).toMatchObject({ ok: false, reason: 'inbound' });
    expect(guard.attempt('worker', 'boss', FAMILY)).toEqual({ ok: true });
    expect(guard.attempt('parent', 'boss', FAMILY)).toEqual({ ok: true });
  });

  it('a refused message does not count toward the recipient cap', () => {
    const { guard, advance } = setup();
    for (let i = 0; i < 6; i++) guard.attempt('a', 'x');
    for (let i = 0; i < 30; i++) guard.attempt('a', 'x'); // all refused as rate
    advance(GUARD_WINDOW_MS + 1);
    for (let i = 0; i < MAX_INCOMING_PER_WINDOW; i++) expect(guard.attempt(`s${i % 5}`, 'x')).toEqual({ ok: true });
  });
});
