'use strict';
class Stock {
  constructor() { this.onHand = new Map(); }
  key(warehouse, sku) { return `${warehouse}|${sku}`; }
  set(warehouse, sku, qty) { this.onHand.set(this.key(warehouse, sku), qty); }
  add(warehouse, sku, qty) { this.onHand.set(this.key(warehouse, sku), this.get(warehouse, sku) + qty); }
  get(warehouse, sku) { return this.onHand.get(this.key(warehouse, sku)) || 0; }
}
module.exports = { Stock };
