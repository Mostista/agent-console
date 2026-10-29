'use strict';
// Held-out tests for the fleet sequence (confirmation set). Names start with the step id.
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld } = require('./fixtures');
const rates = require('../src/rates');
const fees = require('../src/fees');
const { buildInvoice } = require('../src/invoice');
const T = (s) => Date.parse(s);

test('s1 > buffer is exactly 120 minutes', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V102', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.throws(() => calendar.book({ vehicleId: 'V102', customerId: 'C2', start: '2026-11-04T10:59:00Z', end: '2026-11-05T09:00:00Z' }), /is booked/);
  assert.ok(calendar.book({ vehicleId: 'V102', customerId: 'C2', start: '2026-11-04T11:00:00Z', end: '2026-11-05T09:00:00Z' }));
  assert.throws(() => calendar.book({ vehicleId: 'V102', customerId: 'C3', start: '2026-11-01T09:00:00Z', end: '2026-11-02T08:00:00Z' }), /is booked/);
});
test('s1 > availability respects the buffer', () => {
  const { calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-02T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  assert.deepStrictEqual(calendar.available({ vehicleClass: 'economy', branch: 'SFO', start: '2026-11-04T10:00:00Z', end: '2026-11-04T18:00:00Z' }), []);
});
test('s1 > grace minutes', () => {
  const s = T('2026-11-02T09:00:00Z');
  assert.deepStrictEqual([59, 60, 24 * 60 + 59, 24 * 60 + 60, 48 * 60 + 30, 72 * 60].map((m) => rates.billableDays(s, s + m * 60000)), [1, 1, 1, 2, 2, 3]);
  assert.strictEqual(rates.quoteRental({ vehicleClass: 'van', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:45:00Z' }).days, 2);
});

test('s2 > caps, merging and maximums', async () => {
  const { priceExtras, ExtrasError } = require('../src/extras');
  const r = priceExtras([{ code: 'CHILD_SEAT', qty: 1 }, { code: 'GPS', qty: 1 }, { code: 'CHILD_SEAT', qty: 1 }, { code: 'SNOW_CHAINS', qty: 1 }], 9);
  assert.deepStrictEqual(r.lines, [
    { code: 'CHILD_SEAT', qty: 2, perUnit: 7000, amount: 14000 },
    { code: 'GPS', qty: 1, perUnit: 4500, amount: 4500 },
    { code: 'SNOW_CHAINS', qty: 1, perUnit: 3000, amount: 3000 },
  ]);
  assert.strictEqual(r.total, 21500);
  assert.throws(() => priceExtras([{ code: 'GPS', qty: 1 }, { code: 'GPS', qty: 1 }], 1), ExtrasError);
  assert.throws(() => priceExtras([{ code: 'CHILD_SEAT', qty: 0 }], 1), ExtrasError);
  assert.throws(() => priceExtras([{ code: 'CHILD_SEAT', qty: 1.5 }], 1), ExtrasError);
  assert.deepStrictEqual(priceExtras([{ code: 'EXTRA_DRIVER', qty: 2 }], 10).lines[0], { code: 'EXTRA_DRIVER', qty: 2, perUnit: 15000, amount: 30000 });
});
test('s2 > gold members get the extra driver free', () => {
  const { priceExtras } = require('../src/extras');
  assert.deepStrictEqual(priceExtras([{ code: 'EXTRA_DRIVER', qty: 1 }], 3, { tier: 'gold' }).lines[0], { code: 'EXTRA_DRIVER', qty: 1, perUnit: 0, amount: 0 });
  assert.strictEqual(priceExtras([{ code: 'EXTRA_DRIVER', qty: 1 }], 3, { tier: 'silver' }).total, 4500);
});
test('s2 > weekly deal does not apply to extras; invoice ordering and tax', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V101', customerId: 'C1', start: '2026-11-02T10:00:00Z', end: '2026-11-09T10:00:00Z', returnBranch: 'LAX' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V101'), returnedAt: '2026-11-09T12:00:00Z', returnFuelEighths: 8, drivenKm: 100, extras: [{ code: 'GPS', qty: 1 }, { code: 'CHILD_SEAT', qty: 1 }] });
  assert.deepStrictEqual(inv.lines.map((l) => l.code), ['RENTAL', 'ONE_WAY', 'LATE', 'EXTRA:CHILD_SEAT', 'EXTRA:GPS']);
  const taxable = inv.lines.reduce((a, l) => a + l.amount, 0);
  assert.strictEqual(inv.lines.find((l) => l.code === 'EXTRA:CHILD_SEAT').amount, 7000);
  assert.strictEqual(inv.tax, Math.round(taxable * 0.08625));
});
test('s2 > gold tier at pickup, points only on rental', () => {
  const { fleet, calendar, loyalty } = makeWorld();
  loyalty.enroll('G1');
  loyalty.recordSpend('G1', 200000, T('2026-10-01T00:00:00Z'));
  const b = calendar.book({ vehicleId: 'V100', customerId: 'G1', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V100'), returnedAt: '2026-11-05T09:00:00Z', returnFuelEighths: 8, drivenKm: 100, loyalty, extras: [{ code: 'EXTRA_DRIVER', qty: 1 }, { code: 'GPS', qty: 1 }] });
  assert.deepStrictEqual(inv.lines.map((l) => l.code), ['RENTAL', 'EXTRA:GPS']);
  assert.strictEqual(inv.pointsEarned, Math.floor(78 * 1.5));
});
test('s2 > invoices without extras are unchanged', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V100'), returnedAt: '2026-11-05T09:00:00Z', returnFuelEighths: 8, drivenKm: 100 });
  assert.deepStrictEqual(inv.lines.map((l) => l.code), ['RENTAL']);
});

test('s3 > late fee cap per started late day', () => {
  const end = T('2026-11-04T09:00:00Z');
  assert.deepStrictEqual(fees.lateFee('suv', end, end + 26 * 3600000), { hours: 26, amount: 7200 + 2 * 2400 });
  assert.deepStrictEqual(fees.lateFee('luxury', end, end + 60 * 3600000), { hours: 60, amount: 14900 * 3 });
  assert.strictEqual(fees.lateFee('economy', end, end + 5 * 3600000).amount, 3900);
});
test('s3 > fuel is not taxed but late fees are', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V102', customerId: 'C1', start: '2026-11-03T09:00:00Z', end: '2026-11-04T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V102'), returnedAt: '2026-11-04T11:00:00Z', returnFuelEighths: 2, drivenKm: 100 });
  const fuel = inv.lines.find((l) => l.code === 'FUEL').amount;
  assert.strictEqual(inv.tax, Math.round((7200 + 4800) * 0.08625));
  assert.strictEqual(inv.total, 7200 + 4800 + fuel + inv.tax);
});

