'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Stock, Reservations, allocate, lineTotal, InsufficientStock } = require('../src');

function setup() {
  let t = 1000;
  const stock = new Stock();
  const res = new Reservations({ stock, now: () => t, ttlMs: 100 });
  return { stock, res, advance: (ms) => { t += ms; } };
}

test('reservations reduce availability', () => {
  const { stock, res } = setup();
  stock.set('w1', 'apple', 5);
  res.reserve('w1', 'apple', 3);
  assert.equal(res.available('w1', 'apple'), 2);
  assert.throws(() => res.reserve('w1', 'apple', 3), InsufficientStock);
});

test('release and commit', () => {
  const { stock, res } = setup();
  stock.set('w1', 'apple', 5);
  const a = res.reserve('w1', 'apple', 2);
  const b = res.reserve('w1', 'apple', 1);
  assert.equal(res.release(a), true);
  assert.equal(res.commit(b), true);
  assert.equal(stock.get('w1', 'apple'), 4);
});

test('allocation uses priority order and splits', () => {
  const { stock, res } = setup();
  stock.set('w1', 'apple', 2);
  stock.set('w2', 'apple', 10);
  const plan = allocate(res, [{ id: 'w2', priority: 2 }, { id: 'w1', priority: 1 }], 'apple', 5);
  assert.deepEqual(plan.map(({ warehouse, qty }) => ({ warehouse, qty })), [{ warehouse: 'w1', qty: 2 }, { warehouse: 'w2', qty: 3 }]);
});

test('pricing tiers', () => {
  const tiers = [{ minQty: 10, percentOff: 10 }, { minQty: 50, percentOff: 20 }];
  assert.equal(lineTotal(100, 5, tiers), 500);
  assert.equal(lineTotal(100, 10, tiers), 900);
  assert.equal(lineTotal(100, 60, tiers), 4800);
});
