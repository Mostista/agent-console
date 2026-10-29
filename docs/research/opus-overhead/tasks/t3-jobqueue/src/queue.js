'use strict';
const { realClock } = require('./clock');

class JobQueue {
  constructor({ concurrency = 1, clock = realClock } = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('concurrency must be a positive integer');
    this.concurrency = concurrency;
    this.clock = clock;
    this._waiting = [];
    this._running = 0;
    this._seq = 0;
  }

  get size() { return this._waiting.length; }
  get pending() { return this._running; }

  add(fn, opts = {}) {
    const job = { fn, priority: opts.priority ?? 0, seq: this._seq++ };
    const promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    let i = this._waiting.findIndex((j) => j.priority < job.priority);
    if (i < 0) i = this._waiting.length;
    this._waiting.splice(i, 0, job);
    this._next();
    return promise;
  }

  _next() {
    while (this._running < this.concurrency && this._waiting.length) this._start(this._waiting.shift());
  }

  _start(job) {
    this._running++;
    const done = () => { this._running--; this._next(); };
    Promise.resolve()
      .then(() => job.fn())
      .then((v) => { done(); job.resolve(v); }, (e) => { done(); job.reject(e); });
  }
}

module.exports = { JobQueue };
