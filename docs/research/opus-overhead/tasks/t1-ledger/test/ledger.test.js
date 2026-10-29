'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Ledger, RateTable, monthlyStatement, fromCents, normalize } = require('../src');

const rates = new RateTable([{ date: '2026-01-01', currency: 'EUR', perUSD: '0.9000' }]);
const ev = (id, type, ts, extra) => ({ id, type, ts, seq: 0, ...extra });

test('fromCents pads cents', () => {
  assert.equal(fromCents(105), '1.05');
  assert.equal(fromCents(250), '2.50');
});

test('deposit and withdraw in the account currency', () => {
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply([
    ev('1', 'deposit', '2026-01-05T10:00:00Z', { account: 'a', amount: '100', currency: 'USD' }),
    ev('2', 'withdraw', '2026-01-06T10:00:00Z', { account: 'a', amount: '30.5', currency: 'USD' }),
    ev('3', 'withdraw', '2026-01-07T10:00:00Z', { account: 'a', amount: '80', currency: 'USD' }),
  ]);
  assert.equal(l.balance('a'), 6950);
  assert.deepEqual(l.rejected, [{ id: '3', reason: 'insufficient_funds' }]);
});

test('duplicate ids: first occurrence wins', () => {
  const out = normalize([
    ev('x', 'deposit', '2026-01-05T10:00:00Z', { amount: '1' }),
    ev('x', 'deposit', '2026-01-05T10:00:00Z', { amount: '2' }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].amount, '1');
});

test('refunds are capped at the withdrawn amount in total', () => {
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply([
    ev('1', 'deposit', '2026-01-05T10:00:00Z', { account: 'a', amount: '100', currency: 'USD' }),
    ev('2', 'withdraw', '2026-01-06T10:00:00Z', { account: 'a', amount: '40', currency: 'USD' }),
    ev('3', 'refund', '2026-01-07T10:00:00Z', { ref: '2', amount: '25' }),
    ev('4', 'refund', '2026-01-08T10:00:00Z', { ref: '2', amount: '25' }),
  ]);
  assert.equal(l.balance('a'), 8500);
  assert.deepEqual(l.rejected, [{ id: '4', reason: 'exceeds_refundable' }]);
});

test('statement: three withdrawals are free', () => {
  const evs = [ev('d', 'deposit', '2026-01-02T10:00:00Z', { account: 'a', amount: '100', currency: 'USD' })];
  for (let i = 1; i <= 3; i++) evs.push(ev('w' + i, 'withdraw', `2026-01-1${i}T10:00:00Z`, { account: 'a', amount: '10', currency: 'USD' }));
  const l = new Ledger({ accounts: [{ id: 'a', currency: 'USD' }], rates }).apply(evs);
  const s = monthlyStatement(l, 'a', '2026-01');
  assert.equal(s.fees, '0.00');
  assert.equal(s.closing, '70.00');
});
