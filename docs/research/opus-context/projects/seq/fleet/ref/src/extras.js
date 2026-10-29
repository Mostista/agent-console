'use strict';
// Reference solution for the fleet sequence step "extras" (never shown to agents).
const CATALOG = [
  { code: 'CHILD_SEAT', perDay: 1200, cap: 7000, max: 3 },
  { code: 'EXTRA_DRIVER', perDay: 1500, cap: null, max: 4 },
  { code: 'GPS', perDay: 900, cap: 4500, max: 1 },
  { code: 'SNOW_CHAINS', perDay: 600, cap: 3000, max: 1 },
];

class ExtrasError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExtrasError';
  }
}

function priceExtras(extras = [], days, { tier = 'basic' } = {}) {
  const qty = new Map();
  for (const e of extras) {
    const item = CATALOG.find((c) => c.code === e.code);
    if (!item) throw new ExtrasError(`unknown extra ${e.code}`);
    if (!Number.isInteger(e.qty) || e.qty < 1) throw new ExtrasError(`bad qty for ${e.code}`);
    qty.set(e.code, (qty.get(e.code) || 0) + e.qty);
  }
  const lines = [];
  for (const item of CATALOG) {
    const q = qty.get(item.code);
    if (!q) continue;
    if (q > item.max) throw new ExtrasError(`at most ${item.max} ${item.code}`);
    let perUnit = item.perDay * days;
    if (item.cap != null) perUnit = Math.min(perUnit, item.cap);
    if (item.code === 'EXTRA_DRIVER' && tier === 'gold') perUnit = 0;
    lines.push({ code: item.code, qty: q, perUnit, amount: perUnit * q });
  }
  return { lines, total: lines.reduce((a, l) => a + l.amount, 0) };
}

module.exports = { CATALOG, ExtrasError, priceExtras };
