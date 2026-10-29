'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GiftCardService, GiftCardError } = require('../src/giftcards');
const { makeWorld } = require('./fixtures');
const { OrderService } = require('../src/orders');

test('giftcards > issue and balance', () => {
  const g = new GiftCardService();
  g.issue('GC-ABCD1234', 5000);
  assert.strictEqual(g.balance('GC-ABCD1234'), 5000);
  assert.throws(() => g.issue('GC-abc', 100), GiftCardError);
});

test('giftcards > charge never exceeds balance', () => {
  const g = new GiftCardService();
  g.issue('GC-ABCD1234', 3000);
  assert.strictEqual(g.charge('GC-ABCD1234', 5000), 3000);
  assert.strictEqual(g.balance('GC-ABCD1234'), 0);
});

test('giftcards > pay an order partly with a gift card', () => {
  const w = makeWorld();
  const g = new GiftCardService();
  g.issue('GC-ABCD1234', 2000);
  const orders = new OrderService({ inventory: w.inventory, giftCards: g });
  const c = w.cart();
  c.add('LAMP-01', 1);
  const o = orders.place(c, { customerId: 'C1' });
  orders.pay(o.id, o.totals.total - 2000, { giftCards: ['GC-ABCD1234'] });
  assert.strictEqual(o.status, 'paid');
  assert.strictEqual(o.paid, o.totals.total);
  assert.deepStrictEqual(o.giftCardCharges, [{ code: 'GC-ABCD1234', amount: 2000 }]);
});
