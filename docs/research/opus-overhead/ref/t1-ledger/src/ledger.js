'use strict';
const { toCents, divRoundHalfEven } = require('./money');
const { normalize } = require('./events');

class Ledger {
  constructor({ accounts, rates }) {
    this.accounts = new Map(accounts.map((a) => [a.id, { id: a.id, currency: a.currency, balance: 0 }]));
    this.rates = rates;
    this.postings = [];
    this.rejected = [];
    this.refundedSoFar = new Map();
  }

  convert(cents, from, to, date) {
    if (from === to) return cents;
    return divRoundHalfEven(cents * this.rates.rateOn(to, date), this.rates.rateOn(from, date));
  }

  apply(events) {
    for (const e of normalize(events)) this._apply(e);
    return this;
  }

  balance(accountId) {
    return this.accounts.get(accountId).balance;
  }

  _post(e, account, delta, type) {
    account.balance += delta;
    this.postings.push({ id: e.id, account: account.id, delta, type, ts: e.ts });
  }

  _apply(e) {
    const reject = (reason) => this.rejected.push({ id: e.id, reason });
    const date = new Date(e.ts).toISOString().slice(0, 10);
    switch (e.type) {
      case 'deposit': {
        const a = this.accounts.get(e.account);
        if (!a) return reject('unknown_account');
        return this._post(e, a, this.convert(toCents(e.amount), e.currency, a.currency, date), 'deposit');
      }
      case 'withdraw': {
        const a = this.accounts.get(e.account);
        if (!a) return reject('unknown_account');
        const amt = this.convert(toCents(e.amount), e.currency, a.currency, date);
        if (a.balance < amt) return reject('insufficient_funds');
        return this._post(e, a, -amt, 'withdraw');
      }
      case 'transfer': {
        const from = this.accounts.get(e.from);
        const to = this.accounts.get(e.to);
        if (!from || !to) return reject('unknown_account');
        const cents = toCents(e.amount);
        const debit = this.convert(cents, e.currency, from.currency, date);
        if (from.balance < debit) return reject('insufficient_funds');
        this._post(e, from, -debit, 'transfer_out');
        return this._post(e, to, this.convert(cents, e.currency, to.currency, date), 'transfer_in');
      }
      case 'refund': {
        const orig = this.postings.find((p) => p.id === e.ref && p.type === 'withdraw');
        if (!orig) return reject('unknown_ref');
        const a = this.accounts.get(orig.account);
        const amt = toCents(e.amount);
        const already = this.refundedSoFar.get(e.ref) || 0;
        if (already + amt > -orig.delta) return reject('exceeds_refundable');
        this.refundedSoFar.set(e.ref, already + amt);
        return this._post(e, a, amt, 'refund');
      }
      default:
        return reject('unknown_type');
    }
  }
}

module.exports = { Ledger };
