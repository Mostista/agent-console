'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { quote, listCarriers } = require('../src/shipping');

test('dhl zone multipliers', () => {
  assert.strictEqual(quote('dhl', 10, 1), 22);
  assert.strictEqual(quote('dhl', 10, 2), 27.5);
  assert.strictEqual(quote('dhl', 10, 3), 35.2);
  assert.strictEqual(quote('dhl', 10, 4), 44);
});

test('dhl surcharge applies after multiplier and only above 20kg', () => {
  assert.strictEqual(quote('dhl', 20, 4), 74);
  assert.strictEqual(quote('dhl', 30, 2), 65 + 10);
  assert.strictEqual(quote('dhl', 40, 1), 77);
});

test('dhl errors', () => {
  assert.throws(() => quote('dhl', 40.1, 1), RangeError);
  assert.throws(() => quote('dhl', 0, 1), RangeError);
  assert.throws(() => quote('dhl', 5, 5), RangeError);
  for (const c of ['ups', 'fedex', 'usps']) assert.throws(() => quote(c, 5, 4), RangeError);
  assert.throws(() => quote('nope', 5, 1), /Unknown carrier: nope/);
});

test('listCarriers is sorted', () => {
  assert.deepStrictEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});
