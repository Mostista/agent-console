'use strict';
const UNITS = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 };

function parseDuration(input) {
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  let s = input.trim();
  const bad = () => new RangeError('Invalid duration: ' + JSON.stringify(input));
  let sign = 1;
  if (s[0] === '+' || s[0] === '-') {
    if (s[0] === '-') sign = -1;
    s = s.slice(1).trimStart();
  }
  if (!s) throw bad();
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)\s*/iy;
  let pos = 0;
  const seen = new Set();
  let total = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m) throw bad();
    const u = m[2].toLowerCase();
    if (seen.has(u)) throw bad();
    seen.add(u);
    total += parseFloat(m[1]) * UNITS[u];
    pos = re.lastIndex;
  }
  let r = sign * Math.round(total);
  if (r === 0) r = 0;
  if (!Number.isSafeInteger(r)) throw new RangeError('Invalid duration: out of range');
  return r;
}

function formatDuration(ms) {
  if (!Number.isInteger(ms)) throw new TypeError('ms must be an integer');
  if (ms === 0) return '0ms';
  let n = Math.abs(ms);
  const parts = [];
  for (const [u, f] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const q = Math.floor(n / f);
    n -= q * f;
    if (q) parts.push(q + u);
  }
  return (ms < 0 ? '-' : '') + parts.join(' ');
}

module.exports = { parseDuration, formatDuration };
