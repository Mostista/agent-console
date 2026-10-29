'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeTax, shippingTax, getRegion, TaxError } = require('../src/tax');

test('tax > single line in US-CA', () => {
  assert.strictEqual(computeTax([{ sku: 'A', category: 'apparel', net: 10000 }], 'US-CA').total, 725);
});

test('tax > exempt category pays no tax', () => {
  const r = computeTax([{ sku: 'B', category: 'grocery', net: 10000 }], 'US-CA');
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.lines[0].exempt, true);
});

test('tax > region codes are case-insensitive', () => {
  assert.strictEqual(getRegion('us-ca').code, 'US-CA');
});

test('tax > unknown region throws', () => {
  assert.throws(() => computeTax([{ sku: 'A', category: 'x', net: 1 }], 'XX-YY'), TaxError);
});

test('tax > compound component in CA-QC', () => {
  const r = computeTax([{ sku: 'A', category: 'apparel', net: 10000 }], 'CA-QC');
  assert.deepStrictEqual(r.byComponent, { GST: 500, QST: 1047 });
  assert.strictEqual(r.total, 1547);
});

test('tax > order discount is spread over lines before tax', () => {
  const r = computeTax([{ sku: 'A', category: 'apparel', net: 6000 }, { sku: 'B', category: 'home', net: 4000 }], 'US-CA', 1000);
  assert.deepStrictEqual(r.lines.map((l) => l.base), [5400, 3600]);
  assert.strictEqual(r.total, 653);
});

test('tax > shipping is taxed where the region says so', () => {
  assert.strictEqual(shippingTax('US-NY', 1000), 40);
  assert.strictEqual(shippingTax('US-CA', 1000), 0);
});
