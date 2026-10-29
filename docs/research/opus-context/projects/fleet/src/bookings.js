'use strict';
// Booking calendar.
//
// A booking occupies the half-open interval [start, end) in UTC (ISO strings with time, e.g.
// "2026-11-02T09:00:00Z"). After every booking the vehicle needs a cleaning buffer
// (BUFFER_MINUTES) before the next booking may start. So a new booking [s, e) conflicts with an
// existing booking [S, E) when s < E + buffer AND S < e + buffer.
// Cancelled bookings never conflict.

const BUFFER_MINUTES = 120;
const MIN = 60 * 1000;

class BookingError extends Error {
  constructor(message, code = 'BOOKING') {
    super(message);
    this.name = 'BookingError';
    this.code = code;
  }
}

function parseTime(s) {
  const t = Date.parse(s);
  if (Number.isNaN(t) || !/T\d{2}:\d{2}/.test(String(s))) throw new BookingError(`invalid time ${s}`, 'BAD_TIME');
  return t;
}

class BookingCalendar {
  constructor(fleet, { bufferMinutes = BUFFER_MINUTES } = {}) {
    this.fleet = fleet;
    this.bufferMs = bufferMinutes * MIN;
    this.bookings = new Map();
    this.seq = 0;
  }

  conflicts(vehicleId, start, end, ignoreId = null) {
    const s = parseTime(start);
    const e = parseTime(end);
    const out = [];
    for (const b of this.bookings.values()) {
      if (b.vehicleId !== vehicleId || b.status === 'cancelled' || b.id === ignoreId) continue;
      if (s < b.endMs + this.bufferMs && b.startMs < e + this.bufferMs) out.push(b);
    }
    return out;
  }

  book({ vehicleId, customerId, start, end, pickupBranch, returnBranch }) {
    const v = this.fleet.get(vehicleId);
    if (v.status !== 'available') throw new BookingError(`${vehicleId} is ${v.status}`, 'NOT_AVAILABLE');
    const s = parseTime(start);
    const e = parseTime(end);
    if (e <= s) throw new BookingError('end must be after start', 'BAD_RANGE');
    if (!customerId) throw new BookingError('customerId is required', 'NO_CUSTOMER');
    const clash = this.conflicts(vehicleId, start, end);
    if (clash.length) throw new BookingError(`${vehicleId} is booked (${clash.map((b) => b.id).join(', ')})`, 'CONFLICT');
    const id = `B${++this.seq}`;
    const b = {
      id, vehicleId, customerId, start, end, startMs: s, endMs: e,
      pickupBranch: pickupBranch || v.branch, returnBranch: returnBranch || pickupBranch || v.branch,
      status: 'confirmed',
    };
    this.bookings.set(id, b);
    return b;
  }

  cancel(id) {
    const b = this.get(id);
    if (b.status === 'completed') throw new BookingError('cannot cancel a completed booking', 'COMPLETED');
    b.status = 'cancelled';
    return b;
  }

  complete(id) {
    const b = this.get(id);
    if (b.status !== 'confirmed') throw new BookingError(`cannot complete a ${b.status} booking`, 'BAD_STATE');
    b.status = 'completed';
    return b;
  }

  get(id) {
    const b = this.bookings.get(id);
    if (!b) throw new BookingError(`unknown booking ${id}`, 'UNKNOWN');
    return b;
  }

  // Vehicles of a class at a branch that are free for [start, end).
  available({ vehicleClass, branch, start, end }) {
    return this.fleet.find({ vehicleClass, branch }).filter((v) => this.conflicts(v.id, start, end).length === 0);
  }

  forVehicle(vehicleId) {
    return [...this.bookings.values()].filter((b) => b.vehicleId === vehicleId).sort((a, b) => a.startMs - b.startMs);
  }
}

module.exports = { BookingCalendar, BookingError, BUFFER_MINUTES, parseTime };
