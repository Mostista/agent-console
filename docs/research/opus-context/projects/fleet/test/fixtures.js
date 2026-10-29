'use strict';
const { Fleet } = require('../src/vehicles');
const { BookingCalendar } = require('../src/bookings');
const { Loyalty } = require('../src/loyalty');

function makeFleet() {
  const f = new Fleet();
  f.add({ id: 'V100', model: 'Corolla', vehicleClass: 'economy', branch: 'SFO', odometerKm: 12000, tankLiters: 48, inServiceSince: '2025-06-15' });
  f.add({ id: 'V101', model: 'Civic', vehicleClass: 'compact', branch: 'SFO', odometerKm: 8000, tankLiters: 47 });
  f.add({ id: 'V102', model: 'RAV4', vehicleClass: 'suv', branch: 'SFO', odometerKm: 30000, tankLiters: 55 });
  f.add({ id: 'V200', model: 'Sienna', vehicleClass: 'van', branch: 'LAX', odometerKm: 5000, tankLiters: 68 });
  f.add({ id: 'V201', model: 'Model S', vehicleClass: 'luxury', branch: 'LAX', odometerKm: 1000, tankLiters: 80 });
  f.add({ id: 'V300', model: 'Yaris', vehicleClass: 'economy', branch: 'JFK', odometerKm: 22000, tankLiters: 42 });
  return f;
}

function makeWorld() {
  const fleet = makeFleet();
  const calendar = new BookingCalendar(fleet);
  const loyalty = new Loyalty();
  return { fleet, calendar, loyalty };
}

module.exports = { makeFleet, makeWorld };
