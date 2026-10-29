'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { tierFor, priceLine, priceCart, PricingError } = require('../src/pricing');

const L = (sku, unitPrice, qty, category = 'apparel') => ({ sku, unitPrice, qty, category });

test('pricing > no tier below 10 units', () => assert.strictEqual(tierFor(9), null));
test('pricing > tier at exactly 10 units', () => assert.strictEqual(tierFor(10).percent, 5));
test('pricing > tier at 24 units', () => assert.strictEqual(tierFor(24).percent, 5));
test('pricing > tier at exactly 25 units', () => assert.strictEqual(tierFor(25).percent, 10));
test('pricing > tier at 100 units', () => assert.strictEqual(tierFor(100).percent, 15));

test('pricing > priceLine applies tier discount', () => {
  const p = priceLine(L('A', 1000, 10));
  assert.deepStrictEqual([p.gross, p.tierDiscount, p.net], [10000, 500, 9500]);
});

test('pricing > priceLine without tier', () => {
  const p = priceLine(L('A', 1999, 3));
  assert.deepStrictEqual([p.gross, p.tierDiscount, p.net], [5997, 0, 5997]);
});

test('pricing > percent coupon on whole cart', () => {
  const r = priceCart([L('A', 2000, 2), L('B', 1000, 1, 'kitchen')], [{ code: 'SAVE10', type: 'percent', value: 10 }]);
  assert.strictEqual(r.subtotal, 5000);
  assert.deepStrictEqual(r.applied, [{ code: 'SAVE10', amount: 500 }]);
  assert.strictEqual(r.afterDiscounts, 4500);
});

test('pricing > fixed coupon is capped at the eligible amount', () => {
  const r = priceCart([L('A', 300, 1)], [{ code: 'FIVE', type: 'fixed', value: 500 }]);
  assert.strictEqual(r.discountTotal, 300);
  assert.strictEqual(r.afterDiscounts, 0);
});

test('pricing > category coupon only discounts matching lines', () => {
  const r = priceCart([L('A', 2000, 1, 'apparel'), L('B', 3000, 1, 'kitchen')], [{ code: 'KIT20', type: 'percent', value: 20, categories: ['Kitchen'] }]);
  assert.strictEqual(r.discountTotal, 600);
});

test('pricing > coupon valid through end of expiry day', () => {
  const now = Date.parse('2026-10-29T23:30:00Z');
  const r = priceCart([L('A', 1000, 1)], [{ code: 'LAST', type: 'fixed', value: 100, expires: '2026-10-29' }], { now });
  assert.strictEqual(r.discountTotal, 100);
});

test('pricing > expired coupon is rejected', () => {
  const now = Date.parse('2026-10-30T00:00:01Z');
  const r = priceCart([L('A', 1000, 1)], [{ code: 'LAST', type: 'fixed', value: 100, expires: '2026-10-29' }], { now });
  assert.deepStrictEqual(r.rejected, [{ code: 'LAST', reason: 'expired' }]);
});

test('pricing > minimum subtotal uses tiered subtotal', () => {
  const r = priceCart([L('A', 1000, 10)], [{ code: 'MIN100', type: 'fixed', value: 1000, minSubtotal: 10000 }]);
  assert.deepStrictEqual(r.rejected, [{ code: 'MIN100', reason: 'below_minimum' }]);
});

test('pricing > second non-stackable coupon is rejected', () => {
  const r = priceCart([L('A', 1000, 1)], [{ code: 'ONE', type: 'fixed', value: 100 }, { code: 'TWO', type: 'fixed', value: 200 }]);
  assert.deepStrictEqual(r.rejected, [{ code: 'TWO', reason: 'not_stackable' }]);
});

test('pricing > stackable coupons apply after the primary', () => {
  const r = priceCart([L('A', 10000, 1)], [{ code: 'ST5', type: 'percent', value: 5, stackable: true }, { code: 'P10', type: 'percent', value: 10 }]);
  assert.deepStrictEqual(r.applied, [{ code: 'P10', amount: 1000 }, { code: 'ST5', amount: 450 }]);
});

test('pricing > invalid coupon type throws', () => {
  assert.throws(() => priceCart([L('A', 1000, 1)], [{ code: 'X', type: 'bogo', value: 1 }]), PricingError);
});
