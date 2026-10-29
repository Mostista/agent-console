'use strict';
const { InsufficientStock } = require('./errors');

class Reservations {
  constructor({ stock, now = () => Date.now(), ttlMs = 15 * 60 * 1000 }) {
    this.stock = stock;
    this.now = now;
    this.ttlMs = ttlMs;
    this.items = new Map();
    this.nextId = 1;
  }

  isActive(r) {
    return !r.released && this.now() < r.expiresAt;
  }

  reserved(warehouse, sku) {
    let n = 0;
    for (const r of this.items.values()) if (r.warehouse === warehouse && r.sku === sku && this.isActive(r)) n += r.qty;
    return n;
  }

  available(warehouse, sku) {
    return this.stock.get(warehouse, sku) - this.reserved(warehouse, sku);
  }

  reserve(warehouse, sku, qty) {
    if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer');
    const avail = this.available(warehouse, sku);
    if (qty > avail) throw new InsufficientStock(sku, qty, avail);
    const id = `r${this.nextId++}`;
    this.items.set(id, { id, warehouse, sku, qty, expiresAt: this.now() + this.ttlMs, released: false });
    return id;
  }

  release(id) {
    const r = this.items.get(id);
    if (!r || !this.isActive(r)) return false;
    r.released = true;
    return true;
  }

  commit(id) {
    const r = this.items.get(id);
    if (!r || !this.isActive(r)) return false;
    r.released = true;
    this.stock.add(r.warehouse, r.sku, -r.qty);
    return true;
  }
}

module.exports = { Reservations };
