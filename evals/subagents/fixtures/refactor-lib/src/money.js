'use strict';

/** Formats an amount with two decimals and the currency code after it: "12.50 EUR". */
function formatMoney(amount, currency) {
  return `${amount.toFixed(2)} ${currency || 'EUR'}`;
}

/** Reads "12.5" or "12,50" into a number; NaN when it is not an amount. */
function parseMoney(text) {
  return Number(String(text).trim().replace(',', '.'));
}

module.exports = { formatMoney, parseMoney };
