# jobqueue

An in-process async job queue with priorities and a concurrency limit.

```js
const { JobQueue } = require('jobqueue');
const q = new JobQueue({ concurrency: 2 });
const result = await q.add(async ({ attempt }) => fetchThing(), { priority: 5, retries: 2, timeout: 1000 });
await q.onIdle();
```

## Current behaviour (v1.2)

- `new JobQueue({ concurrency = 1, clock })`. `concurrency` must be a positive integer (`RangeError`).
- `add(fn, { priority = 0 })` returns a promise that settles with `fn`'s result (or its error).
- Jobs start in order of **priority (higher first)**, and **first-in-first-out within the same priority**.
- At most `concurrency` jobs run at once.
- `size`: jobs waiting to start. `pending`: jobs currently running.
- `clock` is an object with `setTimeout(fn, ms)` / `clearTimeout(handle)`. All timing in the queue must go
  through it (never the global timers), so tests can use `test/helpers/fake-clock.js`.

## v1.3: to implement

### Retries with exponential backoff

`add(fn, { retries = 0, backoff = 100 })`.

- `fn` is called with `{ attempt }`, the 1-based attempt number.
- An attempt **fails** if `fn` throws synchronously, returns a rejected promise, or times out (below).
- After a failed attempt, if fewer than `retries` retries have been used, the job is retried; otherwise the
  promise returned by `add` rejects with the **error of the last attempt**.
- Before retry number *n* (n = 1, 2, ...) the job waits `backoff * 2^(n-1)` ms on the clock
  (100, 200, 400, ... by default).
- While waiting for its retry the job is **not running and not waiting**: it does not hold a concurrency
  slot and is not counted in `size` or `pending`.
- When the wait is over, the job goes back into the waiting list with its **original priority and original
  position**: it starts before every waiting job of the same priority that was added after it, and after
  those added before it.

### Timeouts

`add(fn, { timeout = 0 })`; 0 means no timeout.

- If an attempt has not settled `timeout` ms after it started, the attempt fails with a `TimeoutError`
  (export it from `src/index.js`; `err.name === 'TimeoutError'`, `err instanceof Error`).
- The job's concurrency slot is released at that moment. Whatever the timed-out attempt later returns or
  throws is ignored.
- A timeout is an ordinary failure, so it is retried if retries remain.
- Timers that are no longer needed must be cleared (a finished attempt must not leave its timeout timer
  pending on the clock).

### pause / resume

- `pause()`: no new attempts start (including retries whose wait is over). Running attempts continue.
- `resume()`: starts waiting jobs again, up to the concurrency limit.

### onIdle

- `onIdle()` returns a promise that resolves when nothing is running, nothing is waiting and **no job is
  waiting for a retry**. If the queue is already idle it resolves right away.
- A paused queue with waiting jobs is not idle.
