'use strict';
// Reference solution for sequence step "giftcards" (never shown to agents).
class GiftCardError extends Error {
  constructor(message, code = 'GIFTCARD') {
    super(message);
    this.name = 'GiftCardError';
    this.code = code;
  }
}

const endOfDay = (iso) => Date.parse(`${iso}T00:00:00.000Z`) + 24 * 3600 * 1000 - 1;

class GiftCardService {
  constructor() {
    this.cards = new Map();
  }

  issue(code, amount, { expires } = {}) {
    if (!/^GC-[A-Z0-9]{8}$/.test(code || '')) throw new GiftCardError(`bad code ${code}`, 'BAD_CODE');
    if (!Number.isInteger(amount) || amount <= 0 || amount > 50000) throw new GiftCardError(`bad amount ${amount}`, 'BAD_AMOUNT');
    if (this.cards.has(code)) throw new GiftCardError(`duplicate ${code}`, 'DUPLICATE');
    const card = { code, issued: amount, balance: amount, expires: expires || null, ledger: [] };
    this.cards.set(code, card);
    return card;
  }

  _get(code) {
    const c = this.cards.get(code);
    if (!c) throw new GiftCardError(`unknown ${code}`, 'UNKNOWN');
    return c;
  }

  balance(code, now = Date.now()) {
    const c = this._get(code);
    if (c.expires && now > endOfDay(c.expires)) return 0;
    return c.balance;
  }

  charge(code, amount, now = Date.now()) {
    const c = this._get(code);
    const n = Math.min(this.balance(code, now), amount);
    c.balance -= n;
    c.ledger.push({ type: 'charge', amount: n });
    return n;
  }

  refund(code, amount) {
    const c = this._get(code);
    if (c.balance + amount > c.issued) throw new GiftCardError('refund exceeds issued amount', 'OVER_REFUND');
    c.balance += amount;
    c.ledger.push({ type: 'refund', amount });
    return c.balance;
  }
}

module.exports = { GiftCardService, GiftCardError };
