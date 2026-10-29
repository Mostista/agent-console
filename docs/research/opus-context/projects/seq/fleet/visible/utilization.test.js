'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeWorld } = require('./fixtures');
const { utilization } = require('../src/utilization');

test('utilization > one booking inside the window', () => {
  const { fleet, calendar } = makeWorld();
  calendar.book({ vehicleId: 'V100', customerId: 'C1', start: '2026-11-02T00:00:00Z', end: '2026-11-03T00:00:00Z' });
  const r = utilization(fleet, calendar, '2026-11-01T00:00:00Z', '2026-11-05T00:00:00Z', { branch: 'SFO' });
  assert.strictEqual(r.windowHours, 96);
  assert.deepStrictEqual(r.vehicles[0], { id: 'V100', vehicleClass: 'economy', bookedHours: 24, utilization: 0.25 });
  assert.strictEqual(r.vehicles.length, 3);
});
