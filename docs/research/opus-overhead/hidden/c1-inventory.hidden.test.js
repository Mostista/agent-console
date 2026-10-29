'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Stock, Reservations, allocate, lineTotal, lowStock, InsufficientStock } = require('../src');

function setup(ttlMs = 100) {
  let t = 1000;
  const stock = new Stock();
  const res = new Reservations({ stock, now: () => t, ttlMs });
  return { stock, res, advance: (ms) => { t += ms; } };
}

test('h expiry is exclusive at expiresAt', () => {
  const { stock, res, advance } = setup();
  stock.set('w', 's', 5);
  res.reserve('w', 's', 5);
  advance(99);
  assert.equal(res.available('w', 's'), 0);
  advance(1);
  assert.equal(res.available('w', 's'), 5);
  assert.equal(res.reserved('w', 's'), 0);
});

test('h release only active reservations', () => {
  const { stock, res, advance } = setup();
  stock.set('w', 's', 5);
  const a = res.reserve('w', 's', 2);
  assert.equal(res.release(a), true);
  assert.equal(res.release(a), false);
  assert.equal(res.release('nope'), false);
  const b = res.reserve('w', 's', 2);
  advance(100);
  assert.equal(res.release(b), false);
  assert.equal(res.available('w', 's'), 5);
});

test('h commit only active reservations', () => {
  const { stock, res, advance } = setup();
  stock.set('w', 's', 5);
  const a = res.reserve('w', 's', 2);
  advance(100);
  assert.equal(res.commit(a), false);
  assert.equal(stock.get('w', 's'), 5);
  const b = res.reserve('w', 's', 1);
  assert.equal(res.commit(b), true);
  assert.equal(res.commit(b), false);
  assert.equal(stock.get('w', 's'), 4);
  const c = res.reserve('w', 's', 1);
  res.release(c);
  assert.equal(res.commit(c), false);
  assert.equal(stock.get('w', 's'), 4);
});

test('h reserve validates qty and reports availability', () => {
  const { stock, res } = setup();
  stock.set('w', 's', 3);
  res.reserve('w', 's', 2);
  assert.throws(() => res.reserve('w', 's', 0), RangeError);
  assert.throws(() => res.reserve('w', 's', 1.5), RangeError);
  assert.throws(() => res.reserve('w', 's', 2), (e) => e instanceof InsufficientStock && e.requested === 2 && e.available === 1 && e.sku === 's');
});

test('h allocation ties broken by id', () => {
  const { stock, res } = setup();
  for (const w of ['b', 'a', 'c']) stock.set(w, 's', 2);
  const plan = allocate(res, [{ id: 'c', priority: 1 }, { id: 'b', priority: 2 }, { id: 'a', priority: 2 }], 's', 5);
  assert.deepEqual(plan.map((p) => [p.warehouse, p.qty]), [['c', 2], ['a', 2], ['b', 1]]);
  assert.equal(typeof plan[0].reservation, 'string');
});

test('h failed allocation reserves nothing', () => {
  const { stock, res } = setup();
  stock.set('w1', 's', 2);
  stock.set('w2', 's', 2);
  const whs = [{ id: 'w1', priority: 1 }, { id: 'w2', priority: 2 }];
  assert.throws(() => allocate(res, whs, 's', 5), InsufficientStock);
  assert.equal(res.available('w1', 's'), 2);
  assert.equal(res.available('w2', 's'), 2);
  const plan = allocate(res, whs, 's', 5, { allowPartial: true });
  assert.deepEqual(plan.map((p) => [p.warehouse, p.qty]), [['w1', 2], ['w2', 2]]);
  assert.equal(res.available('w2', 's'), 0);
});

test('h allocation respects existing reservations', () => {
  const { stock, res } = setup();
  stock.set('w1', 's', 3);
  stock.set('w2', 's', 3);
  res.reserve('w1', 's', 3);
  const plan = allocate(res, [{ id: 'w1', priority: 1 }, { id: 'w2', priority: 2 }], 's', 2);
  assert.deepEqual(plan.map((p) => [p.warehouse, p.qty]), [['w2', 2]]);
});

test('h discount rounds half up', () => {
  const tiers = [{ minQty: 1, percentOff: 12.5 }];
  assert.equal(lineTotal(100, 1, tiers), 87); // discount 12.5 -> 13
  assert.equal(lineTotal(33, 3, [{ minQty: 3, percentOff: 50 }]), 49); // 99 * 0.5 = 49.5 -> 50
  assert.equal(lineTotal(10, 2, []), 20);
});

test('h low stock at or below reorder point, uses available', () => {
  const { stock, res } = setup();
  stock.set('w', 'a', 10);
  stock.set('w', 'b', 5);
  stock.set('w', 'c', 6);
  stock.set('w', 'd', 1);
  res.reserve('w', 'a', 7);
  const out = lowStock(res, [
    { warehouse: 'w', sku: 'a', reorderPoint: 3 },
    { warehouse: 'w', sku: 'b', reorderPoint: 5 },
    { warehouse: 'w', sku: 'c', reorderPoint: 5 },
    { warehouse: 'w', sku: 'd', reorderPoint: 0 },
  ]);
  assert.deepEqual(out, [{ warehouse: 'w', sku: 'a', available: 3 }, { warehouse: 'w', sku: 'b', available: 5 }]);
});

test('h low stock sorting ties by sku', () => {
  const { stock, res } = setup();
  stock.set('w', 'z', 1);
  stock.set('w', 'm', 1);
  stock.set('w', 'k', 0);
  const out = lowStock(res, [
    { warehouse: 'w', sku: 'z', reorderPoint: 2 },
    { warehouse: 'w', sku: 'm', reorderPoint: 2 },
    { warehouse: 'w', sku: 'k', reorderPoint: 2 },
  ]);
  assert.deepEqual(out.map((x) => x.sku), ['k', 'm', 'z']);
});
