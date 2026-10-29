'use strict';
// Exchange rates: rows { date: 'YYYY-MM-DD', currency: 'EUR', perUSD: '0.9200' } (up to 4 decimals).
const SCALE = 10000;

function parseRate(s) {
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(String(s));
  if (!m) throw new TypeError(`Invalid rate: ${s}`);
  return Number(m[1]) * SCALE + Number((m[2] || '').padEnd(4, '0'));
}

class RateTable {
  constructor(rows = []) {
    this.byCurrency = new Map();
    for (const row of rows) {
      if (!this.byCurrency.has(row.currency)) this.byCurrency.set(row.currency, []);
      this.byCurrency.get(row.currency).push({ date: row.date, scaled: parseRate(row.perUSD) });
    }
    for (const list of this.byCurrency.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // Scaled rate (units of `currency` per 1 USD, times 10000) in effect on `date`:
  // the row with the latest date on or before `date`.
  rateOn(currency, date) {
    if (currency === 'USD') return SCALE;
    const list = this.byCurrency.get(currency) || [];
    let best = null;
    for (const r of list) {
      if (r.date <= date) best = r;
      else break;
    }
    if (!best) throw new RangeError(`No ${currency} rate on or before ${date}`);
    return best.scaled;
  }
}

module.exports = { RateTable, parseRate, SCALE };
