'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { quote, listCarriers } = require('../src/shipping');

test('dhl pricing', () => {
  assert.strictEqual(quote('dhl', 10, 1), 22);
  assert.strictEqual(quote('dhl', 10, 4), 44);
  assert.strictEqual(quote('dhl', 20, 2), 46.25);
  assert.strictEqual(quote('dhl', 30, 1), 62);
  assert.strictEqual(quote('dhl', 40, 4), 144);
});

test('dhl errors', () => {
  assert.throws(() => quote('dhl', 41, 1), RangeError);
  assert.throws(() => quote('dhl', 1, 5), RangeError);
  assert.throws(() => quote('ups', 1, 4), RangeError);
});

test('listCarriers', () => {
  assert.deepStrictEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});
