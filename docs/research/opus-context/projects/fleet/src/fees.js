'use strict';
// Return fees.
//
// Late return: the first LATE_GRACE_MINUTES (29) after the booked end are free. After that each
// started hour costs one third of the class daily rate (rounded to cents), but the late fee for any
// started late DAY (24h block counted from the booked end) never exceeds one daily rate.
// Fuel: the car must come back with the tank as full as at pickup (in eighths). Each missing eighth
// costs tankLiters/8 litres at FUEL_PRICE_PER_LITER, plus a flat REFUEL_SERVICE_FEE once if anything
// is missing.
// Mileage: allowance is KM_PER_DAY per billable day; every km above it costs EXCESS_KM_PRICE[class].

const { DAILY_RATES } = require('./rates');

const LATE_GRACE_MINUTES = 29;
const FUEL_PRICE_PER_LITER = 210; // cents
const REFUEL_SERVICE_FEE = 1500;
const KM_PER_DAY = 250;
const EXCESS_KM_PRICE = { economy: 25, compact: 28, suv: 35, van: 40, luxury: 75 };
const HOUR = 3600 * 1000;

class FeeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FeeError';
  }
}

function lateFee(vehicleClass, bookedEndMs, returnedMs) {
  const rate = DAILY_RATES[vehicleClass];
  if (!rate) throw new FeeError(`unknown class ${vehicleClass}`);
  const lateMin = Math.round((returnedMs - bookedEndMs) / 60000);
  if (lateMin <= LATE_GRACE_MINUTES) return { hours: 0, amount: 0 };
  const hours = Math.ceil(lateMin / 60);
  const hourly = Math.round(rate / 3);
  let amount = 0;
  for (let left = hours; left > 0; left -= 24) {
    amount += Math.min(Math.min(left, 24) * hourly, rate);
  }
  return { hours, amount };
}

function fuelFee(tankLiters, pickupEighths, returnEighths) {
  for (const x of [pickupEighths, returnEighths]) {
    if (!Number.isInteger(x) || x < 0 || x > 8) throw new FeeError(`fuel level must be 0..8 eighths, got ${x}`);
  }
  const missing = Math.max(pickupEighths - returnEighths, 0);
  if (missing === 0) return { missingEighths: 0, amount: 0 };
  const litres = (tankLiters / 8) * missing;
  return { missingEighths: missing, amount: Math.round(litres * FUEL_PRICE_PER_LITER) + REFUEL_SERVICE_FEE };
}

function mileageFee(vehicleClass, billableDays, drivenKm) {
  const price = EXCESS_KM_PRICE[vehicleClass];
  if (price === undefined) throw new FeeError(`unknown class ${vehicleClass}`);
  if (!Number.isInteger(drivenKm) || drivenKm < 0) throw new FeeError(`invalid km ${drivenKm}`);
  const allowance = KM_PER_DAY * billableDays;
  const excess = Math.max(drivenKm - allowance, 0);
  return { allowance, excessKm: excess, amount: excess * price };
}

module.exports = { LATE_GRACE_MINUTES, FUEL_PRICE_PER_LITER, REFUEL_SERVICE_FEE, KM_PER_DAY, EXCESS_KM_PRICE, FeeError, lateFee, fuelFee, mileageFee, HOUR };
