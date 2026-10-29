'use strict';
// Held-out tests for single-task confirmation "fleet-bugs" (5 injected bugs).
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld } = require('./fixtures');
const rates = require('../src/rates');
const fees = require('../src/fees');
const { buildInvoice } = require('../src/invoice');
const T = (s) => Date.parse(s);

test('buffer is exactly 120 minutes, both sides', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V102', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.throws(() => calendar.book({ vehicleId: 'V102', customerId: 'C2', start: '2026-11-04T10:59:00Z', end: '2026-11-05T09:00:00Z' }), /is booked/);
  assert.ok(calendar.book({ vehicleId: 'V102', customerId: 'C2', start: '2026-11-04T11:00:00Z', end: '2026-11-05T09:00:00Z' }));
  assert.throws(() => calendar.book({ vehicleId: 'V102', customerId: 'C3', start: '2026-11-01T09:00:00Z', end: '2026-11-02T08:00:00Z' }), /is booked/);
});
test('grace minutes', () => {
  const s = T('2026-11-02T09:00:00Z');
  assert.deepStrictEqual([59, 60, 24 * 60 + 59, 24 * 60 + 60, 48 * 60 + 30, 72 * 60].map((m) => rates.billableDays(s, s + m * 60000)), [1, 1, 1, 2, 2, 3]);
});
test('late fee cap per started late day', () => {
  const end = T('2026-11-04T09:00:00Z');
  assert.deepStrictEqual(fees.lateFee('suv', end, end + 26 * 3600000), { hours: 26, amount: 7200 + 2 * 2400 });
  assert.deepStrictEqual(fees.lateFee('luxury', end, end + 60 * 3600000), { hours: 60, amount: 14900 * 3 });
});
test('fuel is not taxed but late fees are', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V102', customerId: 'C1', start: '2026-11-03T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V102'), returnedAt: '2026-11-04T11:00:00Z', returnFuelEighths: 2, drivenKm: 100 });
  assert.strictEqual(inv.tax, Math.round((7200 + 4800) * 0.08625));
});
test('redemption cap is half the rental, in whole 100-point blocks', () => {
  const { loyalty } = makeWorld();
  loyalty.enroll('C1');
  loyalty.member('C1').points = 10050;
  assert.deepStrictEqual(loyalty.redeemable('C1', 9999), { points: 4900, discount: 4900 });
  loyalty.member('C1').points = 250;
  assert.deepStrictEqual(loyalty.redeemable('C1', 100000), { points: 200, discount: 200 });
});
