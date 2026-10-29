'use strict';
// Reference solution for the fleet sequence step "utilization" (never shown to agents).
function utilization(fleet, calendar, fromIso, toIso, { branch } = {}) {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!(to > from)) throw new RangeError('to must be after from');
  const windowHours = (to - from) / 3600000;
  const rows = [];
  for (const v of fleet.vehicles.values()) {
    if (v.status === 'retired') continue;
    if (branch && v.branch !== branch) continue;
    let ms = 0;
    for (const b of calendar.forVehicle(v.id)) {
      if (b.status === 'cancelled') continue;
      const s = Math.max(b.startMs, from);
      const e = Math.min(b.endMs, to);
      if (e > s) ms += e - s;
    }
    const bookedHours = Math.round((ms / 3600000) * 100) / 100;
    rows.push({ id: v.id, vehicleClass: v.vehicleClass, bookedHours, utilization: Math.round((ms / 3600000 / windowHours) * 1000) / 1000 });
  }
  rows.sort((a, b) => b.utilization - a.utilization || a.id.localeCompare(b.id));
  const byClass = {};
  for (const r of rows) {
    const c = (byClass[r.vehicleClass] = byClass[r.vehicleClass] || { vehicles: 0, sum: 0 });
    c.vehicles++;
    c.sum += r.utilization;
  }
  for (const k of Object.keys(byClass)) byClass[k] = { vehicles: byClass[k].vehicles, average: Math.round((byClass[k].sum / byClass[k].vehicles) * 1000) / 1000 };
  return { windowHours, vehicles: rows, byClass };
}

module.exports = { utilization };
