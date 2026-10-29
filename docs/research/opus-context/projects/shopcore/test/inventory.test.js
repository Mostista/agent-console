'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Inventory, InventoryError } = require('../src/inventory');
const { EventBus } = require('../src/events');

function inv() {
  const i = new Inventory({ bus: new EventBus(), lowStockThreshold: 3 });
  i.receive('A', 'WH-1', 6);
  i.receive('A', 'WH-2', 4);
  i.receive('B', 'WH-1', 2);
  return i;
}

test('inventory > onHand sums warehouses', () => assert.strictEqual(inv().onHand('A'), 10));
test('inventory > unknown sku has zero stock', () => assert.strictEqual(inv().onHand('Z'), 0));
test('inventory > receive rejects non-positive qty', () => assert.throws(() => inv().receive('A', 'WH-1', 0), InventoryError));

test('inventory > reserve reduces available', () => {
  const i = inv();
  i.reserve('O1', [{ sku: 'A', qty: 4 }]);
  assert.deepStrictEqual([i.onHand('A'), i.reserved('A'), i.available('A')], [10, 4, 6]);
});

test('inventory > reserve is all-or-nothing', () => {
  const i = inv();
  assert.throws(() => i.reserve('O1', [{ sku: 'A', qty: 1 }, { sku: 'B', qty: 3 }]), /insufficient stock for B/);
  assert.strictEqual(i.reserved('A'), 0);
});

test('inventory > partial release keeps the rest reserved', () => {
  const i = inv();
  const r = i.reserve('O1', [{ sku: 'A', qty: 5 }]);
  i.release(r, 'A', 2);
  assert.strictEqual(i.reserved('A'), 3);
  assert.strictEqual(i.available('A'), 7);
});

test('inventory > releasing everything removes the reservation', () => {
  const i = inv();
  const r = i.reserve('O1', [{ sku: 'A', qty: 5 }]);
  i.release(r);
  assert.strictEqual(i.reservations.size, 0);
});

test('inventory > cannot over-release', () => {
  const i = inv();
  const r = i.reserve('O1', [{ sku: 'A', qty: 2 }]);
  assert.throws(() => i.release(r, 'A', 3), /only 2 held/);
});

test('inventory > commit picks the fullest warehouse first', () => {
  const i = inv();
  const r = i.reserve('O1', [{ sku: 'A', qty: 8 }]);
  assert.deepStrictEqual(i.commit(r), [{ sku: 'A', warehouse: 'WH-1', qty: 6 }, { sku: 'A', warehouse: 'WH-2', qty: 2 }]);
  assert.strictEqual(i.onHand('A'), 2);
});

test('inventory > low stock event after commit', () => {
  const bus = new EventBus();
  const i = new Inventory({ bus, lowStockThreshold: 3 });
  i.receive('A', 'WH-1', 5);
  i.commit(i.reserve('O1', [{ sku: 'A', qty: 3 }]));
  assert.strictEqual(bus.recent('inventory.low').length, 1);
});

test('inventory > expire drops old reservations', () => {
  const i = inv();
  const r = i.reserve('O1', [{ sku: 'A', qty: 1 }]);
  i.reservations.get(r).createdAt = 0;
  assert.deepStrictEqual(i.expire(1000, 5000), [r]);
});
