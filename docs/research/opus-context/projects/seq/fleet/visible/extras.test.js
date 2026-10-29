'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { priceExtras, ExtrasError } = require('../src/extras');
const { makeWorld } = require('./fixtures');
const { buildInvoice } = require('../src/invoice');

test('extras > child seat and gps for 2 days', () => {
  const r = priceExtras([{ code: 'CHILD_SEAT', qty: 1 }, { code: 'GPS', qty: 1 }], 2);
  assert.deepStrictEqual(r.lines.map((l) => [l.code, l.amount]), [['CHILD_SEAT', 2400], ['GPS', 1800]]);
  assert.strictEqual(r.total, 4200);
});

test('extras > unknown code', () => {
  assert.throws(() => priceExtras([{ code: 'JETPACK', qty: 1 }], 1), ExtrasError);
});

test('extras > invoice line', () => {
  const { fleet, calendar } = makeWorld();
  const b = calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-03T09:00:00Z', end: '2026-11-05T09:00:00Z' });
  const inv = buildInvoice({ booking: b, vehicle: fleet.get('V100'), returnedAt: '2026-11-05T09:00:00Z', returnFuelEighths: 8, drivenKm: 100, extras: [{ code: 'GPS', qty: 1 }] });
  assert.deepStrictEqual(inv.lines.map((l) => l.code), ['RENTAL', 'EXTRA:GPS']);
  assert.strictEqual(inv.tax, Math.round((7800 + 1800) * 0.08625));
});
