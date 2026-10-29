'use strict';
// Shopping cart: lines + coupons + destination, and the totals calculation that ties
// catalog, pricing, tax and shipping together.
//
// totals():
//   subtotal       = sum of line nets after quantity-tier discounts
//   discount       = coupon discounts (pricing.priceCart)
//   merchandise    = subtotal - discount
//   tax            = tax.computeTax(lines, region, discount) + shipping tax
//   shipping       = shipping.quote(...) using total weight and merchandise
//   total          = merchandise + tax + shipping

const pricing = require('./pricing');
const tax = require('./tax');
const shipping = require('./shipping');

class CartError extends Error {
  constructor(message, code = 'CART') {
    super(message);
    this.name = 'CartError';
    this.code = code;
  }
}

const MAX_QTY_PER_LINE = 999;

class Cart {
  constructor(catalog, { region = 'US-CA', postalCode = '94105', method = 'standard', now = () => Date.now() } = {}) {
    this.catalog = catalog;
    this.lines = new Map(); // ref -> qty
    this.coupons = [];
    this.region = region;
    this.postalCode = postalCode;
    this.method = method;
    this.now = now;
  }

  add(ref, qty = 1) {
    if (!Number.isInteger(qty) || qty <= 0) throw new CartError(`qty must be a positive integer, got ${qty}`, 'BAD_QTY');
    const item = this.catalog.resolve(ref); // throws for unknown sku/variant
    const key = item.variant ? `${item.sku}:${item.variant}` : item.sku;
    const next = (this.lines.get(key) || 0) + qty;
    if (next > MAX_QTY_PER_LINE) throw new CartError(`max ${MAX_QTY_PER_LINE} per line`, 'TOO_MANY');
    this.lines.set(key, next);
    return next;
  }

  setQty(ref, qty) {
    const item = this.catalog.resolve(ref);
    const key = item.variant ? `${item.sku}:${item.variant}` : item.sku;
    if (!this.lines.has(key)) throw new CartError(`${key} is not in the cart`, 'NOT_IN_CART');
    if (qty === 0) {
      this.lines.delete(key);
      return 0;
    }
    if (!Number.isInteger(qty) || qty < 0) throw new CartError(`qty must be a non-negative integer, got ${qty}`, 'BAD_QTY');
    if (qty > MAX_QTY_PER_LINE) throw new CartError(`max ${MAX_QTY_PER_LINE} per line`, 'TOO_MANY');
    this.lines.set(key, qty);
    return qty;
  }

  remove(ref) {
    return this.setQty(ref, 0);
  }

  applyCoupon(coupon) {
    if (this.coupons.some((c) => c.code.toUpperCase() === coupon.code.toUpperCase())) {
      throw new CartError(`coupon ${coupon.code} already applied`, 'DUP_COUPON');
    }
    this.coupons.push(coupon);
  }

  isEmpty() {
    return this.lines.size === 0;
  }

  itemCount() {
    let n = 0;
    for (const q of this.lines.values()) n += q;
    return n;
  }

  resolvedLines() {
    return [...this.lines.entries()].map(([ref, qty]) => {
      const item = this.catalog.resolve(ref);
      return { ref, sku: item.sku, variant: item.variant, name: item.name, category: item.category, unitPrice: item.unitPrice, weightGrams: item.weightGrams, qty };
    });
  }

  weight() {
    return this.resolvedLines().reduce((a, l) => a + l.weightGrams * l.qty, 0);
  }

  totals() {
    const lines = this.resolvedLines();
    if (lines.length === 0) {
      return { lines: [], subtotal: 0, discount: 0, merchandise: 0, tax: 0, shipping: 0, total: 0, coupons: { applied: [], rejected: [] } };
    }
    const priced = pricing.priceCart(lines, this.coupons, { now: this.now() });
    const merchandise = priced.afterDiscounts;
    const ship = shipping.quote({ postalCode: this.postalCode, grams: this.weight(), method: this.method, merchandiseTotal: merchandise });
    const t = tax.computeTax(priced.lines, this.region, priced.discountTotal);
    const shipTax = tax.shippingTax(this.region, ship.price);
    const taxTotal = t.total + shipTax;
    return {
      lines: priced.lines,
      subtotal: priced.subtotal,
      discount: priced.discountTotal,
      merchandise,
      tax: taxTotal,
      taxByComponent: t.byComponent,
      shipping: ship.price,
      shippingZone: ship.zone,
      total: merchandise + taxTotal + ship.price,
      coupons: { applied: priced.applied, rejected: priced.rejected },
    };
  }
}

module.exports = { Cart, CartError, MAX_QTY_PER_LINE };
