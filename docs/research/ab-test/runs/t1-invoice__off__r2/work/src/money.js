'use strict';
// All money is handled as integer cents internally.

function toCents(amount) {
  return Math.round(amount * 100);
}

function fromCents(cents) {
  return cents / 100;
}

// Apply a percentage to an amount in cents, rounding half up to a whole cent.
function percentOf(cents, pct) {
  return Math.round((cents * pct) / 100);
}

module.exports = { toCents, fromCents, percentOf };
