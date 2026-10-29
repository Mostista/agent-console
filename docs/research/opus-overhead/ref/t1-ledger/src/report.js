'use strict';
const { fromCents } = require('./money');

const FREE_WITHDRAWALS = 3;
const FEE_CENTS = 100;

function monthOf(ts) {
  return new Date(ts).toISOString().slice(0, 7);
}

// Monthly statement for one account. `month` is 'YYYY-MM' in UTC.
function monthlyStatement(ledger, accountId, month) {
  const mine = ledger.postings.filter((p) => p.account === accountId);
  let opening = 0;
  const lines = [];
  for (const p of mine) {
    const m = monthOf(p.ts);
    if (m < month) opening += p.delta;
    else if (m === month) lines.push(p);
  }
  const withdrawals = lines.filter((p) => p.type === 'withdraw').length;
  const fee = Math.max(0, withdrawals - FREE_WITHDRAWALS) * FEE_CENTS;
  const net = lines.reduce((s, p) => s + p.delta, 0);
  return {
    account: accountId,
    month,
    opening: fromCents(opening),
    fees: fromCents(fee),
    closing: fromCents(opening + net - fee),
    lines: lines.map((p) => ({ id: p.id, type: p.type, amount: fromCents(p.delta) })),
  };
}

module.exports = { monthlyStatement };
