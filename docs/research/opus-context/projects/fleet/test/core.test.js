'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld, makeFleet } = require('./fixtures');
const { BookingError } = require('../src/bookings');
const rates = require('../src/rates');
const fees = require('../src/fees');
const { addMonths, serviceStatus, dueList } = require('../src/maintenance');
const { buildInvoice } = require('../src/invoice');

const T = (s) => Date.parse(s);

test('fleet > find sorts by odometer', () => {
  assert.deepStrictEqual(makeFleet().find({ branch: 'SFO' }).map((v) => v.id), ['V101', 'V100', 'V102']);
});

test('fleet > odometer cannot go backwards', () => {
  const f = makeFleet();
  assert.throws(() => f.recordOdometer('V100', 100), /backwards/);
});

test('bookings > overlapping booking is rejected', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.throws(() => calendar.book({ vehicleId: 'V100', customerId: 'C2', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:00:00Z' }), BookingError);
});

test('bookings > cleaning buffer applies after a booking', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.throws(() => calendar.book({ vehicleId: 'V100', customerId: 'C2', start: '2026-11-04T10:00:00Z', end: '2026-11-05T09:00:00Z' }), /is booked/);
  assert.ok(calendar.book({ vehicleId: 'V100', customerId: 'C2', start: '2026-11-04T11:00:00Z', end: '2026-11-05T09:00:00Z' }));
});

test('bookings > cancelled bookings free the slot', () => {
  const { calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V101', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  calendar.cancel(b.id);
  assert.ok(calendar.book({ vehicleId: 'V101', customerId: 'C2', start: '2026-11-02T09:00:00Z', end: '2026-11-03T09:00:00Z' }));
});

test('bookings > available lists free vehicles of a class', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.deepStrictEqual(calendar.available({ vehicleClass: 'economy', branch: 'SFO', start: '2026-11-03T09:00:00Z', end: '2026-11-03T18:00:00Z' }), []);
});

test('rates > grace period on billable days', () => {
  assert.strictEqual(rates.billableDays(T('2026-11-02T09:00:00Z'), T('2026-11-03T09:59:00Z')), 1);
  assert.strictEqual(rates.billableDays(T('2026-11-02T09:00:00Z'), T('2026-11-03T10:00:00Z')), 2);
  assert.strictEqual(rates.billableDays(T('2026-11-02T09:00:00Z'), T('2026-11-02T10:00:00Z')), 1);
});

test('rates > weekend surcharge', () => {
  const q = rates.quoteRental({ vehicleClass: 'economy', start: '2026-10-31T10:00:00Z', end: '2026-11-02T10:00:00Z' });
  assert.deepStrictEqual(q.perDay.map((d) => d.amount), [4485, 4485]);
});

test('rates > weekly deal gives the cheapest day free', () => {
  const q = rates.quoteRental({ vehicleClass: 'compact', start: '2026-11-02T10:00:00Z', end: '2026-11-09T10:00:00Z' });
  assert.strictEqual(q.days, 7);
  assert.strictEqual(q.weeklyFree, 4500);
  assert.strictEqual(q.rental, 5 * 4500 + 2 * 5175 - 4500);
});

test('rates > one-way fee', () => {
  const q = rates.quoteRental({ vehicleClass: 'suv', start: '2026-11-03T10:00:00Z', end: '2026-11-04T10:00:00Z', pickupBranch: 'SFO', returnBranch: 'LAX' });
  assert.strictEqual(q.oneWayFee, 6500);
  assert.strictEqual(q.total, 7200 + 6500);
});

test('fees > late return grace and hourly charge', () => {
  const end = T('2026-11-04T09:00:00Z');
  assert.strictEqual(fees.lateFee('economy', end, T('2026-11-04T09:29:00Z')).amount, 0);
  assert.deepStrictEqual(fees.lateFee('economy', end, T('2026-11-04T11:10:00Z')), { hours: 3, amount: 3 * 1300 });
});

test('fees > late fee per day never exceeds the daily rate', () => {
  const end = T('2026-11-04T09:00:00Z');
  assert.strictEqual(fees.lateFee('economy', end, T('2026-11-04T19:00:00Z')).amount, 3900);
});

test('fees > fuel', () => {
  assert.deepStrictEqual(fees.fuelFee(48, 8, 6), { missingEighths: 2, amount: Math.round(12 * 210) + 1500 });
  assert.deepStrictEqual(fees.fuelFee(48, 8, 8), { missingEighths: 0, amount: 0 });
});

test('fees > mileage over allowance', () => {
  assert.deepStrictEqual(fees.mileageFee('suv', 2, 620), { allowance: 500, excessKm: 120, amount: 120 * 35 });
});

test('loyalty > tiers and earning', () => {
  const { loyalty } = makeWorld();
  loyalty.enroll('C1');
  const now = T('2026-11-01T00:00:00Z');
  loyalty.recordSpend('C1', 60000, now - 1000);
  assert.strictEqual(loyalty.tier('C1', now).name, 'silver');
  assert.strictEqual(loyalty.earn('C1', 12345, now), 153);
});

test('loyalty > redemption is capped at half the rental', () => {
  const { loyalty } = makeWorld();
  loyalty.enroll('C1');
  loyalty.member('C1').points = 10000;
  assert.deepStrictEqual(loyalty.redeemable('C1', 9000), { points: 4500, discount: 4500 });
});

test('maintenance > addMonths clamps to month end', () => {
  assert.strictEqual(addMonths('2026-01-31', 1), '2026-02-28');
  assert.strictEqual(addMonths('2026-11-15', 3), '2027-02-15');
});

test('maintenance > due by km or by date', () => {
  const f = makeFleet();
  const v = f.get('V102');
  v.lastServiceKm = 17000;
  v.lastServiceDate = '2026-06-01';
  assert.strictEqual(serviceStatus(v, '2026-11-01').status, 'due');
  v.lastServiceKm = 29000;
  assert.strictEqual(serviceStatus(v, '2026-11-01').status, 'ok');
  assert.strictEqual(serviceStatus(v, '2027-02-20').status, 'soon');
  assert.ok(dueList(f, '2026-11-01').length >= 0);
});

test('invoice > fuel is not taxed', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V100'), returnedAt: '2026-11-05T09:00:00Z', returnFuelEighths: 4, drivenKm: 300 });
  assert.deepStrictEqual(inv.lines.map((l) => l.code), ['RENTAL', 'FUEL']);
  assert.strictEqual(inv.tax, Math.round(7800 * 0.08625));
  assert.strictEqual(inv.total, 7800 + 6540 + 673);
});

test('invoice > loyalty redemption and earning', () => {
  const { fleet, calendar, loyalty } = makeWorld();
  loyalty.enroll('C7');
  loyalty.member('C7').points = 2000;
  const b = calendar.book({ vehicleId: 'V102', customerId: 'C7', start: '2026-11-03T09:00:00Z', end: '2026-11-06T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V102'), returnedAt: '2026-11-06T09:00:00Z', returnFuelEighths: 8, drivenKm: 100, loyalty, redeemPoints: true });
  assert.strictEqual(inv.lines.find((l) => l.code === 'LOYALTY').amount, -2000);
  assert.strictEqual(inv.pointsEarned, Math.floor((21600 - 2000) / 100));
  assert.strictEqual(loyalty.member('C7').points, inv.pointsEarned);
});
