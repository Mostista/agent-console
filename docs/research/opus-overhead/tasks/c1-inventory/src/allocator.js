'use strict';
const { InsufficientStock } = require('./errors');

function orderWarehouses(warehouses) {
  return [...warehouses].sort((a, b) => a.priority - b.priority);
}

function allocate(reservations, warehouses, sku, qty, { allowPartial = false } = {}) {
  const plan = [];
  let left = qty;
  for (const w of orderWarehouses(warehouses)) {
    if (left === 0) break;
    const avail = reservations.available(w.id, sku);
    if (avail <= 0) continue;
    const take = Math.min(avail, left);
    plan.push({ warehouse: w.id, qty: take, reservation: reservations.reserve(w.id, sku, take) });
    left -= take;
  }
  if (left > 0 && !allowPartial) throw new InsufficientStock(sku, qty, qty - left);
  return plan;
}

module.exports = { allocate, orderWarehouses };
