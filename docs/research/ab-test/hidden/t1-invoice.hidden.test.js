'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents } = require('../src/money');
const { computeInvoice } = require('../src/invoice');

test('H: toCents 1.15 and 8.20', () => {
  assert.equal(toCents(1.15), 115);
  assert.equal(toCents(8.2), 820);
  assert.equal(toCents(0.07), 7);
});
test('H: 100% discount, tax is 0', () => {
  assert.deepEqual(computeInvoice([{ price: 12.34, qty: 3 }], { discountPct: 100, taxPct: 20 }), { subtotal: 37.02, discount: 37.02, tax: 0, total: 0 });
});
test('H: mixed items and rounding', () => {
  const r = computeInvoice([{ price: 1.15, qty: 7 }, { price: 0.29 }, { price: 9.99, qty: 2 }], { discountPct: 12.5, taxPct: 8.25 });
  assert.deepEqual(r, { subtotal: 28.32, discount: 3.54, tax: 2.04, total: 26.82 });
});
test('H: taxPct only', () => {
  assert.deepEqual(computeInvoice([{ price: 19.99, qty: 1 }], { taxPct: 5 }), { subtotal: 19.99, discount: 0, tax: 1, total: 20.99 });
});
