'use strict';
// Loyalty program.
//
// Tiers by spend in the last 365 days (cents): silver >= 50000, gold >= 150000, else basic.
// Earning: 1 point per whole dollar of the RENTAL amount (not fees, not tax), times the tier
// multiplier (basic 1, silver 1.25, gold 1.5), rounded down.
// Redemption: 100 points = 1 dollar (100 cents). At most MAX_REDEEM_PCT (50%) of the rental amount
// may be paid with points, and only whole blocks of 100 points are used.

const TIERS = [
  { name: 'gold', minSpend: 150000, multiplier: 1.5 },
  { name: 'silver', minSpend: 50000, multiplier: 1.25 },
  { name: 'basic', minSpend: 0, multiplier: 1 },
];
const MAX_REDEEM_PCT = 50;
const DAY = 24 * 3600 * 1000;

class LoyaltyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LoyaltyError';
  }
}

class Loyalty {
  constructor() {
    this.members = new Map();
  }

  enroll(customerId) {
    if (this.members.has(customerId)) throw new LoyaltyError(`${customerId} already enrolled`);
    const m = { customerId, points: 0, spend: [] };
    this.members.set(customerId, m);
    return m;
  }

  member(customerId) {
    const m = this.members.get(customerId);
    if (!m) throw new LoyaltyError(`${customerId} is not a member`);
    return m;
  }

  isMember(customerId) {
    return this.members.has(customerId);
  }

  recordSpend(customerId, cents, atMs) {
    this.member(customerId).spend.push({ cents, atMs });
  }

  tier(customerId, nowMs) {
    const m = this.member(customerId);
    const total = m.spend.filter((s) => nowMs - s.atMs < 365 * DAY).reduce((a, s) => a + s.cents, 0);
    return TIERS.find((t) => total >= t.minSpend);
  }

  earn(customerId, rentalCents, nowMs) {
    const t = this.tier(customerId, nowMs);
    const pts = Math.floor(Math.floor(rentalCents / 100) * t.multiplier);
    this.member(customerId).points += pts;
    return pts;
  }

  // How many points can be used against a rental amount, and what discount that gives.
  redeemable(customerId, rentalCents) {
    const m = this.member(customerId);
    const capCents = Math.floor((rentalCents * MAX_REDEEM_PCT) / 100);
    const blocks = Math.min(Math.floor(m.points / 100), Math.floor(capCents / 100));
    return { points: blocks * 100, discount: blocks * 100 };
  }

  redeem(customerId, rentalCents) {
    const r = this.redeemable(customerId, rentalCents);
    this.member(customerId).points -= r.points;
    return r;
  }
}

module.exports = { Loyalty, LoyaltyError, TIERS, MAX_REDEEM_PCT };
