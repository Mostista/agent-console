'use strict';

const isDigit = (ch) => ch >= '0' && ch <= '9';
const isAlpha = (ch) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

// Two results are "the same" when they differ by less than float noise.
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

module.exports = { isDigit, isAlpha, isSpace, approx };
