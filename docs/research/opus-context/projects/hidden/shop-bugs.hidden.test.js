'use strict';
// Held-out tests for task shop-bugs. Copied into test/ only at grading time.
const test = require('node:test');
const assert = require('node:assert');
const { tierFor, priceLine } = require('../src/pricing');
const { computeTax } = require('../src/tax');
const { Inventory } = require('../src/inventory');
const { findZone, quote } = require('../src/shipping');
const { makeWorld } = require('./fixtures');

test('hidden > tier boundaries', () => {
  assert.deepStrictEqual([9, 10, 11, 24, 25, 26, 99, 100, 250].map((q) => (tierFor(q) ? tierFor(q).percent : 0)), [0, 5, 5, 5, 10, 10, 10, 15, 15]);
  assert.strictEqual(priceLine({ sku: 'A', unitPrice: 333, qty: 25, category: 'x' }).net, 8325 - 833);
});

test('hidden > discount allocation before tax, three lines', () => {
  const r = computeTax([{ sku: 'A', category: 'apparel', net: 3000 }, { sku: 'B', category: 'grocery', net: 2000 }, { sku: 'C', category: 'home', net: 5000 }], 'US-CA', 1000);
  assert.deepStrictEqual(r.lines.map((l) => l.base), [2700, 1800, 4500]);
  assert.strictEqual(r.total, 196 + 326);
});

test('hidden > compound tax with discount', () => {
  const r = computeTax([{ sku: 'A', category: 'apparel', net: 10000 }], 'CA-QC', 2000);
  assert.strictEqual(r.lines[0].base, 8000);
  assert.deepStrictEqual(r.byComponent, { GST: 400, QST: 838 });
});

test('hidden > repeated partial releases', () => {
  const i = new Inventory();
  i.receive('A', 'W1', 20);
  const r = i.reserve('O1', [{ sku: 'A', qty: 10 }]);
  i.release(r, 'A', 3);
  i.release(r, 'A', 1);
  assert.strictEqual(i.reserved('A'), 6);
  i.release(r, 'A', 6);
  assert.strictEqual(i.reservations.size, 0);
  assert.strictEqual(i.available('A'), 20);
});

test('hidden > longest postal prefix wins', () => {
  assert.deepStrictEqual(['94199', '94000', '10299', '10301', '10099', '01001'].map((p) => findZone(p).id), ['Z-SF', 'Z-WEST', 'Z-NYC', 'Z-EAST', 'Z-NYC', 'Z-EAST']);
  assert.strictEqual(quote({ postalCode: '94133', grams: 400, method: 'overnight' }).price, 499 * 3);
});

test('hidden > refund cap after delivery accounts for prior refunds and shipping', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('LAMP-01', 1);
  const o = w.orders.place(c, { customerId: 'C9' });
  w.orders.pay(o.id, o.totals.total);
  w.orders.refund(o.id, 500);
  w.orders.ship(o.id);
  w.orders.deliver(o.id);
  const cap = o.totals.total - o.totals.shipping - 500;
  assert.strictEqual(w.orders.refundable(o.id), cap);
  w.orders.refund(o.id, cap);
  assert.strictEqual(w.orders.refundable(o.id), 0);
  assert.throws(() => w.orders.refund(o.id, 1), /exceeds refundable/);
});

test('hidden > paid order before shipping can refund shipping too', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('BOOK-01', 2);
  const o = w.orders.place(c, { customerId: 'C9' });
  w.orders.pay(o.id, o.totals.total);
  assert.strictEqual(w.orders.refundable(o.id), o.totals.total);
});

test('hidden > end-to-end NYC order with tiers, coupon and taxable shipping', () => {
  const w = makeWorld({ region: 'US-NY', postalCode: '10013' });
  const c = w.cart();
  c.add('SOCKS-3', 10);
  c.add('MUG-01', 1);
  c.applyCoupon({ code: 'TAKE5', type: 'fixed', value: 500 });
  const t = c.totals();
  assert.strictEqual(t.subtotal, 8540 + 1250);
  assert.strictEqual(t.shippingZone, 'Z-NYC');
  assert.strictEqual(t.shipping, 0);
  assert.strictEqual(t.tax, 47);
  assert.strictEqual(t.total, 9290 + 47);
});

test("hidden > NYC express shipping is charged and taxed", () => {
  const w = makeWorld({ region: "US-NY", postalCode: "10013", method: "express" });
  const c = w.cart();
  c.add("SOCKS-3", 10);
  c.add("MUG-01", 1);
  const t = c.totals();
  assert.strictEqual(t.shippingZone, "Z-NYC");
  assert.strictEqual(t.shipping, Math.round(799 * 1.8));
  assert.strictEqual(t.tax, 50 + Math.round(1438 * 0.04));
});
