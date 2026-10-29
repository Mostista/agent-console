'use strict';
function toCents(amount) { return Math.round(amount * 100); }
function fromCents(cents) { return cents / 100; }
function percentOf(cents, pct) { return Math.round((cents * pct) / 100); }
module.exports = { toCents, fromCents, percentOf };
