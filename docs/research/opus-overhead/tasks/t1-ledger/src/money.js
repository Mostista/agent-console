'use strict';
// Amount strings like "12.34", "-0.5" or "7" (at most 2 decimals) <-> integer cents.
function toCents(s) {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(String(s).trim());
  if (!m) throw new TypeError(`Invalid amount: ${s}`);
  const cents = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}

function fromCents(c) {
  const a = Math.abs(c);
  return (c < 0 ? '-' : '') + Math.floor(a / 100) + '.' + (a % 100);
}

// Integer division helper.
function divRound(num, den) {
  return Math.round(num / den);
}

module.exports = { toCents, fromCents, divRound };
