'use strict';

const { InventoryError } = require('./errors');
const { MIN_SKU, MAX_SKU } = require('./constants');

const SKU_SHAPE = /^[A-Z0-9-]+$/;

/** Upper-cases and trims a stock code; letters, digits and dashes only. */
function normaliseSku(value) {
  const sku = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (sku.length < MIN_SKU || sku.length > MAX_SKU || !SKU_SHAPE.test(sku)) {
    throw new InventoryError('E_SKU', `bad stock code: ${String(value)}`);
  }
  return sku;
}

module.exports = { normaliseSku };
