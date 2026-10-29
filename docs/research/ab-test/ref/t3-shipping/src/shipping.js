'use strict';
const CARRIERS = {
  ups: { base: 5.0, perKg: 1.2, zones: { 1: 1, 2: 1.15, 3: 1.35 }, maxKg: 30 },
  fedex: { base: 6.5, perKg: 1.0, zones: { 1: 1, 2: 1.2, 3: 1.5 }, maxKg: 25, minCharge: 8 },
  usps: { base: 3.0, perKg: 0.8, zones: { 1: 1, 2: 1.1, 3: 1.25 }, maxKg: 20 },
  dhl: { base: 7.0, perKg: 1.5, zones: { 1: 1, 2: 1.25, 3: 1.6, 4: 2.0 }, maxKg: 40, heavyOverKg: 20, heavySurcharge: 10 },
};

function quote(carrier, weightKg, zone) {
  const c = Object.hasOwn(CARRIERS, carrier) ? CARRIERS[carrier] : undefined;
  if (!c) throw new Error('Unknown carrier: ' + carrier);
  if (!(weightKg > 0)) throw new RangeError('weight must be positive');
  if (weightKg > c.maxKg) throw new RangeError(carrier + ': max weight is ' + c.maxKg + 'kg');
  const mult = Object.hasOwn(c.zones, zone) ? c.zones[zone] : undefined;
  if (mult === undefined) throw new RangeError(carrier + ': unsupported zone ' + zone);
  let raw = (c.base + c.perKg * weightKg) * mult;
  if (c.heavyOverKg !== undefined && weightKg > c.heavyOverKg) raw += c.heavySurcharge;
  const rounded = Math.round(raw * 100) / 100;
  return c.minCharge !== undefined && rounded < c.minCharge ? c.minCharge : rounded;
}

function listCarriers() {
  return Object.keys(CARRIERS).sort();
}

module.exports = { quote, listCarriers };
