'use strict';
const { toCents, fromCents, percentOf } = require('./money');

function computeInvoice(items, opts = {}) {
  const { discountPct = 0, taxPct = 0 } = opts;
  let subtotal = 0;
  for (const it of items) {
    subtotal += toCents(it.price) * it.qty;
  }
  const discount = percentOf(subtotal, discountPct);
  const tax = percentOf(subtotal, taxPct);
  const total = subtotal - discount + tax;
  return {
    subtotal: fromCents(subtotal),
    discount: fromCents(discount),
    tax: fromCents(tax),
    total: fromCents(total),
  };
}

module.exports = { computeInvoice };
