'use strict';
class TimeoutError extends Error {
  constructor(ms) {
    super(`Job attempt timed out after ${ms} ms`);
    this.name = 'TimeoutError';
  }
}
module.exports = { TimeoutError };
