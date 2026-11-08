import { describe, expect, it } from 'vitest';
import { streamRenderMs, throttleDelay } from './throttle';

describe('throttleDelay', () => {
  it('shows at once when the interval has passed, otherwise waits for the rest of it', () => {
    expect(throttleDelay(0, 1000, 200)).toBe(0);
    expect(throttleDelay(900, 1000, 200)).toBe(100);
    expect(throttleDelay(1000, 1000, 200)).toBe(200);
  });
  it('never waits longer than the interval, even if the clock went backwards', () => {
    expect(throttleDelay(5000, 1000, 200)).toBe(200);
  });
});

describe('streamRenderMs', () => {
  it('is about 5 Hz for short text and slows down, capped, for very long text', () => {
    expect(streamRenderMs(0)).toBe(200);
    expect(streamRenderMs(20_000)).toBe(400);
    expect(streamRenderMs(10_000_000)).toBe(800);
  });
});
