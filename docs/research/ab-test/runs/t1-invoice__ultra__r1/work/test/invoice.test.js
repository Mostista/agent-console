'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents, percentOf } = require('../src/money');
const { computeInvoice } = require('../src/invoice');

test('toCents converts dollars exactly', () => {
  assert.equal(toCents(19.99), 1999);
  assert.equal(toCents(0.29), 29);
  assert.equal(toCents(5), 500);
});

test('percentOf rounds half up', () => {
  assert.equal(percentOf(1050, 10), 105);
  assert.equal(percentOf(25, 10), 3); // 2.5 -> 3
});

test('simple invoice without discount or tax', () => {
  const r = computeInvoice([{ price: 10, qty: 2 }, { price: 5.5, qty: 1 }]);
  assert.deepEqual(r, { subtotal: 25.5, discount: 0, tax: 0, total: 25.5 });
});

test('floating point prices do not lose a cent', () => {
  const r = computeInvoice([{ price: 19.99, qty: 3 }]);
  assert.equal(r.subtotal, 59.97);
});

test('qty defaults to 1 and qty 0 contributes nothing', () => {
  const r = computeInvoice([{ price: 4.25 }, { price: 100, qty: 0 }]);
  assert.equal(r.subtotal, 4.25);
  assert.equal(r.total, 4.25);
});

test('tax is applied to the discounted subtotal', () => {
  const r = computeInvoice([{ price: 100, qty: 1 }], { discountPct: 10, taxPct: 8 });
  assert.deepEqual(r, { subtotal: 100, discount: 10, tax: 7.2, total: 97.2 });
});

test('discount and tax round half up per step', () => {
  // subtotal 33.35 -> discount 15% = 5.0025 -> 5.00 ; discounted 28.35 ; tax 7.5% = 2.12625 -> 2.13
  const r = computeInvoice([{ price: 33.35, qty: 1 }], { discountPct: 15, taxPct: 7.5 });
  assert.deepEqual(r, { subtotal: 33.35, discount: 5, tax: 2.13, total: 30.48 });
});

test('discountPct is clamped to 0..100', () => {
  const over = computeInvoice([{ price: 50, qty: 1 }], { discountPct: 150, taxPct: 10 });
  assert.deepEqual(over, { subtotal: 50, discount: 50, tax: 0, total: 0 });
  const neg = computeInvoice([{ price: 50, qty: 1 }], { discountPct: -20 });
  assert.deepEqual(neg, { subtotal: 50, discount: 0, tax: 0, total: 50 });
});

test('empty invoice', () => {
  assert.deepEqual(computeInvoice([]), { subtotal: 0, discount: 0, tax: 0, total: 0 });
});
