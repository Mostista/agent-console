'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { quote, listCarriers } = require('../src/shipping');

test('dhl basic pricing per zone', () => {
  assert.strictEqual(quote('dhl', 10, 1), 22);
  assert.strictEqual(quote('dhl', 10, 2), 27.5);
  assert.strictEqual(quote('dhl', 10, 3), 35.2);
  assert.strictEqual(quote('dhl', 10, 4), 44);
});

test('dhl surcharge applies only above 20kg, after multiplier', () => {
  assert.strictEqual(quote('dhl', 20, 2), 46.25);
  assert.strictEqual(quote('dhl', 30, 2), 75);
  assert.strictEqual(quote('dhl', 40, 4), 144);
});

test('dhl limits', () => {
  assert.throws(() => quote('dhl', 40.1, 1), RangeError);
  assert.throws(() => quote('dhl', 0, 1), RangeError);
  assert.throws(() => quote('dhl', 5, 5), RangeError);
  assert.throws(() => quote('ups', 5, 4), RangeError);
});

test('listCarriers is sorted', () => {
  assert.deepStrictEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});
