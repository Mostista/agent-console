'use strict';

// Characterisation tests: they describe what the library does today and must pass unchanged after a rename.
// The library is reached only through src/index.js. The tests accept either name of the account concept
// (the class, the "...Id" fields, the totals key), so they say nothing about the rename itself.
const lib = require('../src');

const AccountClass = lib.Customer || lib.Account;
const EITHER = (obj, a, b) => (obj[a] !== undefined ? obj[a] : obj[b]);

const accountId = (row) => EITHER(row, 'customerId', 'accountId');
const toAccountId = (row) => EITHER(row, 'toCustomerId', 'toAccountId');
const accountCount = (totals) => EITHER(totals, 'customers', 'accounts');
const byAccount = (report) => (report.byCustomer ? report.byCustomer() : report.byAccount());
const forAccount = (audit, id) => (audit.forCustomer ? audit.forCustomer(id) : audit.forAccount(id));

const DAY = new Date('2026-03-15T10:00:00Z');
function newLedger() {
  return lib.createLedger({ clock: () => DAY });
}

/** Runs fn and returns the error it throws (the test fails when it does not throw). */
function thrown(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected an error and got none');
}

module.exports = { lib, AccountClass, accountId, toAccountId, accountCount, byAccount, forAccount, newLedger, thrown, DAY };
