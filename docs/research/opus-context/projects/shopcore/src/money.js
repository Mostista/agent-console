'use strict';
// Money helpers. All amounts are integers in minor units (cents) unless a function says otherwise.

const CURRENCIES = {
  USD: { symbol: '$', decimals: 2 },
  EUR: { symbol: '€', decimals: 2 },
  GBP: { symbol: '£', decimals: 2 },
  JPY: { symbol: '¥', decimals: 0 },
  CAD: { symbol: 'CA$', decimals: 2 },
};

class MoneyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MoneyError';
  }
}

function assertCents(value, label = 'amount') {
  if (!Number.isInteger(value)) {
    throw new MoneyError(`${label} must be an integer number of cents, got ${value}`);
  }
  return value;
}

// Round half away from zero (commercial rounding).
function roundHalfAway(x) {
  const sign = x < 0 ? -1 : 1;
  const r = Math.round(Math.abs(x) + 1e-9);
  return r === 0 ? 0 : sign * r;
}

function toCents(decimalAmount, currency = 'USD') {
  const cur = CURRENCIES[currency];
  if (!cur) throw new MoneyError(`Unknown currency ${currency}`);
  if (typeof decimalAmount !== 'number' || !Number.isFinite(decimalAmount)) {
    throw new MoneyError(`Invalid amount ${decimalAmount}`);
  }
  return roundHalfAway(decimalAmount * 10 ** cur.decimals);
}

function fromCents(cents, currency = 'USD') {
  assertCents(cents);
  const cur = CURRENCIES[currency];
  if (!cur) throw new MoneyError(`Unknown currency ${currency}`);
  return cents / 10 ** cur.decimals;
}

function add(...amounts) {
  return amounts.reduce((acc, a) => acc + assertCents(a), 0);
}

function subtract(a, b) {
  return assertCents(a) - assertCents(b);
}

// Multiply an amount by a (possibly fractional) factor and round to cents.
function multiply(cents, factor) {
  assertCents(cents);
  if (typeof factor !== 'number' || !Number.isFinite(factor)) throw new MoneyError(`Invalid factor ${factor}`);
  return roundHalfAway(cents * factor);
}

// Percentage of an amount, e.g. percentOf(1000, 12.5) === 125
function percentOf(cents, percent) {
  return multiply(cents, percent / 100);
}

// Split an amount into parts proportional to weights, distributing the remainder
// one cent at a time to the parts with the largest fractional remainders.
function allocate(cents, weights) {
  assertCents(cents);
  if (!Array.isArray(weights) || weights.length === 0) throw new MoneyError('weights must be a non-empty array');
  const total = weights.reduce((a, w) => a + w, 0);
  if (total <= 0) throw new MoneyError('weights must sum to a positive number');
  const raw = weights.map((w) => (cents * w) / total);
  const parts = raw.map((r) => Math.trunc(r));
  let remainder = cents - parts.reduce((a, p) => a + p, 0);
  const order = raw
    .map((r, i) => ({ i, frac: Math.abs(r - Math.trunc(r)) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const step = remainder >= 0 ? 1 : -1;
  let k = 0;
  while (remainder !== 0) {
    parts[order[k % order.length].i] += step;
    remainder -= step;
    k++;
  }
  return parts;
}

function format(cents, currency = 'USD') {
  const cur = CURRENCIES[currency];
  if (!cur) throw new MoneyError(`Unknown currency ${currency}`);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 10 ** cur.decimals);
  const frac = abs % 10 ** cur.decimals;
  const wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = cur.decimals ? `${wholeStr}.${String(frac).padStart(cur.decimals, '0')}` : wholeStr;
  return `${neg ? '-' : ''}${cur.symbol}${body}`;
}

function min(a, b) {
  return Math.min(assertCents(a), assertCents(b));
}

function max(a, b) {
  return Math.max(assertCents(a), assertCents(b));
}

function clamp(cents, lo, hi) {
  return Math.min(Math.max(assertCents(cents), lo), hi);
}

module.exports = {
  CURRENCIES,
  MoneyError,
  roundHalfAway,
  toCents,
  fromCents,
  add,
  subtract,
  multiply,
  percentOf,
  allocate,
  format,
  min,
  max,
  clamp,
};
