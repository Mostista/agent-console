'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Ledger, RateTable, monthlyStatement, fromCents, toCents, normalize } = require('../src');
const ev = (id, type, ts, extra, seq = 0) => ({ id, type, ts, seq, ...extra });

test('h fromCents negatives and zero', () => {
  assert.equal(fromCents(-5), '-0.05');
  assert.equal(fromCents(0), '0.00');
  assert.equal(fromCents(-1234), '-12.34');
  assert.equal(toCents('12.3'), 1230);
});

test('h rate dated the same day applies', () => {
  const r = new RateTable([
    { date: '2026-02-10', currency: 'EUR', perUSD: '0.5000' },
    { date: '2026-01-01', currency: 'EUR', perUSD: '0.8000' },
  ]);
  assert.equal(r.rateOn('EUR', '2026-02-10'), 5000);
  assert.equal(r.rateOn('EUR', '2026-02-09'), 8000);
  assert.throws(() => r.rateOn('EUR', '2025-12-31'), RangeError);
});

test('h ordering uses the instant, not the string', () => {
  const out = normalize([
    ev('a', 'deposit', '2026-01-05T10:00:00+00:00', {}),
    ev('b', 'deposit', '2026-01-05T11:00:00+03:00', {}), // 08:00Z, earlier
  ]);
  assert.deepEqual(out.map((e) => e.id), ['b', 'a']);
});

test('h ties broken by seq then feed position', () => {
  const out = normalize([
    ev('a', 'deposit', '2026-01-05T10:00:00Z', {}, 2),
    ev('b', 'deposit', '2026-01-05T12:00:00+02:00', {}, 1),
    ev('c', 'deposit', '2026-01-05T10:00:00.000Z', {}, 2),
  ]);
  assert.deepEqual(out.map((e) => e.id), ['b', 'a', 'c']);
});

test('h ordering decides insufficient funds', () => {
  const rates = new RateTable([]);
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply([
    ev('w', 'withdraw', '2026-01-05T10:30:00Z', { account: 'a', amount: '50', currency: 'USD' }),
    ev('d', 'deposit', '2026-01-05T12:00:00+02:00', { account: 'a', amount: '100', currency: 'USD' }), // 10:00Z
  ]);
  assert.equal(l.balance('a'), 5000);
  assert.deepEqual(l.rejected, []);
});

test('h conversion rounds half to even', () => {
  const rates = new RateTable([{ date: '2026-01-01', currency: 'EUR', perUSD: '2.0000' }]);
  const l = new Ledger({ accounts: [{ id: 'u', currency: 'USD' }, { id: 'v', currency: 'USD' }], rates }).apply([
    ev('1', 'deposit', '2026-01-05T10:00:00Z', { account: 'u', amount: '1.25', currency: 'EUR' }), // 62.5 -> 62
    ev('2', 'deposit', '2026-01-05T10:00:00Z', { account: 'v', amount: '1.27', currency: 'EUR' }), // 63.5 -> 64
  ]);
  assert.equal(l.balance('u'), 62);
  assert.equal(l.balance('v'), 64);
});

test('h conversion uses the UTC date of the event', () => {
  const rates = new RateTable([
    { date: '2026-01-01', currency: 'EUR', perUSD: '1.0000' },
    { date: '2026-01-06', currency: 'EUR', perUSD: '2.0000' },
  ]);
  const l = new Ledger({ accounts: [{ id: 'e', currency: 'EUR' }], rates }).apply([
    // local date 2026-01-06, UTC date 2026-01-05 -> rate 1.0
    ev('1', 'deposit', '2026-01-06T01:00:00+03:00', { account: 'e', amount: '10', currency: 'USD' }),
    // UTC date 2026-01-06 exactly -> rate 2.0 (same-day row applies)
    ev('2', 'deposit', '2026-01-06T00:00:00Z', { account: 'e', amount: '10', currency: 'USD' }),
  ]);
  assert.equal(l.balance('e'), 1000 + 2000);
});

test('h transfer converts both legs from the event amount', () => {
  const rates = new RateTable([
    { date: '2026-01-01', currency: 'EUR', perUSD: '0.9000' },
    { date: '2026-01-01', currency: 'GBP', perUSD: '0.8000' },
  ]);
  const l = new Ledger({ accounts: [{ id: 'e', currency: 'EUR' }, { id: 'g', currency: 'GBP' }], rates }).apply([
    ev('1', 'deposit', '2026-01-02T10:00:00Z', { account: 'e', amount: '100', currency: 'EUR' }),
    ev('2', 'transfer', '2026-01-03T10:00:00Z', { from: 'e', to: 'g', amount: '10', currency: 'USD' }),
  ]);
  assert.equal(l.balance('e'), 10000 - 900);
  assert.equal(l.balance('g'), 800);
});

test('h statement months are UTC months', () => {
  const rates = new RateTable([]);
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply([
    ev('1', 'deposit', '2026-01-15T10:00:00Z', { account: 'a', amount: '100', currency: 'USD' }),
    ev('2', 'deposit', '2026-03-01T01:30:00+02:00', { account: 'a', amount: '5', currency: 'USD' }), // Feb in UTC
    ev('3', 'deposit', '2026-02-28T23:30:00-02:00', { account: 'a', amount: '7', currency: 'USD' }), // Mar in UTC
  ]);
  const feb = monthlyStatement(l, 'a', '2026-02');
  assert.equal(feb.opening, '100.00');
  assert.deepEqual(feb.lines.map((x) => x.id), ['2']);
  assert.equal(feb.closing, '105.00');
  const mar = monthlyStatement(l, 'a', '2026-03');
  assert.equal(mar.opening, '105.00');
  assert.deepEqual(mar.lines, [{ id: '3', type: 'deposit', amount: '7.00' }]);
});

test('h fees from the 4th accepted withdrawal only', () => {
  const rates = new RateTable([]);
  const evs = [ev('d', 'deposit', '2026-01-02T10:00:00Z', { account: 'a', amount: '45', currency: 'USD' })];
  for (let i = 1; i <= 5; i++) evs.push(ev('w' + i, 'withdraw', `2026-01-1${i}T10:00:00Z`, { account: 'a', amount: '10', currency: 'USD' }));
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply(evs);
  assert.deepEqual(l.rejected, [{ id: 'w5', reason: 'insufficient_funds' }]);
  const s = monthlyStatement(l, 'a', '2026-01');
  assert.equal(s.fees, '1.00');
  assert.equal(s.closing, '4.00');
});

test('h refund edge cases', () => {
  const rates = new RateTable([]);
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply([
    ev('1', 'deposit', '2026-01-05T10:00:00Z', { account: 'a', amount: '100', currency: 'USD' }),
    ev('2', 'withdraw', '2026-01-06T10:00:00Z', { account: 'a', amount: '40', currency: 'USD' }),
    ev('3', 'refund', '2026-01-07T10:00:00Z', { ref: '2', amount: '15' }),
    ev('4', 'refund', '2026-01-07T11:00:00Z', { ref: '2', amount: '25' }),
    ev('5', 'refund', '2026-01-07T12:00:00Z', { ref: '2', amount: '0.01' }),
    ev('6', 'refund', '2026-01-07T13:00:00Z', { ref: '1', amount: '1' }),
    ev('7', 'bonus', '2026-01-07T14:00:00Z', { account: 'a', amount: '1' }),
  ]);
  assert.equal(l.balance('a'), 10000);
  assert.deepEqual(l.rejected, [
    { id: '5', reason: 'exceeds_refundable' }, { id: '6', reason: 'unknown_ref' }, { id: '7', reason: 'unknown_type' },
  ]);
});
