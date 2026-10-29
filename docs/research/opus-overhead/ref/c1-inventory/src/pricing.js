'use strict';
function tierFor(tiers, qty) {
  let best = null;
  for (const t of tiers) if (qty >= t.minQty && (!best || t.minQty > best.minQty)) best = t;
  return best;
}

function roundHalfUp(x) {
  return Math.sign(x) * Math.round(Math.abs(x));
}

function lineTotal(unitCents, qty, tiers = []) {
  const t = tierFor(tiers, qty);
  const gross = unitCents * qty;
  if (!t) return gross;
  return gross - roundHalfUp((gross * t.percentOff) / 100);
}

module.exports = { lineTotal, tierFor };
