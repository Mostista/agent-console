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
  const re = /(\d+)(?:\.(\d+))?(ms|d|h|m|s)\s*/iy;
  const seen = new Set();
  const parts = [];
  let pos = 0;
  let maxK = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m) throw invalid(input);
    const unit = m[3].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const frac = m[2] || '';
    parts.push({ n: BigInt(m[1] + frac), k: frac.length, u: UNITS[unit] });
    if (frac.length > maxK) maxK = frac.length;
    pos = re.lastIndex;
  }
  let num = 0n;
  for (const p of parts) num += p.n * p.u * 10n ** BigInt(maxK - p.k);
  const den = 10n ** BigInt(maxK);
  let r = (2n * num + den) / (2n * den);
  if (neg) r = -r;
  if (r > BigInt(Number.MAX_SAFE_INTEGER) || r < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('Duration out of safe integer range');
  }
  const out = Number(r);
  return out === 0 ? 0 : out;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) throw new TypeError('ms must be an integer');
  if (ms === 0) return '0ms';
  let a = Math.abs(ms);
  const out = [];
  for (const [name, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const q = Math.floor(a / size);
    a -= q * size;
    if (q) out.push(q + name);
  }
  return (ms < 0 ? '-' : '') + out.join(' ');
}

module.exports = { parseDuration, formatDuration };
