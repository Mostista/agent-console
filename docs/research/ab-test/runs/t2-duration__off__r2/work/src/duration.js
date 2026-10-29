'use strict';

const UNITS = { d: 86400000n, h: 3600000n, m: 60000n, s: 1000n, ms: 1n };

function invalid(input) {
  return new RangeError(`Invalid duration: ${JSON.stringify(input)}`);
}

function parseDuration(input) {
  if (typeof input !== 'string') {
    throw new TypeError('Duration must be a string');
  }
  const text = input.trim();
  const sign = /^[+-]/.exec(text);
  let pos = 0;
  let negative = false;
  if (sign) {
    negative = sign[0] === '-';
    pos = 1;
    pos += /^\s*/.exec(text.slice(pos))[0].length;
  }

  // Exact rational arithmetic (num / den) avoids floating point rounding errors.
  const segment = /(\d+(?:\.\d+)?)(ms|[dhms])\s*/iy;
  const seen = new Set();
  let num = 0n;
  let den = 1n;
  while (pos < text.length) {
    segment.lastIndex = pos;
    const match = segment.exec(text);
    if (!match) throw invalid(input);
    const unit = match[2].toLowerCase();
    if (seen.has(unit)) throw invalid(input);
    seen.add(unit);
    const [whole, frac = ''] = match[1].split('.');
    const segDen = 10n ** BigInt(frac.length);
    const segNum = BigInt(whole + frac) * UNITS[unit];
    num = num * segDen + segNum * den;
    den *= segDen;
    pos = segment.lastIndex;
  }
  if (seen.size === 0) throw invalid(input);

  // Round half away from zero (magnitude is non-negative here).
  const rounded = (2n * num + den) / (2n * den);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`Duration out of safe integer range: ${JSON.stringify(input)}`);
  }
  const result = Number(rounded);
  return negative && result !== 0 ? -result : result;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) {
    throw new TypeError('Duration must be an integer number of milliseconds');
  }
  if (ms === 0) return '0ms';
  let rest = Math.abs(ms);
  const parts = [];
  const sizes = [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]];
  for (const [name, size] of sizes) {
    const count = Math.floor(rest / size);
    rest -= count * size;
    if (count > 0) parts.push(`${count}${name}`);
  }
  return (ms < 0 ? '-' : '') + parts.join(' ');
}

module.exports = { parseDuration, formatDuration };
