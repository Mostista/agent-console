'use strict';

const { newLedger, thrown, accountId, toAccountId } = require('./helpers');

function shelf() {
  const l = newLedger();
  const a = l.open('Shelf');
  const b = l.open('Van');
  return { l, a, b };
}

test('ledger: receive adds quantity and value to the account', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 10, 0.3);
  assert.equal(a.qty('BOLT'), 10);
  assert.equal(a.value('BOLT'), 3);
});

test('ledger: receiving twice keeps one total cost', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 10, 1);
  l.receive(a.id, 'bolt', 10, 3);
  assert.equal(a.qty('BOLT'), 20);
  assert.equal(a.value('BOLT'), 40);
});

test('ledger: issue lowers the quantity and returns an entry', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 10, 2);
  const e = l.issue(a.id, 'bolt', 4);
  assert.equal(a.qty('BOLT'), 6);
  assert.equal(e.type, 'issue');
  assert.equal(e.qty, 4);
});

test('ledger: issue is valued at the average cost', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 10, 1);
  l.receive(a.id, 'bolt', 10, 3);
  assert.equal(l.issue(a.id, 'bolt', 5).value, 10);
  assert.equal(a.value('BOLT'), 30);
});

test('ledger: issuing more than is held gives E_INSUFFICIENT and changes nothing', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 3, 1);
  assert.equal(thrown(() => l.issue(a.id, 'bolt', 4)).code, 'E_INSUFFICIENT');
  assert.equal(a.qty('BOLT'), 3);
  assert.equal(thrown(() => l.issue(a.id, 'nut', 1)).code, 'E_INSUFFICIENT');
});

test('ledger: issuing everything removes the code from the account', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 3, 1);
  l.issue(a.id, 'bolt', 3);
  assert.deepEqual(a.skus(), []);
  assert.equal(a.totalValue(), 0);
});

test('ledger: transfer moves quantity and cost between accounts', () => {
  const { l, a, b } = shelf();
  l.receive(a.id, 'bolt', 10, 2);
  l.transfer(a.id, b.id, 'bolt', 4);
  assert.equal(a.qty('BOLT'), 6);
  assert.equal(b.qty('BOLT'), 4);
  assert.equal(b.value('BOLT'), 8);
});

test('ledger: a transfer entry names both accounts', () => {
  const { l, a, b } = shelf();
  l.receive(a.id, 'bolt', 10, 2);
  const e = l.transfer(a.id, b.id, 'bolt', 1);
  assert.equal(e.type, 'transfer');
  assert.equal(accountId(e), a.id);
  assert.equal(toAccountId(e), b.id);
});

test('ledger: a transfer to a closed account fails and leaves the source alone', () => {
  const { l, a, b } = shelf();
  l.close(b.id);
  l.receive(a.id, 'bolt', 5, 1);
  assert.equal(thrown(() => l.transfer(a.id, b.id, 'bolt', 2)).code, 'E_CLOSED');
  assert.equal(a.qty('BOLT'), 5);
});

test('ledger: a transfer to the same account is refused (E_INVALID)', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 5, 1);
  assert.equal(thrown(() => l.transfer(a.id, a.id, 'bolt', 1)).code, 'E_INVALID');
});

test('ledger: a transfer from or to an unknown account gives E_NOT_FOUND', () => {
  const { l, a } = shelf();
  assert.equal(thrown(() => l.transfer('AC-9', a.id, 'bolt', 1)).code, 'E_NOT_FOUND');
  assert.equal(thrown(() => l.transfer(a.id, 'AC-9', 'bolt', 1)).code, 'E_NOT_FOUND');
});

test('ledger: a transfer of more than is held changes neither account', () => {
  const { l, a, b } = shelf();
  l.receive(a.id, 'bolt', 2, 1);
  assert.equal(thrown(() => l.transfer(a.id, b.id, 'bolt', 3)).code, 'E_INSUFFICIENT');
  assert.equal(a.qty('BOLT'), 2);
  assert.equal(b.qty('BOLT'), 0);
});

test('ledger: quantity must be a whole number above zero', () => {
  const { l, a } = shelf();
  for (const q of [0, -1, 1.5, '2']) assert.equal(thrown(() => l.receive(a.id, 'bolt', q, 1)).code, 'E_INVALID');
});

test('ledger: a negative unit cost is refused, zero is fine', () => {
  const { l, a } = shelf();
  assert.equal(thrown(() => l.receive(a.id, 'bolt', 1, -0.01)).code, 'E_INVALID');
  l.receive(a.id, 'bolt', 1, 0);
  assert.equal(a.qty('BOLT'), 1);
});

test('ledger: stock codes are upper-cased and trimmed', () => {
  const { l, a } = shelf();
  const e = l.receive(a.id, '  bolt-10 ', 1, 1);
  assert.equal(e.sku, 'BOLT-10');
  assert.equal(a.qty('BOLT-10'), 1);
});

test('ledger: a bad stock code gives E_SKU', () => {
  const { l, a } = shelf();
  for (const s of ['x', 'has space', 'way-too-long-code', 'a_b', 7]) assert.equal(thrown(() => l.receive(a.id, s, 1, 1)).code, 'E_SKU');
});

test('ledger: entries are numbered EN-1, EN-2 and carry the clock day', () => {
  const { l, a } = shelf();
  l.receive(a.id, 'bolt', 5, 1);
  l.issue(a.id, 'bolt', 1);
  const rows = l.entries();
  assert.deepEqual(rows.map((r) => r.id), ['EN-1', 'EN-2']);
  assert.equal(rows[0].day, '2026-03-15');
  assert.equal(rows[0].value, 5);
});

test('ledger: listeners hear each entry until they unsubscribe, and entries() returns copies', () => {
  const { l, a } = shelf();
  const heard = [];
  const off = l.on('entry', (e) => heard.push(e.type));
  l.receive(a.id, 'bolt', 5, 1);
  off();
  l.issue(a.id, 'bolt', 1);
  assert.deepEqual(heard, ['receive']);
  l.entries()[0].qty = 999;
  assert.equal(l.entries()[0].qty, 5);
});
