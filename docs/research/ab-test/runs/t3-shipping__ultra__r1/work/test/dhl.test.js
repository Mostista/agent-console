'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { quote, listCarriers } = require('../src/shipping');

test('dhl basic pricing', () => {
  assert.strictEqual(quote('dhl', 10, 1), 22);
  assert.strictEqual(quote('dhl', 10, 4), 44);
});

test('dhl surcharge after multiplier, only above 20kg', () => {
  assert.strictEqual(quote('dhl', 20, 2), 46.25);
  assert.strictEqual(quote('dhl', 30, 2), 75.0);
});

test('dhl limits', () => {
  assert.throws(() => quote('dhl', 41, 1), RangeError);
  assert.throws(() => quote('dhl', 5, 5), RangeError);
  assert.throws(() => quote('ups', 5, 4), RangeError);
});

test('listCarriers sorted', () => {
  assert.deepStrictEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});
