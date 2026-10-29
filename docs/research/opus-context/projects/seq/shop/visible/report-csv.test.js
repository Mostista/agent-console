'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld } = require('./fixtures');
const report = require('../src/report');

test('report > toCsv header and one row', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('MUG-01', 2);
  const o = w.orders.place(c, { customerId: 'C1' });
  const csv = report.toCsv([o]);
  const [head, row] = csv.split('\n');
  assert.strictEqual(head, 'id,customer,status,items,merchandise,tax,shipping,total,refunded');
  assert.ok(row.startsWith(`${o.id},C1,pending,2,25.00,`));
  assert.ok(csv.endsWith('\n'));
});

test('report > byCategory', () => {
  const w = makeWorld();
  const c = w.cart();
  c.add('MUG-01', 2);
  c.add('BOOK-01', 1);
  const o = w.orders.place(c, { customerId: 'C1' });
  w.orders.pay(o.id, o.totals.total);
  assert.deepStrictEqual(report.summarize(w.orders.list()).byCategory, { kitchen: { units: 2, revenue: 2500 }, books: { units: 1, revenue: 1599 } });
});
