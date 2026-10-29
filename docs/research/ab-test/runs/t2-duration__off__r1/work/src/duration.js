'use strict';

const UNITS = {
  d: 86400000n,
  h: 3600000n,
  m: 60000n,
  s: 1000n,
  ms: 1n,
};

function invalid(input) {
  return new RangeError(`Invalid duration: ${JSON.stringify(input)}`);
}

function parseDuration(input) {
  if (typeof input !== 'string') {
    throw new TypeError('duration must be a string');
  }

  const text = input.trim();
  const signMatch = /^[+-]?\s*/.exec(text);
  const negative = signMatch[0].startsWith('-');
  const rest = text.slice(signMatch[0].length);
  if (rest === '') throw invalid(input);

  // Exact arithmetic: every segment is scaled to a common denominator of 10^scale.
  const segmentRe = /(\d+)(?:\.(\d+))?(ms|[dhms])\s*/iy;
  const seen = new Set();
  const parts = [];
  let scale = 0;
  let pos = 0;
  while (pos < rest.length) {
    segmentRe.lastIndex = pos;
    const m = segmentRe.exec(rest);
    if (!m) throw invalid(input);
    const unit = m[3].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const frac = m[2] || '';
    scale = Math.max(scale, frac.length);
    parts.push({ digits: m[1] + frac, fracLen: frac.length, unit });
    pos = segmentRe.lastIndex;
  }

  let numerator = 0n;
  for (const p of parts) {
    numerator += BigInt(p.digits) * UNITS[p.unit] * 10n ** BigInt(scale - p.fracLen);
  }
  const denominator = 10n ** BigInt(scale);
  let total = numerator / denominator;
  if ((numerator % denominator) * 2n >= denominator) total += 1n;
  if (negative) total = -total;

  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('duration is not a safe integer');
  }
  return Number(total) + 0; // + 0 turns -0 into 0
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) {
    throw new TypeError('ms must be an integer');
  }
  if (ms === 0) return '0ms';

  let rest = Math.abs(ms);
  const out = [];
  for (const [name, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const count = Math.floor(rest / size);
    rest -= count * size;
    if (count > 0) out.push(`${count}${name}`);
  }
  return (ms < 0 ? '-' : '') + out.join(' ');
}

module.exports = { parseDuration, formatDuration };
