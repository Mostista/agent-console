'use strict';

const { AccountStore } = require('./account-store');
const { AuditLog } = require('./audit');
const { Emitter } = require('./events');
const { InventoryError } = require('./errors');
const { makeIdGenerator } = require('./ids');
const { normaliseSku } = require('./sku');
const { requireQuantity, requireUnitCost } = require('./validate');
const { isoDay } = require('./dates');
const { ENTRY_PREFIX } = require('./constants');

/**
 * The ledger opens accounts and records every movement of stock between them.
 * `clock` returns the current Date (tests pass a fixed one).
 */
class Ledger {
  constructor(options = {}) {
    this.clock = options.clock || (() => new Date());
    this.accounts = new AccountStore();
    this.audit = new AuditLog();
    this.events = new Emitter();
    this.nextEntry = makeIdGenerator(ENTRY_PREFIX);
    this.log = [];
  }

  open(name) {
    const account = this.accounts.create(name);
    this.audit.record('open', account.id, isoDay(this.clock()));
    return account;
  }

  get(id) {
    return this.accounts.get(id);
  }

  list() {
    return this.accounts.all();
  }

  close(id) {
    const account = this.accounts.get(id);
    account.close();
    this.audit.record('close', id, isoDay(this.clock()));
    return account;
  }

  receive(accountId, sku, qty, unitCost) {
    const code = normaliseSku(sku);
    requireQuantity(qty);
    requireUnitCost(unitCost);
    this.accounts.get(accountId).add(code, qty, unitCost);
    return this.record({ type: 'receive', accountId, sku: code, qty, value: Math.round(qty * unitCost * 100) / 100 });
  }

  issue(accountId, sku, qty) {
    const code = normaliseSku(sku);
    requireQuantity(qty);
    const value = this.accounts.get(accountId).remove(code, qty);
    return this.record({ type: 'issue', accountId, sku: code, qty, value });
  }

  /** Moves stock from one account to another at the cost it was held at. */
  transfer(fromId, toId, sku, qty) {
    const code = normaliseSku(sku);
    requireQuantity(qty);
    const from = this.accounts.get(fromId);
    const to = this.accounts.get(toId);
    if (from.id === to.id) throw new InventoryError('E_INVALID', 'cannot transfer to the same account');
    if (to.closed) throw new InventoryError('E_CLOSED', `Account ${to.id} is closed`);
    const value = from.remove(code, qty);
    to.add(code, qty, value / qty);
    return this.record({ type: 'transfer', accountId: fromId, toAccountId: toId, sku: code, qty, value });
  }

  /** All entries, oldest first, as copies. */
  entries() {
    return this.log.map((e) => ({ ...e }));
  }

  record(fields) {
    const entry = { id: this.nextEntry(), day: isoDay(this.clock()), ...fields };
    this.log.push(entry);
    this.events.emit('entry', { ...entry });
    return { ...entry };
  }

  on(name, fn) {
    return this.events.on(name, fn);
  }
}

/** Makes a ledger. */
function createLedger(options) {
  return new Ledger(options);
}

module.exports = { Ledger, createLedger };
