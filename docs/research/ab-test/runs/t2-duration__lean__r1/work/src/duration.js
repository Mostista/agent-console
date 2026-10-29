'use strict';

const UNITS = { d: 86400000n, h: 3600000n, m: 60000n, s: 1000n, ms: 1n };

function invalid(input) {
  return new RangeError(`Invalid duration: ${JSON.stringify(input)}`);
}

function parseDuration(input) {
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  const m = /^([+-])?\s*([\s\S]*)$/.exec(input.trim());
  const negative = m[1] === '-';
  const body = m[2];
  if (body === '') throw invalid(input);

  const segment = /(\d+)(?:\.(\d+))?(ms|[dhms])\s*/iy;
  const parts = [];
  const seen = new Set();
  let maxFrac = 0;
  let pos = 0;
  while (pos < body.length) {
    segment.lastIndex = pos;
    const s = segment.exec(body);
    if (!s) throw invalid(input);
    const unit = s[3].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const frac = s[2] || '';
    maxFrac = Math.max(maxFrac, frac.length);
    parts.push({ int: s[1], frac, unit });
    pos = segment.lastIndex;
  }

  // Exact arithmetic: scale every value to a common power-of-ten denominator.
  const denom = 10n ** BigInt(maxFrac);
  let num = 0n;
  for (const { int, frac, unit } of parts) {
    const scaled = BigInt(int + frac.padEnd(maxFrac, '0'));
    num += scaled * UNITS[unit];
  }
  let q = num / denom;
  if ((num % denom) * 2n >= denom) q += 1n;
  if (negative) q = -q;

  if (q > BigInt(Number.MAX_SAFE_INTEGER) || q < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('Duration is not a safe integer');
  }
  return Number(q) + 0;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) throw new TypeError('ms must be an integer');
  if (ms === 0) return '0ms';
  let rest = Math.abs(ms);
  const out = [];
  for (const [name, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const n = Math.floor(rest / size);
    rest -= n * size;
    if (n > 0) out.push(n + name);
  }
  return (ms < 0 ? '-' : '') + out.join(' ');
}

module.exports = { parseDuration, formatDuration };
