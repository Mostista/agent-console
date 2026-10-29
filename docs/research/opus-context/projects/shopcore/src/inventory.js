'use strict';
// Multi-warehouse inventory with reservations.
//   onHand(sku)    = physical units across warehouses
//   reserved(sku)  = units held by open reservations
//   available(sku) = onHand - reserved

class InventoryError extends Error {
  constructor(message, code = 'INVENTORY') {
    super(message);
    this.name = 'InventoryError';
    this.code = code;
  }
}

class Inventory {
  constructor({ bus = null, lowStockThreshold = 5 } = {}) {
    this.stock = new Map(); // sku -> Map(warehouse -> qty)
    this.reservations = new Map(); // reservationId -> { orderId, lines: Map(sku -> qty), createdAt }
    this.bus = bus;
    this.lowStockThreshold = lowStockThreshold;
    this.seq = 0;
  }

  _emit(type, payload) {
    if (this.bus) this.bus.emit(type, payload);
  }

  receive(sku, warehouse, qty) {
    if (!Number.isInteger(qty) || qty <= 0) throw new InventoryError(`qty must be a positive integer, got ${qty}`, 'BAD_QTY');
    if (!this.stock.has(sku)) this.stock.set(sku, new Map());
    const wh = this.stock.get(sku);
    wh.set(warehouse, (wh.get(warehouse) || 0) + qty);
    this._emit('inventory.received', { sku, warehouse, qty });
    return this.onHand(sku);
  }

  onHand(sku) {
    const wh = this.stock.get(sku);
    if (!wh) return 0;
    let total = 0;
    for (const q of wh.values()) total += q;
    return total;
  }

  reserved(sku) {
    let total = 0;
    for (const r of this.reservations.values()) total += r.lines.get(sku) || 0;
    return total;
  }

  available(sku) {
    return this.onHand(sku) - this.reserved(sku);
  }

  // Reserve all lines atomically: either every line is reserved or none is.
  reserve(orderId, lines) {
    if (!Array.isArray(lines) || lines.length === 0) throw new InventoryError('lines must be a non-empty array', 'BAD_LINES');
    const wanted = new Map();
    for (const { sku, qty } of lines) {
      if (!Number.isInteger(qty) || qty <= 0) throw new InventoryError(`qty must be a positive integer, got ${qty}`, 'BAD_QTY');
      wanted.set(sku, (wanted.get(sku) || 0) + qty);
    }
    for (const [sku, qty] of wanted) {
      if (this.available(sku) < qty) {
        throw new InventoryError(`insufficient stock for ${sku}: want ${qty}, available ${this.available(sku)}`, 'INSUFFICIENT');
      }
    }
    const id = `R${++this.seq}`;
    this.reservations.set(id, { orderId, lines: wanted, createdAt: Date.now() });
    this._emit('inventory.reserved', { id, orderId });
    return id;
  }

  // Release some or all of a reservation's units for one sku (or all skus if sku omitted).
  release(reservationId, sku, qty) {
    const r = this.reservations.get(reservationId);
    if (!r) throw new InventoryError(`unknown reservation ${reservationId}`, 'UNKNOWN_RESERVATION');
    if (sku === undefined) {
      this.reservations.delete(reservationId);
      this._emit('inventory.released', { id: reservationId, all: true });
      return;
    }
    const held = r.lines.get(sku) || 0;
    const n = qty === undefined ? held : qty;
    if (n > held) throw new InventoryError(`cannot release ${n} of ${sku}, only ${held} held`, 'OVER_RELEASE');
    if (held - n === 0) r.lines.delete(sku);
    else r.lines.set(sku, held - n);
    if (r.lines.size === 0) this.reservations.delete(reservationId);
    this._emit('inventory.released', { id: reservationId, sku, qty: n });
  }

  // Convert a reservation into a shipment: units leave the warehouses (largest stock first).
  commit(reservationId) {
    const r = this.reservations.get(reservationId);
    if (!r) throw new InventoryError(`unknown reservation ${reservationId}`, 'UNKNOWN_RESERVATION');
    const picks = [];
    for (const [sku, qty] of r.lines) {
      let left = qty;
      const wh = [...(this.stock.get(sku) || new Map()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      for (const [warehouse, have] of wh) {
        if (left === 0) break;
        const take = Math.min(have, left);
        if (take === 0) continue;
        this.stock.get(sku).set(warehouse, have - take);
        picks.push({ sku, warehouse, qty: take });
        left -= take;
      }
      if (left > 0) throw new InventoryError(`stock vanished for ${sku}`, 'CORRUPT');
      if (this.onHand(sku) <= this.lowStockThreshold) this._emit('inventory.low', { sku, onHand: this.onHand(sku) });
    }
    this.reservations.delete(reservationId);
    this._emit('inventory.committed', { id: reservationId, picks });
    return picks;
  }

  // Drop reservations older than maxAgeMs. Returns the ids that expired.
  expire(maxAgeMs, now = Date.now()) {
    const gone = [];
    for (const [id, r] of this.reservations) {
      if (now - r.createdAt >= maxAgeMs) {
        this.reservations.delete(id);
        gone.push(id);
      }
    }
    if (gone.length) this._emit('inventory.expired', { ids: gone });
    return gone;
  }

  snapshot() {
    const out = {};
    for (const [sku] of this.stock) out[sku] = { onHand: this.onHand(sku), reserved: this.reserved(sku), available: this.available(sku) };
    return out;
  }
}

module.exports = { Inventory, InventoryError };
