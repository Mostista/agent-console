'use strict';
// Deterministic clock for tests: timers only fire inside tick().
const flush = () => new Promise((r) => setImmediate(r));

function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) { const h = ++id; timers.set(h, { at: now + ms, fn, h }); return h; },
    clearTimeout(h) { timers.delete(h); },
    pendingTimers: () => timers.size,
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        await flush();
        const due = [...timers.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.h - b.h)[0];
        if (!due) break;
        timers.delete(due.h);
        now = due.at;
        due.fn();
      }
      now = end;
      await flush();
    },
  };
}

module.exports = { fakeClock, flush };