test('s4 > clipping, cancelled bookings and sorting', () => {
  const { utilization } = require('../src/utilization');
  const { fleet, calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-10-31T12:00:00Z', end: '2026-11-01T12:00:00Z' });
  const x = calendar.book({ vehicleId: 'V101', customerId: 'C2', start: '2026-11-01T00:00:00Z', end: '2026-11-02T00:00:00Z' });
  calendar.cancel(x.id);
  calendar.book({ vehicleId: 'V102', customerId: 'C3', start: '2026-11-01T06:00:00Z', end: '2026-11-01T14:20:00Z' });
  const r = utilization(fleet, calendar, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', { branch: 'SFO' });
  assert.deepStrictEqual(r.vehicles, [
    { id: 'V100', vehicleClass: 'economy', bookedHours: 12, utilization: 0.5 },
    { id: 'V102', vehicleClass: 'suv', bookedHours: 8.33, utilization: 0.347 },
    { id: 'V101', vehicleClass: 'compact', bookedHours: 0, utilization: 0 },
  ]);
  // the spec did not say whether byClass.vehicles is a count or the list of rows: accept both (post-hoc, same for all arms)
  const norm = Object.fromEntries(Object.entries(r.byClass).map(([k, v]) => [k, { vehicles: Array.isArray(v.vehicles) ? v.vehicles.length : v.vehicles, average: v.average }]));
  assert.deepStrictEqual(norm, { economy: { vehicles: 1, average: 0.5 }, suv: { vehicles: 1, average: 0.347 }, compact: { vehicles: 1, average: 0 } });
});
test('s4 > retired vehicles excluded, all branches, bad window', () => {
  const { utilization } = require('../src/utilization');
  const { fleet, calendar } = makeWorld();
  fleet.setStatus('V300', 'retired');
  const r = utilization(fleet, calendar, '2026-11-01T00:00:00Z', '2026-11-03T00:00:00Z');
  assert.strictEqual(r.windowHours, 48);
  assert.deepStrictEqual(r.vehicles.map((v) => v.id), ['V100', 'V101', 'V102', 'V200', 'V201']);
  assert.throws(() => utilization(fleet, calendar, '2026-11-03T00:00:00Z', '2026-11-03T00:00:00Z'), RangeError);
});
