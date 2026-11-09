'use strict';

const { lib, newLedger, accountId, accountCount, byAccount, forAccount, DAY } = require('./helpers');

function stocked() {
  const l = newLedger();
  const van = l.open('Van');
  const shelf = l.open('Shelf');
  l.receive(van.id, 'bolt', 10, 0.333);
  l.receive(van.id, 'nut', 5, 1);
  l.receive(shelf.id, 'bolt', 30, 0.5);
  return { l, van, shelf, report: new lib.Report(l) };
}

test('report: one row per account, sorted by name', () => {
  const { report, shelf, van } = stocked();
  const rows = byAccount(report);
  assert.deepEqual(rows.map((r) => r.name), ['Shelf', 'Van']);
  assert.deepEqual(rows.map((r) => accountId(r)), [shelf.id, van.id]);
});

test('report: a row holds the quantity and the value of its account', () => {
  const { report } = stocked();
  const [shelfRow, vanRow] = byAccount(report);
  assert.deepEqual([shelfRow.qty, shelfRow.value], [30, 15]);
  assert.deepEqual([vanRow.qty, vanRow.value], [15, 8.33]);
});

test('report: totals count accounts, quantity and value', () => {
  const t = stocked().report.totals();
  assert.equal(accountCount(t), 2);
  assert.equal(t.qty, 45);
  assert.ok(Math.abs(t.value - 23.33) < 1e-9);
});

test('report: stockOf lists the accounts that hold a code, case-insensitively', () => {
  const { report, van, shelf } = stocked();
  assert.deepEqual(report.stockOf(' Bolt ').map((r) => [accountId(r), r.qty]), [[van.id, 10], [shelf.id, 30]]);
  assert.deepEqual(report.stockOf('nut').map((r) => accountId(r)), [van.id]);
  assert.deepEqual(report.stockOf('gear'), []);
});

test('report: averageCost is the value of a code over all accounts per unit, in cents', () => {
  const { report } = stocked();
  assert.equal(report.averageCost('bolt'), 0.46);
});

test('report: averageCost of a code nobody holds is 0', () => {
  assert.equal(stocked().report.averageCost('gear'), 0);
});

test('report: movements count the entries that touch an account', () => {
  const { l, van, shelf, report } = stocked();
  l.transfer(shelf.id, van.id, 'bolt', 5);
  l.issue(van.id, 'nut', 1);
  assert.deepEqual(report.movements(van.id), { receive: 2, issue: 1, transfer: 1 });
  assert.deepEqual(report.movements(shelf.id), { receive: 1, issue: 0, transfer: 1 });
});

test('report: month selects entries by the day of the clock', () => {
  const { report } = stocked();
  assert.equal(report.month('2026-03').length, 3);
  assert.equal(report.month('2026-04').length, 0);
});

test('report: render prints a header and one aligned line per account', () => {
  const lines = stocked().report.render().split('\n');
  assert.equal(lines.length, 3);
  assert.ok(/^Shelf\s+30\s+15\.00 EUR$/.test(lines[1]));
  assert.ok(/^Van\s+15\s+8\.33 EUR$/.test(lines[2]));
});

test('report: the audit log records open and close with the clock day', () => {
  const l = newLedger();
  const a = l.open('Van');
  l.close(a.id);
  const rows = forAccount(l.audit, a.id);
  assert.deepEqual(rows.map((r) => r.action), ['open', 'close']);
  assert.equal(rows[0].day, DAY.toISOString().slice(0, 10));
  assert.equal(l.audit.count(), 2);
});

