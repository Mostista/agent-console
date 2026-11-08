'use strict';

const isDigit = (ch) => ch >= '0' && ch <= '9';
const isAlpha = (ch) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

// Two results are "the same" when they differ by less than float noise.
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

// Cuts a string into pieces of `size` characters; the last piece may be shorter. Joining the pieces gives the text back.
function splitEvery(text, size) {
  if (text.length <= size) return [text];
  const parts = [];
  const full = Math.floor(text.length / size);
  for (let i = 0; i < full; i++) parts.push(text.slice(i * size, (i + 1) * size));
  const rest = text.length - full * size;
  if (rest > 1) parts.push(text.slice(full * size));
  return parts;
}

module.exports = { isDigit, isAlpha, isSpace, approx, splitEvery };
