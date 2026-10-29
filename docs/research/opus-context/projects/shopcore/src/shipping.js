'use strict';
// Shipping quotes.
//
// Zones are matched by postal-code prefix. When several prefixes match, the LONGEST prefix wins
// (e.g. "9" covers the west coast but "941" is San Francisco with its own zone).
// Each zone has weight brackets: the first bracket whose maxGrams >= parcel weight is used.
// Parcels heavier than the last bracket pay the last bracket price plus perKgOver for each
// started kilogram above it.
// Orders whose merchandise total (after discounts, before tax) is >= freeThreshold ship free with
// the 'standard' method only.

class ShippingError extends Error {
  constructor(message, code = 'SHIPPING') {
    super(message);
    this.name = 'ShippingError';
    this.code = code;
  }
}

const ZONES = [
  { id: 'Z-WEST', prefixes: ['9'], brackets: [{ maxGrams: 500, price: 599 }, { maxGrams: 2000, price: 899 }, { maxGrams: 10000, price: 1999 }], perKgOver: 150 },
  { id: 'Z-SF', prefixes: ['941'], brackets: [{ maxGrams: 500, price: 499 }, { maxGrams: 2000, price: 699 }, { maxGrams: 10000, price: 1599 }], perKgOver: 120 },
  { id: 'Z-EAST', prefixes: ['0', '1'], brackets: [{ maxGrams: 500, price: 649 }, { maxGrams: 2000, price: 949 }, { maxGrams: 10000, price: 2099 }], perKgOver: 160 },
  { id: 'Z-NYC', prefixes: ['100', '101', '102'], brackets: [{ maxGrams: 500, price: 549 }, { maxGrams: 2000, price: 799 }, { maxGrams: 10000, price: 1799 }], perKgOver: 140 },
  { id: 'Z-CENTRAL', prefixes: ['4', '5', '6'], brackets: [{ maxGrams: 500, price: 579 }, { maxGrams: 2000, price: 859 }, { maxGrams: 10000, price: 1899 }], perKgOver: 140 },
  { id: 'Z-SOUTH', prefixes: ['2', '3', '7'], brackets: [{ maxGrams: 500, price: 619 }, { maxGrams: 2000, price: 909 }, { maxGrams: 10000, price: 1949 }], perKgOver: 150 },
  { id: 'Z-MOUNTAIN', prefixes: ['8'], brackets: [{ maxGrams: 500, price: 639 }, { maxGrams: 2000, price: 929 }, { maxGrams: 10000, price: 2049 }], perKgOver: 155 },
];

const METHODS = {
  standard: { multiplier: 1, days: 5 },
  express: { multiplier: 1.8, days: 2 },
  overnight: { multiplier: 3, days: 1 },
};

const DEFAULT_FREE_THRESHOLD = 7500;

function findZone(postalCode, zones = ZONES) {
  const pc = String(postalCode || '').trim();
  if (!/^\d{5}$/.test(pc)) throw new ShippingError(`invalid postal code ${postalCode}`, 'BAD_POSTAL');
  let best = null;
  let bestLen = -1;
  for (const z of zones) {
    for (const p of z.prefixes) {
      if (pc.startsWith(p) && p.length > bestLen) {
        best = z;
        bestLen = p.length;
      }
    }
  }
  if (!best) throw new ShippingError(`no zone for ${pc}`, 'NO_ZONE');
  return best;
}

function basePrice(zone, grams) {
  if (!Number.isInteger(grams) || grams < 0) throw new ShippingError(`invalid weight ${grams}`, 'BAD_WEIGHT');
  for (const b of zone.brackets) if (grams <= b.maxGrams) return b.price;
  const last = zone.brackets[zone.brackets.length - 1];
  const overKg = Math.ceil((grams - last.maxGrams) / 1000);
  return last.price + overKg * zone.perKgOver;
}

function quote({ postalCode, grams, method = 'standard', merchandiseTotal = 0, freeThreshold = DEFAULT_FREE_THRESHOLD }) {
  const m = METHODS[method];
  if (!m) throw new ShippingError(`unknown method ${method}`, 'BAD_METHOD');
  const zone = findZone(postalCode);
  if (method === 'standard' && freeThreshold != null && merchandiseTotal >= freeThreshold) {
    return { zone: zone.id, method, price: 0, days: m.days, free: true };
  }
  const price = Math.round(basePrice(zone, grams) * m.multiplier);
  return { zone: zone.id, method, price, days: m.days, free: false };
}

function quoteAll(args) {
  return Object.keys(METHODS).map((method) => quote({ ...args, method }));
}

module.exports = { ShippingError, ZONES, METHODS, DEFAULT_FREE_THRESHOLD, findZone, basePrice, quote, quoteAll };
