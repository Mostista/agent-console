'use strict';

const UNITS = { d: 86400000n, h: 3600000n, m: 60000n, s: 1000n, ms: 1n };

function invalid(input) {
  return new RangeError('Invalid duration: ' + JSON.stringify(input));
}

function parseDuration(input) {
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  let s = input.trim();
  let neg = false;
  if (s[0] === '+' || s[0] === '-') {
    neg = s[0] === '-';
    s = s.slice(1).replace(/^\s+/, '');
  }
  if (s === '') throw invalid(input);
  const re = /(\d+)(?:\.(\d+))?(ms|[dhms])\s*/iy;
  const seen = new Set();
  const parts = [];
  let maxK = 0;
  let pos = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m) throw invalid(input);
    const unit = m[3].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const frac = m[2] || '';
    parts.push({ num: BigInt(m[1] + frac), k: frac.length, mult: UNITS[unit] });
    if (frac.length > maxK) maxK = frac.length;
    pos = re.lastIndex;
  }
  const D = 10n ** BigInt(maxK);
  let total = 0n;
  for (const p of parts) total += p.num * p.mult * 10n ** BigInt(maxK - p.k);
  let q = (2n * total + D) / (2n * D);
  if (neg) q = -q;
  if (q > BigInt(Number.MAX_SAFE_INTEGER) || q < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Duration out of safe integer range');
  }
  const r = Number(q);
  return r === 0 ? 0 : r;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) throw new TypeError('ms must be an integer');
  if (ms === 0) return '0ms';
  let a = Math.abs(ms);
  const out = [];
  const add = (n, u) => { if (n > 0) out.push(n + u); };
  add(Math.floor(a / 86400000), 'd'); a %= 86400000;
  add(Math.floor(a / 3600000), 'h'); a %= 3600000;
  add(Math.floor(a / 60000), 'm'); a %= 60000;
  add(Math.floor(a / 1000), 's'); a %= 1000;
  add(a, 'ms');
  return (ms < 0 ? '-' : '') + out.join(' ');
}

module.exports = { parseDuration, formatDuration };
