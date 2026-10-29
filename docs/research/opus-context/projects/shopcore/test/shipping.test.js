'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { findZone, basePrice, quote, quoteAll, ShippingError, ZONES } = require('../src/shipping');

test('shipping > San Francisco has its own zone', () => assert.strictEqual(findZone('94105').id, 'Z-SF'));
test('shipping > rest of the west coast', () => assert.strictEqual(findZone('90210').id, 'Z-WEST'));
test('shipping > New York City zone', () => assert.strictEqual(findZone('10001').id, 'Z-NYC'));
test('shipping > east coast outside NYC', () => assert.strictEqual(findZone('02139').id, 'Z-EAST'));
test('shipping > invalid postal code', () => assert.throws(() => findZone('9410'), ShippingError));

test('shipping > overweight parcels pay per started kg', () => {
  const west = ZONES.find((z) => z.id === 'Z-WEST');
  assert.strictEqual(basePrice(west, 12500), 1999 + 3 * 150);
});

test('shipping > express multiplier', () => {
  assert.strictEqual(quote({ postalCode: '94105', grams: 1000, method: 'express' }).price, 1258);
});

test('shipping > free standard shipping over threshold', () => {
  assert.deepStrictEqual(quote({ postalCode: '60601', grams: 900, merchandiseTotal: 7500 }), { zone: 'Z-CENTRAL', method: 'standard', price: 0, days: 5, free: true });
});

test('shipping > threshold does not apply to express', () => {
  assert.strictEqual(quote({ postalCode: '60601', grams: 900, method: 'express', merchandiseTotal: 9000 }).price, Math.round(859 * 1.8));
});

test('shipping > quoteAll lists every method', () => {
  assert.deepStrictEqual(quoteAll({ postalCode: '30301', grams: 400 }).map((q) => q.method), ['standard', 'express', 'overnight']);
});
