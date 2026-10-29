'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld } = require('./fixtures');
const { CartError } = require('../src/cart');
const { OrderError } = require('../src/orders');
const report = require('../src/report');

test('cart > add merges quantities and validates refs', () => {
  const { cart } = makeWorld();
  const c = cart();
  c.add('TSHIRT-01:XL', 1);
  assert.strictEqual(c.add('tshirt-01:xl', 2), 3);
  assert.throws(() => c.add('NOPE-01'), /unknown sku/);
  assert.throws(() => c.add('MUG-01', 0), CartError);
});

test('cart > totals without coupon', () => {
  const { cart } = makeWorld();
  const c = cart();
  c.add('TSHIRT-01:XL', 2);
  c.add('MUG-01', 1);
  const t = c.totals();
  assert.deepStrictEqual({ subtotal: t.subtotal, tax: t.tax, shipping: t.shipping, total: t.total }, { subtotal: 5848, tax: 424, shipping: 699, total: 6971 });
});

test('cart > totals with a percent coupon', () => {
  const { cart } = makeWorld();
  const c = cart();
  c.add('TSHIRT-01:XL', 2);
  c.add('MUG-01', 1);
  c.applyCoupon({ code: 'SAVE10', type: 'percent', value: 10 });
  const t = c.totals();
  assert.deepStrictEqual({ discount: t.discount, tax: t.tax, total: t.total }, { discount: 585, tax: 382, total: 6344 });
});

test('cart > grocery is tax exempt in California', () => {
  const { cart } = makeWorld();
  const c = cart();
  c.add('BEANS-1KG', 2);
  assert.strictEqual(c.totals().tax, 0);
});

test('cart > duplicate coupon rejected', () => {
  const { cart } = makeWorld();
  const c = cart();
  c.applyCoupon({ code: 'A1B2', type: 'fixed', value: 100 });
  assert.throws(() => c.applyCoupon({ code: 'a1b2', type: 'fixed', value: 100 }), /already applied/);
});

test('orders > full lifecycle', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('LAMP-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  assert.strictEqual(w.inventory.reserved('LAMP-01'), 1);
  w.orders.pay(o.id, o.totals.total);
  w.orders.ship(o.id);
  w.orders.deliver(o.id);
  assert.deepStrictEqual(o.history.map((h) => h.to), ['paid', 'shipped', 'delivered']);
  assert.strictEqual(w.inventory.onHand('LAMP-01'), 79);
});

test('orders > cancelling a paid order refunds everything and frees stock', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('MUG-01', 2);
  const o = w.orders.place(c, { customerId: 'C1' });
  w.orders.pay(o.id, o.totals.total);
  w.orders.cancel(o.id);
  assert.strictEqual(o.refunded, o.totals.total);
  assert.strictEqual(w.inventory.available('MUG-01'), 80);
});

test('orders > shipped orders cannot be cancelled', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('MUG-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  w.orders.pay(o.id, o.totals.total);
  w.orders.ship(o.id);
  assert.throws(() => w.orders.cancel(o.id), OrderError);
});

test('orders > shipping is not refundable after shipment', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('BOOK-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  w.orders.pay(o.id, o.totals.total);
  w.orders.ship(o.id);
  assert.strictEqual(w.orders.refundable(o.id), o.totals.total - o.totals.shipping);
  assert.throws(() => w.orders.refund(o.id, o.totals.total), /exceeds refundable/);
});

test('orders > payment must match total', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('BOOK-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  assert.throws(() => w.orders.pay(o.id, 1), /does not match/);
});

test('report > summarize counts revenue net of refunds', () => {
  const w = makeWorld();
  const c1 = w.cart();
  c1.add('LAMP-01', 1);
  const o1 = w.orders.place(c1, { customerId: 'C1' });
  w.orders.pay(o1.id, o1.totals.total);
  w.orders.refund(o1.id, 1000);
  const c2 = w.cart();
  c2.add('MUG-01', 1);
  w.orders.place(c2, { customerId: 'C2' });
  const s = report.summarize(w.orders.list());
  assert.strictEqual(s.net, o1.totals.total - 1000);
  assert.deepStrictEqual(s.byStatus, { paid: 1, pending: 1 });
});
