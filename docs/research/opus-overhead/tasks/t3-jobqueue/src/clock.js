'use strict';
// The queue never calls the global timer functions directly; it uses an injectable clock.
const realClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};
module.exports = { realClock };
