'use strict';

const { AccountClass, newLedger, thrown, lib } = require('./helpers');

test('account: a new account has an id AC-1 and a trimmed name', () => {
  const a = newLedger().open('  Shelf A ');
  assert.equal(a.id, 'AC-1');
  assert.equal(a.name, 'Shelf A');
});

test('account: ids count up in the order accounts are opened', () => {
  const l = newLedger();
  assert.deepEqual([l.open('A1').id, l.open('B1').id, l.open('C1').id], ['AC-1', 'AC-2', 'AC-3']);
});

test('account: the class is exported and an opened account is an instance of it', () => {
  assert.equal(typeof AccountClass, 'function');
  assert.ok(newLedger().open('Van') instanceof AccountClass);
});

test('account: an empty name is refused with E_INVALID', () => {
  assert.equal(thrown(() => newLedger().open('   ')).code, 'E_INVALID');
});

test('account: a name longer than 40 characters is refused', () => {
  assert.equal(thrown(() => newLedger().open('x'.repeat(41))).code, 'E_INVALID');
  assert.equal(newLedger().open('x'.repeat(40)).name.length, 40);
});

test('account: a name used twice is refused whatever its case', () => {
  const l = newLedger();
  l.open('Shelf A');
  assert.equal(thrown(() => l.open('shelf a')).code, 'E_DUP');
});

test('account: an unknown id gives E_NOT_FOUND', () => {
  assert.equal(thrown(() => newLedger().get('AC-99')).code, 'E_NOT_FOUND');
});

test('account: list returns the accounts in the order they were opened', () => {
  const l = newLedger();
  l.open('Zed');
  l.open('Amy');
  assert.deepEqual(l.list().map((a) => a.name), ['Zed', 'Amy']);
});

test('account: an empty account closes and is then marked closed', () => {
  const l = newLedger();
  const a = l.open('Van');
  l.close(a.id);
  assert.equal(l.get(a.id).closed, true);
});

test('account: an account that holds stock cannot be closed (E_NOT_EMPTY)', () => {
  const l = newLedger();
  const a = l.open('Van');
  l.receive(a.id, 'bolt', 5, 1);
  assert.equal(thrown(() => l.close(a.id)).code, 'E_NOT_EMPTY');
  assert.equal(a.closed, false);
});

test('account: a closed account takes no more stock (E_CLOSED)', () => {
  const l = newLedger();
  const a = l.open('Van');
  l.close(a.id);
  assert.equal(thrown(() => l.receive(a.id, 'bolt', 1, 1)).code, 'E_CLOSED');
});

test('account: totalQty adds all codes and skus are listed in order', () => {
  const l = newLedger();
  const a = l.open('Van');
  l.receive(a.id, 'nut', 4, 0.5);
  l.receive(a.id, 'bolt', 6, 0.25);
  assert.equal(a.totalQty(), 10);
  assert.deepEqual(a.skus(), ['BOLT', 'NUT']);
  assert.equal(lib.formatMoney(a.totalValue()), '3.50 EUR');
});
