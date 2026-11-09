'use strict';

const { Account } = require('./account');
const { InventoryError, accountNotFound } = require('./errors');
const { makeIdGenerator } = require('./ids');
const { ACCOUNT_PREFIX } = require('./constants');

/** Keeps the accounts of a ledger, in the order they were opened. Names are unique, ignoring case. */
class AccountStore {
  constructor() {
    this.byId = new Map();
    this.nextId = makeIdGenerator(ACCOUNT_PREFIX);
  }

  create(name) {
    const probe = String(name).trim().toLowerCase();
    for (const account of this.byId.values()) {
      if (account.name.toLowerCase() === probe) {
        throw new InventoryError('E_DUP', `Account name already used: ${account.name}`);
      }
    }
    const account = new Account(this.nextId(), name);
    this.byId.set(account.id, account);
    return account;
  }

  get(id) {
    const account = this.byId.get(id);
    if (!account) throw accountNotFound(id);
    return account;
  }

  all() {
    return [...this.byId.values()];
  }
}

module.exports = { AccountStore };
