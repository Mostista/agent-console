'use strict';

/** Remembers what happened to each account: opened, closed. Newest last. */
class AuditLog {
  constructor() {
    this.rows = [];
  }

  record(action, accountId, day) {
    this.rows.push({ action, accountId, day });
  }

  /** The rows of one account. */
  forAccount(accountId) {
    return this.rows.filter((r) => r.accountId === accountId).map((r) => ({ ...r }));
  }

  count() {
    return this.rows.length;
  }
}

module.exports = { AuditLog };
