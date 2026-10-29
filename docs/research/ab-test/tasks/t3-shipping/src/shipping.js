'use strict';
// Legacy shipping quote code: one copy-pasted function per carrier plus a switch dispatcher.

function upsRate(weightKg, zone) {
  if (!(weightKg > 0)) throw new RangeError('weight must be positive');
  if (weightKg > 30) throw new RangeError('ups: max weight is 30kg');
  let mult;
  if (zone === 1) {
    mult = 1;
  } else if (zone === 2) {
    mult = 1.15;
  } else if (zone === 3) {
    mult = 1.35;
  } else {
    throw new RangeError('ups: unsupported zone ' + zone);
  }
  const raw = (5.0 + 1.2 * weightKg) * mult;
  return Math.round(raw * 100) / 100;
}

function fedexRate(weightKg, zone) {
  if (!(weightKg > 0)) throw new RangeError('weight must be positive');
  if (weightKg > 25) throw new RangeError('fedex: max weight is 25kg');
  let mult;
  if (zone === 1) {
    mult = 1;
  } else if (zone === 2) {
    mult = 1.2;
  } else if (zone === 3) {
    mult = 1.5;
  } else {
    throw new RangeError('fedex: unsupported zone ' + zone);
  }
  const raw = (6.5 + 1.0 * weightKg) * mult;
  const rounded = Math.round(raw * 100) / 100;
  return rounded < 8 ? 8 : rounded;
}

function uspsRate(weightKg, zone) {
  if (!(weightKg > 0)) throw new RangeError('weight must be positive');
  if (weightKg > 20) throw new RangeError('usps: max weight is 20kg');
  let mult;
  if (zone === 1) {
    mult = 1;
  } else if (zone === 2) {
    mult = 1.1;
  } else if (zone === 3) {
    mult = 1.25;
  } else {
    throw new RangeError('usps: unsupported zone ' + zone);
  }
  const raw = (3.0 + 0.8 * weightKg) * mult;
  return Math.round(raw * 100) / 100;
}

function quote(carrier, weightKg, zone) {
  switch (carrier) {
    case 'ups':
      return upsRate(weightKg, zone);
    case 'fedex':
      return fedexRate(weightKg, zone);
    case 'usps':
      return uspsRate(weightKg, zone);
    default:
      throw new Error('Unknown carrier: ' + carrier);
  }
}

module.exports = { quote };
