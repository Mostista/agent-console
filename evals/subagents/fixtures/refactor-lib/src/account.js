'use strict';

const { requireText } = require('./validate');
const { InventoryError, accountClosed } = require('./errors');
const { MAX_NAME } = require('./constants');

/**
 * An Account is a place that holds stock: a shelf, a van, a warehouse.
 * It keeps a quantity and a total cost per stock code.
 */
class Account {
  constructor(id, name) {
    this.id = id;
    this.name = requireText(name, 'account name', MAX_NAME);
    this.closed = false;
    this.items = new Map(); // sku -> { qty, cost } where cost is the total value of that stock
  }

  qty(sku) {
    const item = this.items.get(sku);
    return item ? item.qty : 0;
  }

  /** The value of the stock of one code, rounded to cents. */
  value(sku) {
    const item = this.items.get(sku);
    return item ? Math.round(item.cost * 100) / 100 : 0;
  }

  totalQty() {
    let total = 0;
    for (const item of this.items.values()) total += item.qty;
    return total;
  }

  /** The value of everything this account holds, rounded to cents. */
  totalValue() {
    let total = 0;
    for (const item of this.items.values()) total += item.cost;
    return Math.round(total * 100) / 100;
  }

  skus() {
    return [...this.items.keys()].sort();
  }

  add(sku, qty, unitCost) {
    if (this.closed) throw accountClosed(this.id);
    const item = this.items.get(sku) || { qty: 0, cost: 0 };
    item.qty += qty;
    item.cost += qty * unitCost;
    this.items.set(sku, item);
  }

  /** Takes stock out at the average cost; returns the value taken, rounded to cents. */
  remove(sku, qty) {
    if (this.closed) throw accountClosed(this.id);
    const item = this.items.get(sku);
    const have = item ? item.qty : 0;
    if (qty > have) {
      throw new InventoryError('E_INSUFFICIENT', `Account ${this.id} holds ${have} of ${sku}, not ${qty}`);
    }
    const taken = Math.round(((item.cost / have) * qty) * 100) / 100;
    item.qty -= qty;
    item.cost -= (item.cost / have) * qty;
    if (item.qty === 0) this.items.delete(sku);
    return taken;
  }

  close() {
    if (this.totalQty() > 0) {
      throw new InventoryError('E_NOT_EMPTY', `Account ${this.id} still holds stock and cannot be closed`);
    }
    this.closed = true;
  }
}

module.exports = { Account };
