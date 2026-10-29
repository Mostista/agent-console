'use strict';
// Maintenance scheduling.
//
// A vehicle is due for service when EITHER it has driven at least SERVICE_KM[class] km since its
// last service OR at least SERVICE_MONTHS[class] calendar months have passed since the last service
// date (same day-of-month or later counts as a full month; e.g. from 2026-01-31, one month is reached
// on 2026-02-28 because February has no 31st).
// "Due soon" means within 10% of the km interval or within 14 days of the date limit.

const SERVICE_KM = { economy: 15000, compact: 15000, suv: 12000, van: 10000, luxury: 10000 };
const SERVICE_MONTHS = { economy: 12, compact: 12, suv: 9, van: 6, luxury: 6 };
const DAY = 24 * 3600 * 1000;

function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

function serviceStatus(vehicle, todayIso) {
  const kmSince = vehicle.odometerKm - vehicle.lastServiceKm;
  const kmLimit = SERVICE_KM[vehicle.vehicleClass];
  const dueDate = addMonths(vehicle.lastServiceDate, SERVICE_MONTHS[vehicle.vehicleClass]);
  const daysLeft = Math.round((Date.parse(dueDate + 'T00:00:00Z') - Date.parse(todayIso + 'T00:00:00Z')) / DAY);
  const kmLeft = kmLimit - kmSince;
  let status = 'ok';
  if (kmLeft <= 0 || daysLeft <= 0) status = 'due';
  else if (kmLeft <= kmLimit * 0.1 || daysLeft <= 14) status = 'soon';
  return { id: vehicle.id, status, kmLeft, daysLeft, dueDate };
}

function dueList(fleet, todayIso) {
  return [...fleet.vehicles.values()]
    .filter((v) => v.status !== 'retired')
    .map((v) => serviceStatus(v, todayIso))
    .filter((s) => s.status !== 'ok')
    .sort((a, b) => (a.status === b.status ? Math.min(a.kmLeft, a.daysLeft * 100) - Math.min(b.kmLeft, b.daysLeft * 100) : a.status === 'due' ? -1 : 1));
}

function recordService(fleet, id, dateIso) {
  const v = fleet.get(id);
  v.lastServiceKm = v.odometerKm;
  v.lastServiceDate = dateIso;
  if (v.status === 'maintenance') v.status = 'available';
  return v;
}

module.exports = { SERVICE_KM, SERVICE_MONTHS, addMonths, serviceStatus, dueList, recordService };
