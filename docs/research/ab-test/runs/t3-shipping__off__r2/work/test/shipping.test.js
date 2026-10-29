'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { quote, listCarriers } = require('../src/shipping');

// ---- existing behaviour (must stay green) ----
test('ups', () => {
  assert.equal(quote('ups', 10, 1), 17);
  assert.equal(quote('ups', 10, 2), 19.55);
  assert.equal(quote('ups', 7.5, 3), 18.9);
});

test('fedex incl. minimum charge', () => {
  assert.equal(quote('fedex', 10, 1), 16.5);
  assert.equal(quote('fedex', 0.5, 1), 8);
  assert.equal(quote('fedex', 20, 3), 39.75);
});

test('usps', () => {
  assert.equal(quote('usps', 5, 1), 7);
  assert.equal(quote('usps', 20, 2), 20.9);
});

test('errors for existing carriers', () => {
  assert.throws(() => quote('ups', 31, 1), RangeError);
  assert.throws(() => quote('fedex', 26, 1), RangeError);
  assert.throws(() => quote('usps', 21, 1), RangeError);
  assert.throws(() => quote('ups', 0, 1), RangeError);
  assert.throws(() => quote('ups', NaN, 1), RangeError);
  assert.throws(() => quote('ups', 5, 4), RangeError);
  assert.throws(() => quote('usps', 5, 0), RangeError);
  assert.throws(() => quote('tnt', 5, 1), /^Error: Unknown carrier: tnt$/);
});

// ---- new behaviour ----
test('dhl base rates per zone', () => {
  assert.equal(quote('dhl', 10, 1), 22);
  assert.equal(quote('dhl', 10, 2), 27.5);
  assert.equal(quote('dhl', 10, 3), 35.2);
  assert.equal(quote('dhl', 10, 4), 44);
});

test('dhl heavy surcharge applies after the zone multiplier and only above 20kg', () => {
  assert.equal(quote('dhl', 20, 2), 46.25);
  assert.equal(quote('dhl', 21, 2), 58.13);
});

test('dhl limits', () => {
  assert.equal(quote('dhl', 40, 1), 77);
  assert.throws(() => quote('dhl', 41, 1), RangeError);
  assert.throws(() => quote('dhl', 5, 5), RangeError);
});

test('listCarriers', () => {
  assert.deepEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});

test('zone 4 is dhl only', () => {
  assert.throws(() => quote('fedex', 5, 4), RangeError);
});
