'use strict';
const { InsufficientStock } = require('./errors');

function orderWarehouses(warehouses) {
  return [...warehouses].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function allocate(reservations, warehouses, sku, qty, { allowPartial = false } = {}) {
  const plan = [];
  let left = qty;
  for (const w of orderWarehouses(warehouses)) {
    if (left === 0) break;
    const avail = reservations.available(w.id, sku);
    if (avail <= 0) continue;
    const take = Math.min(avail, left);
    plan.push({ warehouse: w.id, qty: take });
    left -= take;
  }
  if (left > 0 && !allowPartial) throw new InsufficientStock(sku, qty, qty - left);
  return plan.map((p) => ({ ...p, reservation: reservations.reserve(p.warehouse, sku, p.qty) }));
}

module.exports = { allocate, orderWarehouses };
