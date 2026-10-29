'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { quote, listCarriers } = require('../src/shipping');

test('H: dhl edge values', () => {
  assert.equal(quote('dhl', 20.5, 4), 85.5);
  assert.equal(quote('dhl', 25, 3), 81.2);
  assert.equal(quote('dhl', 20, 4), 74);
  assert.equal(quote('dhl', 0.1, 1), 7.15);
});
test('H: existing carriers rounding and minimum', () => {
  assert.equal(quote('ups', 1.234, 3), 8.75);
  assert.equal(quote('usps', 0.01, 1), 3.01);
  assert.equal(quote('fedex', 1, 2), 9);
  assert.equal(quote('fedex', 3, 2), 11.4);
  assert.equal(quote('fedex', 1.5, 1), 8);
  assert.equal(quote('fedex', 1.6, 1), 8.1);
});
test('H: boundaries', () => {
  assert.equal(quote('ups', 30, 1), 41);
  assert.equal(quote('usps', 20, 1), 19);
  assert.throws(() => quote('dhl', 40.01, 2), RangeError);
  assert.throws(() => quote('ups', Infinity, 1), RangeError);
  assert.throws(() => quote('dhl', -1, 1), RangeError);
  assert.throws(() => quote('dhl', 5, 0), RangeError);
  assert.throws(() => quote('usps', 5, 4), RangeError);
});
test('H: unknown carrier incl. prototype keys', () => {
  assert.throws(() => quote('toString', 5, 1), /Unknown carrier: toString/);
  assert.throws(() => quote('DHL', 5, 1), /Unknown carrier: DHL/);
  assert.throws(() => quote(undefined, 5, 1), /Unknown carrier: undefined/);
});
test('H: listCarriers returns a fresh sorted array', () => {
  const a = listCarriers();
  a.push('zzz');
  assert.deepEqual(listCarriers(), ['dhl', 'fedex', 'ups', 'usps']);
});
test('H: refactor structure (no switch, no per-carrier functions)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'shipping.js'), 'utf8');
  assert.ok(!/\bswitch\b/.test(src), 'switch statement still present');
  assert.ok(!/function\s+(ups|fedex|usps|dhl)\w*/i.test(src), 'per-carrier function still present');
  assert.ok(!/(ups|fedex|usps|dhl)Rate/.test(src), 'per-carrier helper still present');
});
