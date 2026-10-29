'use strict';
// Pricing rules: quantity tiers, coupons and how discounts combine.
//
// Quantity tiers (per line): a tier applies when line quantity >= tier.minQty. The tier with the
// highest minQty that applies wins. Tier discount is a percent off the unit price.
//
// Coupons:
//   { code, type: 'percent'|'fixed', value, minSubtotal?, expires?, categories?, stackable? }
//   - percent: value percent off the eligible subtotal
//   - fixed:   value cents off, never more than the eligible subtotal
//   - categories: if set, only lines in those categories are eligible
//   - expires: ISO date; the coupon is valid through the END of that day (UTC)
//   - minSubtotal: compared with the cart subtotal AFTER tier discounts
//   - only one non-stackable coupon may be used; stackable coupons apply after it, in the order given
//
// Every discount amount is rounded to cents per line or per coupon.

const money = require('./money');

class PricingError extends Error {
  constructor(message, code = 'PRICING') {
    super(message);
    this.name = 'PricingError';
    this.code = code;
  }
}

const DEFAULT_TIERS = [
  { minQty: 10, percent: 5 },
  { minQty: 25, percent: 10 },
  { minQty: 100, percent: 15 },
];

function tierFor(qty, tiers = DEFAULT_TIERS) {
  let best = null;
  for (const t of tiers) {
    if (qty >= t.minQty && (!best || t.minQty > best.minQty)) best = t;
  }
  return best;
}

function priceLine(line, tiers = DEFAULT_TIERS) {
  const gross = line.unitPrice * line.qty;
  const tier = tierFor(line.qty, tiers);
  const tierDiscount = tier ? money.percentOf(gross, tier.percent) : 0;
  return { ...line, gross, tierPercent: tier ? tier.percent : 0, tierDiscount, net: gross - tierDiscount };
}

function endOfDayUtc(isoDate) {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new PricingError(`invalid expiry date ${isoDate}`, 'BAD_DATE');
  return d.getTime() + 24 * 3600 * 1000 - 1;
}

function validateCoupon(c) {
  if (!c || typeof c.code !== 'string') throw new PricingError('coupon code is required', 'BAD_COUPON');
  if (c.type !== 'percent' && c.type !== 'fixed') throw new PricingError(`unknown coupon type ${c.type}`, 'BAD_COUPON');
  if (typeof c.value !== 'number' || c.value <= 0) throw new PricingError('coupon value must be positive', 'BAD_COUPON');
  if (c.type === 'percent' && c.value > 100) throw new PricingError('percent coupon cannot exceed 100', 'BAD_COUPON');
}

function couponApplies(c, { subtotal, now }) {
  if (c.expires && now > endOfDayUtc(c.expires)) return { ok: false, reason: 'expired' };
  if (c.minSubtotal && subtotal < c.minSubtotal) return { ok: false, reason: 'below_minimum' };
  return { ok: true };
}

function eligibleAmount(c, lines) {
  const cats = c.categories ? c.categories.map((x) => String(x).toLowerCase()) : null;
  return lines.filter((l) => !cats || cats.includes(l.category)).reduce((a, l) => a + l.net, 0);
}

function couponDiscount(c, base) {
  if (base <= 0) return 0;
  if (c.type === 'percent') return money.percentOf(base, c.value);
  return Math.min(c.value, base);
}

// Price a list of lines ({ sku, category, unitPrice, qty }) with optional coupons.
function priceCart(lines, coupons = [], { tiers = DEFAULT_TIERS, now = Date.now() } = {}) {
  const priced = lines.map((l) => priceLine(l, tiers));
  const subtotal = priced.reduce((a, l) => a + l.net, 0);
  const applied = [];
  const rejected = [];
  let primary = null;
  const stackables = [];
  for (const c of coupons) {
    validateCoupon(c);
    const ok = couponApplies(c, { subtotal, now });
    if (!ok.ok) {
      rejected.push({ code: c.code, reason: ok.reason });
      continue;
    }
    if (c.stackable) stackables.push(c);
    else if (!primary) primary = c;
    else rejected.push({ code: c.code, reason: 'not_stackable' });
  }
  let remaining = subtotal;
  for (const c of [primary, ...stackables].filter(Boolean)) {
    const eligible = Math.min(eligibleAmount(c, priced), remaining);
    const d = Math.min(couponDiscount(c, eligible), remaining);
    if (d > 0) {
      applied.push({ code: c.code, amount: d });
      remaining -= d;
    } else {
      rejected.push({ code: c.code, reason: 'no_eligible_items' });
    }
  }
  const discountTotal = subtotal - remaining;
  return { lines: priced, subtotal, applied, rejected, discountTotal, afterDiscounts: remaining };
}

module.exports = { PricingError, DEFAULT_TIERS, tierFor, priceLine, priceCart, endOfDayUtc };
