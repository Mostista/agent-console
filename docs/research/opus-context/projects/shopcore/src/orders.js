'use strict';
// Orders and their lifecycle.
//
//   pending --pay--> paid --ship--> shipped --deliver--> delivered
//   pending --cancel--> cancelled
//   paid    --cancel--> cancelled   (reservation released, payment refunded in full)
//   shipped / delivered cannot be cancelled; use refund() instead.
//
// Refunds: allowed in paid, shipped and delivered. The sum of refunds can never exceed the amount
// paid. Shipping is refundable only while the order has not shipped. When a paid order is cancelled
// the whole paid amount (including shipping) is refunded.

class OrderError extends Error {
  constructor(message, code = 'ORDER') {
    super(message);
    this.name = 'OrderError';
    this.code = code;
  }
}

const TRANSITIONS = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

class OrderService {
  constructor({ inventory, bus = null, clock = () => Date.now() }) {
    this.inventory = inventory;
    this.bus = bus;
    this.clock = clock;
    this.orders = new Map();
    this.seq = 1000;
  }

  _emit(type, order, extra = {}) {
    if (this.bus) this.bus.emit(type, { orderId: order.id, status: order.status, ...extra });
  }

  _get(id) {
    const o = this.orders.get(id);
    if (!o) throw new OrderError(`unknown order ${id}`, 'UNKNOWN_ORDER');
    return o;
  }

  _transition(order, to) {
    if (!TRANSITIONS[order.status].includes(to)) {
      throw new OrderError(`cannot go from ${order.status} to ${to}`, 'BAD_TRANSITION');
    }
    order.history.push({ from: order.status, to, at: this.clock() });
    order.status = to;
  }

  // Create an order from a cart. Reserves inventory for every line.
  place(cart, { customerId }) {
    if (!customerId) throw new OrderError('customerId is required', 'NO_CUSTOMER');
    if (cart.isEmpty()) throw new OrderError('cart is empty', 'EMPTY_CART');
    const totals = cart.totals();
    const id = `O${++this.seq}`;
    const reservation = this.inventory.reserve(id, totals.lines.map((l) => ({ sku: l.sku, qty: l.qty })));
    const order = {
      id,
      customerId,
      status: 'pending',
      lines: totals.lines.map((l) => ({ sku: l.sku, variant: l.variant, qty: l.qty, net: l.net })),
      totals: { merchandise: totals.merchandise, tax: totals.tax, shipping: totals.shipping, total: totals.total },
      reservation,
      paid: 0,
      refunded: 0,
      refunds: [],
      history: [],
      createdAt: this.clock(),
    };
    this.orders.set(id, order);
    this._emit('order.placed', order);
    return order;
  }

  pay(id, amount) {
    const o = this._get(id);
    if (amount !== o.totals.total) throw new OrderError(`payment ${amount} does not match total ${o.totals.total}`, 'BAD_AMOUNT');
    this._transition(o, 'paid');
    o.paid = amount;
    this._emit('order.paid', o);
    return o;
  }

  ship(id) {
    const o = this._get(id);
    this._transition(o, 'shipped');
    o.picks = this.inventory.commit(o.reservation);
    o.reservation = null;
    this._emit('order.shipped', o);
    return o;
  }

  deliver(id) {
    const o = this._get(id);
    this._transition(o, 'delivered');
    this._emit('order.delivered', o);
    return o;
  }

  cancel(id, reason = 'customer_request') {
    const o = this._get(id);
    const wasPaid = o.status === 'paid';
    this._transition(o, 'cancelled');
    if (o.reservation) {
      this.inventory.release(o.reservation);
      o.reservation = null;
    }
    if (wasPaid) {
      const amount = o.paid - o.refunded;
      if (amount > 0) this._recordRefund(o, amount, 'cancellation');
    }
    o.cancelReason = reason;
    this._emit('order.cancelled', o, { reason });
    return o;
  }

  refundable(id) {
    const o = this._get(id);
    if (!['paid', 'shipped', 'delivered'].includes(o.status)) return 0;
    const cap = o.status === 'paid' ? o.paid : o.paid - o.totals.shipping;
    return Math.max(cap - o.refunded, 0);
  }

  refund(id, amount, reason = 'refund') {
    const o = this._get(id);
    if (!Number.isInteger(amount) || amount <= 0) throw new OrderError(`invalid refund amount ${amount}`, 'BAD_AMOUNT');
    if (!['paid', 'shipped', 'delivered'].includes(o.status)) throw new OrderError(`cannot refund a ${o.status} order`, 'BAD_STATE');
    const max = this.refundable(id);
    if (amount > max) throw new OrderError(`refund ${amount} exceeds refundable ${max}`, 'OVER_REFUND');
    this._recordRefund(o, amount, reason);
    return o;
  }

  _recordRefund(o, amount, reason) {
    o.refunded += amount;
    o.refunds.push({ amount, reason, at: this.clock() });
    this._emit('order.refunded', o, { amount });
  }

  get(id) {
    return this._get(id);
  }

  list({ status, customerId } = {}) {
    return [...this.orders.values()].filter((o) => (!status || o.status === status) && (!customerId || o.customerId === customerId));
  }
}

module.exports = { OrderService, OrderError, TRANSITIONS };
