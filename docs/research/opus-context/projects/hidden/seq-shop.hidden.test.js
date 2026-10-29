'use strict';
// Held-out tests for the shop sequence. Test names start with the step id (s1..s4) for per-step grading.
const test = require('node:test');
const assert = require('node:assert');
const { tierFor } = require('../src/pricing');
const { findZone } = require('../src/shipping');
const { Inventory } = require('../src/inventory');
const { makeWorld } = require('./fixtures');

test('s1 > tier boundaries', () => {
  assert.deepStrictEqual([9, 10, 24, 25, 99, 100].map((q) => (tierFor(q) ? tierFor(q).percent : 0)), [0, 5, 5, 10, 10, 15]);
});
test('s1 > longest postal prefix wins', () => {
  assert.deepStrictEqual(['94199', '94000', '10299', '10301'].map((p) => findZone(p).id), ['Z-SF', 'Z-WEST', 'Z-NYC', 'Z-EAST']);
});

function gcWorld() {
  const { GiftCardService } = require('../src/giftcards');
  const { OrderService } = require('../src/orders');
  const w = makeWorld();
  const g = new GiftCardService();
  let t = Date.parse('2026-10-29T12:00:00Z');
  const orders = new OrderService({ inventory: w.inventory, giftCards: g, clock: () => t++ });
  return { w, g, orders };
}

test('s2 > code and amount validation', () => {
  const { GiftCardService, GiftCardError } = require('../src/giftcards');
  const g = new GiftCardService();
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof GiftCardError); return e.code; } return 'none'; };
  assert.strictEqual(code(() => g.issue('GC-ABCD123', 100)), 'BAD_CODE');
  assert.strictEqual(code(() => g.issue('GC-ABCD1234', 0)), 'BAD_AMOUNT');
  assert.strictEqual(code(() => g.issue('GC-ABCD1234', 50001)), 'BAD_AMOUNT');
  g.issue('GC-ABCD1234', 50000);
  assert.strictEqual(code(() => g.issue('GC-ABCD1234', 10)), 'DUPLICATE');
  assert.strictEqual(code(() => g.balance('GC-ZZZZ9999')), 'UNKNOWN');
});
test('s2 > expiry is inclusive of the whole day', () => {
  const { GiftCardService } = require('../src/giftcards');
  const g = new GiftCardService();
  g.issue('GC-EXP00001', 1000, { expires: '2026-10-29' });
  assert.strictEqual(g.balance('GC-EXP00001', Date.parse('2026-10-29T23:59:00Z')), 1000);
  assert.strictEqual(g.balance('GC-EXP00001', Date.parse('2026-10-30T00:00:01Z')), 0);
});
test('s2 > refund cannot exceed the issued amount', () => {
  const { GiftCardService, GiftCardError } = require('../src/giftcards');
  const g = new GiftCardService();
  g.issue('GC-REF00001', 1000);
  g.charge('GC-REF00001', 400);
  g.refund('GC-REF00001', 300);
  assert.strictEqual(g.balance('GC-REF00001'), 900);
  assert.throws(() => g.refund('GC-REF00001', 200), (e) => e instanceof GiftCardError && e.code === 'OVER_REFUND');
});
test('s2 > several cards in order, capped at the total', () => {
  const { w, g, orders } = gcWorld();
  g.issue('GC-AAAA0001', 1000);
  g.issue('GC-BBBB0002', 50000);
  const c = w.cart();
  c.add('BOOK-01', 1);
  const o = orders.place(c, { customerId: 'C1' });
  orders.pay(o.id, 0, { giftCards: ['GC-AAAA0001', 'GC-BBBB0002'] });
  assert.deepStrictEqual(o.giftCardCharges, [{ code: 'GC-AAAA0001', amount: 1000 }, { code: 'GC-BBBB0002', amount: o.totals.total - 1000 }]);
  assert.strictEqual(g.balance('GC-BBBB0002'), 50000 - (o.totals.total - 1000));
});
test('s2 > wrong card amount charges nothing', () => {
  const { w, g, orders } = gcWorld();
  g.issue('GC-AAAA0001', 1000);
  const c = w.cart();
  c.add('BOOK-01', 1);
  const o = orders.place(c, { customerId: 'C1' });
  assert.throws(() => orders.pay(o.id, o.totals.total, { giftCards: ['GC-AAAA0001'] }), /does not match/);
  assert.strictEqual(g.balance('GC-AAAA0001'), 1000);
  assert.strictEqual(o.status, 'pending');
});
test('s2 > cancelling refunds gift cards first, newest charge first', () => {
  const { w, g, orders } = gcWorld();
  g.issue('GC-AAAA0001', 1000);
  g.issue('GC-BBBB0002', 1500);
  const c = w.cart();
  c.add('LAMP-01', 1);
  const o = orders.place(c, { customerId: 'C1' });
  orders.pay(o.id, o.totals.total - 2500, { giftCards: ['GC-AAAA0001', 'GC-BBBB0002'] });
  orders.cancel(o.id);
  assert.strictEqual(g.balance('GC-AAAA0001'), 1000);
  assert.strictEqual(g.balance('GC-BBBB0002'), 1500);
  assert.deepStrictEqual(o.refunds.map((r) => [r.amount, r.method]), [[1500, 'giftcard'], [1000, 'giftcard'], [o.totals.total - 2500, 'card']]);
  assert.strictEqual(o.refunded, o.totals.total);
});
test('s2 > plain payment still works without gift cards', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('MUG-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  w.orders.pay(o.id, o.totals.total);
  assert.strictEqual(o.paid, o.totals.total);
});

