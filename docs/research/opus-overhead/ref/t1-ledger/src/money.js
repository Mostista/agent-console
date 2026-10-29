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
  return (c < 0 ? '-' : '') + Math.floor(a / 100) + '.' + String(a % 100).padStart(2, '0');
}

// Integer division num/den rounded half to even (banker's rounding). den > 0.
function divRoundHalfEven(num, den) {
  let q = Math.floor(num / den);
  const r = num - q * den;
  if (2 * r > den || (2 * r === den && q % 2 !== 0)) q += 1;
  return q;
}

module.exports = { toCents, fromCents, divRoundHalfEven };
