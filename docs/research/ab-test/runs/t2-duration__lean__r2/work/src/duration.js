'use strict';

const UNITS = { d: 86400000n, h: 3600000n, m: 60000n, s: 1000n, ms: 1n };

function invalid(input) {
  return new RangeError(`Invalid duration: ${JSON.stringify(input)}`);
}

function parseDuration(input) {
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  let s = input.trim();
  let negative = false;
  if (s[0] === '+' || s[0] === '-') {
    negative = s[0] === '-';
    s = s.slice(1).replace(/^\s+/, '');
  }
  if (s === '') throw invalid(input);

  const re = /(\d+)(?:\.(\d+))?(ms|[dhms])\s*/iy;
  const seen = new Set();
  const parts = [];
  let maxLen = 0;
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m) throw invalid(input);
    const unit = m[3].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const frac = m[2] || '';
    maxLen = Math.max(maxLen, frac.length);
    parts.push({ n: BigInt(m[1] + frac), len: frac.length, unit });
  }

  // Exact arithmetic over a common power-of-ten denominator.
  const den = 10n ** BigInt(maxLen);
  let num = 0n;
  for (const p of parts) {
    num += p.n * UNITS[p.unit] * 10n ** BigInt(maxLen - p.len);
  }
  const abs = (2n * num + den) / (2n * den); // round half up on a non-negative value
  if (abs > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`Duration out of safe integer range: ${JSON.stringify(input)}`);
  }
  const result = Number(abs);
  return negative && result !== 0 ? -result : result;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) throw new TypeError('ms must be an integer');
  if (ms === 0) return '0ms';
  let rest = Math.abs(ms);
  const out = [];
  for (const [name, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const q = Math.floor(rest / size);
    rest -= q * size;
    if (q) out.push(q + name);
  }
  return (ms < 0 ? '-' : '') + out.join(' ');
}

module.exports = { parseDuration, formatDuration };
