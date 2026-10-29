'use strict';
// Rental pricing.
//
// Billable days: the rental length in hours divided by 24, rounded UP, except that the first
// GRACE_MINUTES (59) of any started day are free. Example: 24h59m = 1 day, 25h = 2 days.
// Minimum 1 day.
// Daily rate comes from DAILY_RATES by vehicle class (cents).
// Weekend surcharge: each billable day whose calendar date (UTC, counted from the pickup date)
// falls on a Saturday or Sunday costs WEEKEND_SURCHARGE_PCT more.
// Weekly deal: every full block of 7 billable days includes 1 free day (the cheapest day in the block
// is free, i.e. a weekday when there is one).
// Long rental: rentals of 30+ billable days get LONG_RENTAL_PCT off the rental subtotal
// (after the weekly deal).
// One-way rentals (return branch != pickup branch) add ONE_WAY_FEE[class].

const DAILY_RATES = { economy: 3900, compact: 4500, suv: 7200, van: 8500, luxury: 14900 };
const ONE_WAY_FEE = { economy: 4500, compact: 4500, suv: 6500, van: 8000, luxury: 12000 };
const WEEKEND_SURCHARGE_PCT = 15;
const LONG_RENTAL_PCT = 20;
const GRACE_MINUTES = 59;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

class RateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RateError';
  }
}

function billableDays(startMs, endMs) {
  if (!(endMs > startMs)) throw new RateError('end must be after start');
  const minutes = Math.round((endMs - startMs) / 60000);
  const full = Math.floor(minutes / (24 * 60));
  const rest = minutes - full * 24 * 60;
  const days = full + (rest > GRACE_MINUTES ? 1 : 0);
  return Math.max(days, 1);
}

function dayRates(vehicleClass, startMs, days) {
  const base = DAILY_RATES[vehicleClass];
  if (!base) throw new RateError(`unknown class ${vehicleClass}`);
  const out = [];
  for (let i = 0; i < days; i++) {
    const wd = new Date(startMs + i * DAY).getUTCDay();
    const weekend = wd === 0 || wd === 6;
    out.push({ index: i, weekend, amount: weekend ? Math.round((base * (100 + WEEKEND_SURCHARGE_PCT)) / 100) : base });
  }
  return out;
}

function quoteRental({ vehicleClass, start, end, pickupBranch, returnBranch }) {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const days = billableDays(s, e);
  const perDay = dayRates(vehicleClass, s, days);
  let gross = perDay.reduce((a, d) => a + d.amount, 0);
  let weeklyFree = 0;
  for (let b = 0; b + 7 <= days; b += 7) {
    const block = perDay.slice(b, b + 7);
    weeklyFree += Math.min(...block.map((d) => d.amount));
  }
  const afterWeekly = gross - weeklyFree;
  const longDiscount = days >= 30 ? Math.round((afterWeekly * LONG_RENTAL_PCT) / 100) : 0;
  const oneWay = pickupBranch && returnBranch && pickupBranch !== returnBranch ? ONE_WAY_FEE[vehicleClass] : 0;
  const rental = afterWeekly - longDiscount;
  return { days, perDay, gross, weeklyFree, longDiscount, rental, oneWayFee: oneWay, total: rental + oneWay };
}

module.exports = { DAILY_RATES, ONE_WAY_FEE, WEEKEND_SURCHARGE_PCT, LONG_RENTAL_PCT, GRACE_MINUTES, RateError, billableDays, dayRates, quoteRental };
