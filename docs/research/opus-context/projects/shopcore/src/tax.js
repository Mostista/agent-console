'use strict';
// Sales tax.
//
// A region has one or more tax components, e.g. { name: 'GST', rate: 5 } and optionally a second
// component with compound: true, which is charged on (line base + the earlier components' tax).
// Categories listed in region.exempt are not taxed at all. Category matching is case-insensitive.
//
// Order-level discounts are spread over the lines in proportion to each line's net amount
// (money.allocate) BEFORE tax is computed, so tax is charged on what the customer actually pays.
// Tax is rounded per line and per component.

const money = require('./money');
const { REGIONS } = require('./data/regions');

class TaxError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TaxError';
  }
}

function getRegion(code) {
  const r = REGIONS[String(code || '').toUpperCase()];
  if (!r) throw new TaxError(`unknown tax region ${code}`);
  return r;
}

function isExempt(region, category) {
  const cat = String(category || '').toLowerCase();
  return (region.exempt || []).some((e) => e.toLowerCase() === cat);
}

function lineTax(region, base) {
  let earlier = 0;
  const parts = [];
  for (const comp of region.components) {
    const taxable = comp.compound ? base + earlier : base;
    const amount = money.percentOf(taxable, comp.rate);
    parts.push({ name: comp.name, amount });
    earlier += amount;
  }
  return { total: earlier, parts };
}

// lines: [{ sku, category, net }]; discount: cents to spread over lines before tax.
function computeTax(lines, regionCode, discount = 0) {
  const region = getRegion(regionCode);
  if (lines.length === 0) return { region: region.code, lines: [], total: 0, byComponent: {} };
  const weights = lines.map((l) => Math.max(l.net, 0));
  const totalNet = weights.reduce((a, b) => a + b, 0);
  const shares = totalNet > 0 && discount > 0 ? money.allocate(discount, weights) : lines.map(() => 0);
  const byComponent = {};
  let total = 0;
  const out = lines.map((l, i) => {
    const base = Math.max(l.net - shares[i], 0);
    if (isExempt(region, l.category)) return { sku: l.sku, base, tax: 0, exempt: true };
    const t = lineTax(region, base);
    for (const p of t.parts) byComponent[p.name] = (byComponent[p.name] || 0) + p.amount;
    total += t.total;
    return { sku: l.sku, base, tax: t.total, exempt: false };
  });
  return { region: region.code, lines: out, total, byComponent };
}

// Shipping is taxable in some regions (region.taxShipping). Uses the first component only.
function shippingTax(regionCode, shippingCents) {
  const region = getRegion(regionCode);
  if (!region.taxShipping || shippingCents <= 0) return 0;
  return money.percentOf(shippingCents, region.components[0].rate);
}

module.exports = { TaxError, getRegion, isExempt, lineTax, computeTax, shippingTax };
