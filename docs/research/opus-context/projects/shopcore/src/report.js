'use strict';
// Sales reporting over a list of orders.

const money = require('./money');

function netRevenue(order) {
  if (order.status === 'pending' || order.status === 'cancelled') return 0;
  return order.paid - order.refunded;
}

function summarize(orders, { currency = 'USD' } = {}) {
  const byStatus = {};
  let gross = 0;
  let refunds = 0;
  let net = 0;
  let units = 0;
  const bySku = new Map();
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    gross += o.paid;
    refunds += o.refunded;
    net += netRevenue(o);
    if (o.status === 'cancelled' || o.status === 'pending') continue;
    for (const l of o.lines) {
      units += l.qty;
      const s = bySku.get(l.sku) || { sku: l.sku, units: 0, revenue: 0 };
      s.units += l.qty;
      s.revenue += l.net;
      bySku.set(l.sku, s);
    }
  }
  const top = [...bySku.values()].sort((a, b) => b.revenue - a.revenue || a.sku.localeCompare(b.sku)).slice(0, 5);
  return {
    orders: orders.length,
    byStatus,
    gross,
    refunds,
    net,
    units,
    averageOrder: orders.length ? Math.round(gross / Math.max(1, orders.filter((o) => o.paid > 0).length)) : 0,
    top,
    formatted: { gross: money.format(gross, currency), net: money.format(net, currency) },
  };
}

module.exports = { summarize, netRevenue };
