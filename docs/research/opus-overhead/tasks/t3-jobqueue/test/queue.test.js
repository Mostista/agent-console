'use strict';
const nodeTest = require('node:test');
const test = (name, fn) => nodeTest(name, { timeout: 3000 }, fn);
const assert = require('node:assert/strict');
const { JobQueue, TimeoutError } = require('../src');
const { fakeClock, flush } = require('./helpers/fake-clock');

test('priority then FIFO, one at a time', async () => {
  const q = new JobQueue({ concurrency: 1 });
  const order = [];
  const job = (name) => async () => { order.push(name); };
  q.add(job('a'));
  q.add(job('b'), { priority: 1 });
  q.add(job('c'), { priority: 5 });
  q.add(job('d'), { priority: 1 });
  await q.add(job('e'));
  assert.deepEqual(order, ['a', 'c', 'b', 'd', 'e']);
});

test('concurrency limit', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ concurrency: 2, clock });
  let running = 0, max = 0;
  const job = () => new Promise((r) => { running++; max = Math.max(max, running); clock.setTimeout(() => { running--; r(); }, 10); });
  for (let i = 0; i < 5; i++) q.add(job);
  await clock.tick(100);
  assert.equal(max, 2);
});

test('a failing job is retried and gets the attempt number', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const attempts = [];
  const p = q.add(async ({ attempt }) => { attempts.push(attempt); if (attempt < 2) throw new Error('flaky'); return 'ok'; }, { retries: 3 });
  await clock.tick(1000);
  assert.equal(await p, 'ok');
  assert.deepEqual(attempts, [1, 2]);
});

test('timeout rejects with TimeoutError', async () => {
  const clock = fakeClock();
  const q = new JobQueue({ clock });
  const p = q.add(() => new Promise(() => {}), { timeout: 50 });
  const check = assert.rejects(p, (e) => e instanceof TimeoutError && e.name === 'TimeoutError');
  await clock.tick(50);
  await check;
});

test('onIdle resolves when everything is done', async () => {
  const q = new JobQueue({ concurrency: 2 });
  const done = [];
  for (let i = 0; i < 4; i++) q.add(async () => { await flush(); done.push(i); });
  await q.onIdle();
  assert.equal(done.length, 4);
});
