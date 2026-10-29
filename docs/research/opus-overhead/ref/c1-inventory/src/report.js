'use strict';
function lowStock(reservations, items) {
  return items
    .map((it) => ({ ...it, available: reservations.available(it.warehouse, it.sku) }))
    .filter((it) => it.available <= it.reorderPoint)
    .sort((a, b) => a.available - b.available || (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0))
    .map(({ warehouse, sku, available }) => ({ warehouse, sku, available }));
}
module.exports = { lowStock };
