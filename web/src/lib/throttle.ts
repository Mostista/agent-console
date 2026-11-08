import { useEffect, useRef, useState } from 'react';

/** How long to wait before showing the newest value: 0 when `ms` already passed since the last one was shown. */
export function throttleDelay(lastShownAt: number, now: number, ms: number): number {
  return Math.max(0, Math.min(ms, lastShownAt + ms - now));
}

/** Streamed markdown is re-rendered about this often (5 Hz) instead of on every frame, and a little less often as the text grows. */
export function streamRenderMs(length: number): number {
  return 200 + Math.min(600, Math.floor(length / 100));
}

/**
 * `value`, but while `active` it changes at most once per `ms` (trailing edge, so the newest value always arrives).
 * When `active` turns false the current value is returned at once, so a finished message never shows stale text.
 */
export function useThrottledValue<T>(value: T, active: boolean, ms: number): T {
  const [shown, setShown] = useState(value);
  const shownAt = useRef(0);
  const latest = useRef(value);
  latest.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!active || Object.is(shown, value) || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      shownAt.current = Date.now();
      setShown(latest.current);
    }, throttleDelay(shownAt.current, Date.now(), ms));
  }, [value, active, ms, shown]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return active ? shown : value;
}
