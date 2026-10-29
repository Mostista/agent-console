'use strict';
const nodeTest = require('node:test');
const test = (name, fn) => nodeTest(name, { timeout: 3000 }, fn);
const assert = require('node:assert/strict');
const { JobQueue, TimeoutError } = require('../src');

const flush = () => new Promise((r) => setImmediate(r));
function fakeClock() {
  let now = 0, id = 0;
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
const settled = (p) => { const s = { done: false }; p.then((v) => { s.done = true; s.value = v; }, (e) => { s.done = true; s.error = e; }); return s; };

test('h backoff doubles: 100, 200, 400 then rejects with the last error', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const at = [];
  const p = q.add(async ({ attempt }) => { at.push(clock.now()); throw new Error('fail ' + attempt); }, { retries: 3 });
  const s = settled(p);
  await clock.tick(10000);
  assert.deepEqual(at, [0, 100, 300, 700]);
  assert.equal(s.done, true);
  assert.equal(s.error.message, 'fail 4');
});

test('h custom backoff base', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const at = [];
  q.add(async () => { at.push(clock.now()); throw new Error('x'); }, { retries: 2, backoff: 30 }).catch(() => {});
  await clock.tick(1000);
  assert.deepEqual(at, [0, 30, 90]);
});

test('h retries: 0 means a single attempt', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  let n = 0;
  const s = settled(q.add(async () => { n++; throw new Error('once'); }));
  await clock.tick(1000);
  assert.equal(n, 1);
  assert.equal(s.error.message, 'once');
});

test('h synchronous throw counts as a failed attempt', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const s = settled(q.add(({ attempt }) => { if (attempt === 1) throw new Error('sync'); return 42; }, { retries: 1 }));
  await clock.tick(1000);
  assert.equal(s.value, 42);
});

test('h a job waiting for retry does not hold a slot and is not counted', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ concurrency: 1, clock });
  const order = [];
  q.add(async ({ attempt }) => { order.push('A' + attempt); if (attempt === 1) throw new Error('x'); }, { retries: 1 });
  q.add(() => new Promise((r) => { order.push('B'); clock.setTimeout(r, 50); }));
  await clock.tick(1);
  assert.deepEqual(order, ['A1', 'B']);
  assert.equal(q.size, 0);
  assert.equal(q.pending, 1);
  await clock.tick(1000);
  assert.deepEqual(order, ['A1', 'B', 'A2']);
});

test('h retried job keeps its original position among same-priority jobs', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ concurrency: 1, clock });
  const order = [];
  const slow = (name) => () => new Promise((r) => { order.push(name); clock.setTimeout(r, 100); });
  q.add(async ({ attempt }) => { order.push('A' + attempt); if (attempt === 1) throw new Error('x'); }, { retries: 1, backoff: 10 });
  q.add(slow('B'));
  q.add(slow('C'));
  q.add(slow('D'), { priority: 1 });
  await clock.tick(1000);
  // A1 runs at t=0 and fails; D (higher priority) runs 0-100; A is back in the list at t=10 and must be
  // ahead of B and C (same priority, added after A).
  assert.deepEqual(order, ['A1', 'D', 'A2', 'B', 'C']);
});

test('h timeout releases the slot and ignores the late result', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ concurrency: 1, clock });
  let resolveLate;
  const s1 = settled(q.add(() => new Promise((r) => { resolveLate = r; }), { timeout: 50 }));
  const started = [];
  const s2 = settled(q.add(async () => { started.push(clock.now()); return 'second'; }));
  await clock.tick(49);
  assert.equal(started.length, 0);
  await clock.tick(1);
  assert.ok(s1.error instanceof TimeoutError);
  assert.equal(s1.error.name, 'TimeoutError');
  assert.ok(s1.error instanceof Error);
  assert.deepEqual(started, [50]);
  resolveLate('late');
  await clock.tick(10);
  assert.equal(s1.value, undefined);
  assert.equal(s2.value, 'second');
  assert.equal(q.pending, 0);
});

test('h timeout is retried like any failure', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const at = [];
  const s = settled(q.add(({ attempt }) => { at.push(clock.now()); return attempt === 1 ? new Promise(() => {}) : 'ok'; }, { timeout: 20, retries: 1, backoff: 100 }));
  await clock.tick(1000);
  assert.deepEqual(at, [0, 120]);
  assert.equal(s.value, 'ok');
});

test('h finished attempts clear their timeout timer', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  await q.add(async () => 1, { timeout: 500 });
  await flush();
  assert.equal(clock.pendingTimers(), 0);
});

test('h pause and resume', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ concurrency: 2, clock });
  const order = [];
  q.pause();
  q.add(async () => { order.push('a'); });
  q.add(async () => { order.push('b'); });
  await clock.tick(10);
  assert.deepEqual(order, []);
  assert.equal(q.size, 2);
  q.resume();
  await clock.tick(10);
  assert.deepEqual(order, ['a', 'b']);
});

test('h pause holds back a retry whose wait is over', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const at = [];
  q.add(async ({ attempt }) => { at.push(clock.now()); if (attempt === 1) throw new Error('x'); }, { retries: 1, backoff: 100 });
  await clock.tick(1);
  q.pause();
  await clock.tick(500);
  assert.deepEqual(at, [0]);
  assert.equal(q.size, 1);
  q.resume();
  await clock.tick(1);
  assert.deepEqual(at, [0, 501]);
});

test('h onIdle waits for pending retries and resolves at once when idle', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const first = settled(q.onIdle());
  await flush();
  assert.equal(first.done, true);
  q.add(async ({ attempt }) => { if (attempt === 1) throw new Error('x'); }, { retries: 1, backoff: 100 });
  const idle = settled(q.onIdle());
  await clock.tick(50);
  assert.equal(idle.done, false);
  await clock.tick(100);
  assert.equal(idle.done, true);
});

test('h a paused queue with waiting jobs is not idle', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  q.pause();
  q.add(async () => {});
  const idle = settled(q.onIdle());
  await clock.tick(100);
  assert.equal(idle.done, false);
  q.resume();
  await clock.tick(1);
  assert.equal(idle.done, true);
});
