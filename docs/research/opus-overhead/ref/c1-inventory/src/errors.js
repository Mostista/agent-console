'use strict';
class InsufficientStock extends Error {
  constructor(sku, requested, available) {
    super(`Insufficient stock for ${sku}: requested ${requested}, available ${available}`);
    this.name = 'InsufficientStock';
    this.sku = sku;
    this.requested = requested;
    this.available = available;
  }
}
module.exports = { InsufficientStock };
