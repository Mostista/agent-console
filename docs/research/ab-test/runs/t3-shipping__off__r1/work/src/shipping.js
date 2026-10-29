'use strict';
// Data-driven shipping quotes: one carrier table, one shared calculation path.

const CARRIERS = {
  ups: { base: 5.0, perKg: 1.2, maxKg: 30, zones: { 1: 1, 2: 1.15, 3: 1.35 } },
  fedex: { base: 6.5, perKg: 1.0, maxKg: 25, zones: { 1: 1, 2: 1.2, 3: 1.5 }, minCharge: 8 },
  usps: { base: 3.0, perKg: 0.8, maxKg: 20, zones: { 1: 1, 2: 1.1, 3: 1.25 } },
  dhl: {
    base: 7.0,
    perKg: 1.5,
    maxKg: 40,
    zones: { 1: 1, 2: 1.25, 3: 1.6, 4: 2.0 },
    surcharge: { aboveKg: 20, amount: 10.0 },
  },
};

function quote(carrier, weightKg, zone) {
  if (!Object.prototype.hasOwnProperty.call(CARRIERS, carrier)) {
    throw new Error('Unknown carrier: ' + carrier);
  }
  const c = CARRIERS[carrier];
  if (!(weightKg > 0)) throw new RangeError('weight must be positive');
  if (weightKg > c.maxKg) throw new RangeError(carrier + ': max weight is ' + c.maxKg + 'kg');
  if (!Object.prototype.hasOwnProperty.call(c.zones, zone)) {
    throw new RangeError(carrier + ': unsupported zone ' + zone);
  }
  let raw = (c.base + c.perKg * weightKg) * c.zones[zone];
  if (c.surcharge && weightKg > c.surcharge.aboveKg) raw += c.surcharge.amount;
  const rounded = Math.round(raw * 100) / 100;
  return c.minCharge !== undefined && rounded < c.minCharge ? c.minCharge : rounded;
}

function listCarriers() {
  return Object.keys(CARRIERS).sort();
}

module.exports = { quote, listCarriers };