test('s3 > partial releases', () => {
  const i = new Inventory();
  i.receive('A', 'W1', 20);
  const r = i.reserve('O1', [{ sku: 'A', qty: 10 }]);
  i.release(r, 'A', 3);
  i.release(r, 'A', 1);
  assert.strictEqual(i.reserved('A'), 6);
});
test('s3 > refund cap after delivery', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('LAMP-01', 1);
  const o = w.orders.place(c, { customerId: 'C9' });
  w.orders.pay(o.id, o.totals.total);
  w.orders.refund(o.id, 500);
  w.orders.ship(o.id);
  w.orders.deliver(o.id);
  assert.strictEqual(w.orders.refundable(o.id), o.totals.total - o.totals.shipping - 500);
});
test('s3 > before shipping the shipping charge is refundable', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('BOOK-01', 2);
  const o = w.orders.place(c, { customerId: 'C9' });
  w.orders.pay(o.id, o.totals.total);
  assert.strictEqual(w.orders.refundable(o.id), o.totals.total);
});

test('s4 > csv quoting, sorting and decimals', () => {
  const report = require('../src/report');
  const o = (id, customerId, extra = {}) => ({ id, customerId, status: 'paid', lines: [{ sku: 'X', qty: 3, net: 100, category: 'home' }], totals: { merchandise: 1050, tax: 76, shipping: 0, total: 1126 }, refunded: 5, paid: 1126, ...extra });
  const csv = report.toCsv([o('O1002', 'ACME, Inc'), o('O1001', 'say "hi"')]);
  assert.strictEqual(csv, 'id,customer,status,items,merchandise,tax,shipping,total,refunded\nO1001,"say ""hi""",paid,3,10.50,0.76,0.00,11.26,0.05\nO1002,"ACME, Inc",paid,3,10.50,0.76,0.00,11.26,0.05\n');
});
test('s4 > byCategory ignores pending and cancelled orders', () => {
  const report = require('../src/report');
  const w = makeWorld();
  const c1 = w.cart();
  c1.add('TSHIRT-01:M', 2);
  const o1 = w.orders.place(c1, { customerId: 'C1' });
  w.orders.pay(o1.id, o1.totals.total);
  const c2 = w.cart();
  c2.add('LAMP-01', 1);
  w.orders.place(c2, { customerId: 'C2' });
  const c3 = w.cart();
  c3.add('SOCKS-3', 1);
  const o3 = w.orders.place(c3, { customerId: 'C3' });
  w.orders.cancel(o3.id);
  assert.deepStrictEqual(report.summarize(w.orders.list()).byCategory, { apparel: { units: 2, revenue: 3998 } });
  assert.strictEqual(report.toCsv([]), 'id,customer,status,items,merchandise,tax,shipping,total,refunded\n');
});
