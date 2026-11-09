'use strict';

const { renderTable } = require('./format');
const { formatMoney } = require('./money');
const { monthOf } = require('./dates');

/** Read-only summaries of a ledger. */
class Report {
  constructor(ledger) {
    this.ledger = ledger;
  }

  /** One row per account, sorted by name: its id, name, quantity and value. */
  byAccount() {
    return this.ledger
      .list()
      .map((a) => ({ accountId: a.id, name: a.name, qty: a.totalQty(), value: a.totalValue() }))
      .sort((x, y) => x.name.localeCompare(y.name));
  }

  /** Where one stock code is held: the accounts with some of it, by account id. */
  stockOf(sku) {
    const code = sku.trim().toUpperCase();
    return this.ledger
      .list()
      .filter((a) => a.qty(code) > 0)
      .map((a) => ({ accountId: a.id, qty: a.qty(code) }));
  }

  totals() {
    const rows = this.byAccount();
    const value = rows.reduce((sum, r) => sum + r.value, 0);
    return { accounts: rows.length, qty: rows.reduce((sum, r) => sum + r.qty, 0), value };
  }

  /** Average cost of one unit of a code over all accounts; 0 when nothing is held. */
  averageCost(sku) {
    const code = sku.trim().toUpperCase();
    let qty = 0;
    let value = 0;
    for (const a of this.ledger.list()) {
      qty += a.qty(code);
      value += a.value(code);
    }
    return qty === 0 ? 0 : Math.round((value / qty) * 100) / 100;
  }

  /** How many entries of each type an account has, as an object. */
  movements(accountId) {
    const counts = { receive: 0, issue: 0, transfer: 0 };
    for (const e of this.ledger.entries()) {
      if (e.accountId === accountId || e.toAccountId === accountId) counts[e.type] += 1;
    }
    return counts;
  }

  /** Entries of one month (YYYY-MM). */
  month(month) {
    return this.ledger.entries().filter((e) => monthOf(e.day) === month);
  }

  render() {
    const rows = this.byAccount().map((r) => [r.name, r.qty, formatMoney(r.value)]);
    return renderTable(['Account', 'Qty', 'Value'], rows);
  }
}

module.exports = { Report };
