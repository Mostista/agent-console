'use strict';

const { InventoryError } = require('./errors');

/** A trimmed, non-empty string of at most `max` characters. */
function requireText(value, label, max) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InventoryError('E_INVALID', `${label} must be a non-empty text`);
  }
  const text = value.trim();
  if (text.length > max) throw new InventoryError('E_INVALID', `${label} is longer than ${max} characters`);
  return text;
}

/** A whole number above zero. */
function requireQuantity(value) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new InventoryError('E_INVALID', 'quantity must be a whole number above zero');
  }
  return value;
}

/** A number of zero or more. */
function requireUnitCost(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new InventoryError('E_INVALID', 'unit cost must be a number of zero or more');
  }
  return value;
}

module.exports = { requireText, requireQuantity, requireUnitCost };
