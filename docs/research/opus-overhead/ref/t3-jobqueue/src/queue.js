'use strict';
const { realClock } = require('./clock');
const { TimeoutError } = require('./errors');

class JobQueue {
  constructor({ concurrency = 1, clock = realClock } = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('concurrency must be a positive integer');
    this.concurrency = concurrency;
    this.clock = clock;
    this._waiting = [];
    this._running = 0;
    this._backingOff = 0;
    this._seq = 0;
    this._paused = false;
    this._idleWaiters = [];
  }

  get size() { return this._waiting.length; }
  get pending() { return this._running; }

  add(fn, opts = {}) {
    const job = {
      fn,
      priority: opts.priority ?? 0,
      retries: opts.retries ?? 0,
      backoff: opts.backoff ?? 100,
      timeout: opts.timeout ?? 0,
      seq: this._seq++,
      attempt: 0,
    };
    const promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    this._enqueue(job);
    this._next();
    return promise;
  }

  pause() { this._paused = true; }
  resume() { this._paused = false; this._next(); }

  onIdle() {
    if (this._isIdle()) return Promise.resolve();
    return new Promise((resolve) => this._idleWaiters.push(resolve));
  }

  _enqueue(job) {
    let i = this._waiting.findIndex((j) => j.priority < job.priority || (j.priority === job.priority && j.seq > job.seq));
    if (i < 0) i = this._waiting.length;
    this._waiting.splice(i, 0, job);
  }

  _isIdle() { return this._running === 0 && this._waiting.length === 0 && this._backingOff === 0; }

  _next() {
    while (!this._paused && this._running < this.concurrency && this._waiting.length) this._start(this._waiting.shift());
    if (this._isIdle()) {
      const waiters = this._idleWaiters;
      this._idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  _start(job) {
    this._running++;
    job.attempt++;
    let settled = false;
    let timer = null;
    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) this.clock.clearTimeout(timer);
      this._running--;
      if (ok) job.resolve(value);
      else if (job.attempt <= job.retries) {
        this._backingOff++;
        this.clock.setTimeout(() => {
          this._backingOff--;
          this._enqueue(job);
          this._next();
        }, job.backoff * 2 ** (job.attempt - 1));
      } else job.reject(value);
      this._next();
    };
    if (job.timeout > 0) timer = this.clock.setTimeout(() => finish(false, new TimeoutError(job.timeout)), job.timeout);
    let r;
    try {
      r = job.fn({ attempt: job.attempt });
    } catch (e) {
      finish(false, e);
      return;
    }
    Promise.resolve(r).then((v) => finish(true, v), (e) => finish(false, e));
  }
}

module.exports = { JobQueue };
