'use strict';

/** Every failure of the library: a stable `code` for callers and a message for people. */
class InventoryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'InventoryError';
    this.code = code;
  }
}

/** The error for an account id that does not exist. */
function accountNotFound(id) {
  return new InventoryError('E_NOT_FOUND', `Account not found: ${id}`);
}

/** The error for an account that was closed and cannot take part in a movement. */
function accountClosed(id) {
  return new InventoryError('E_CLOSED', `Account ${id} is closed`);
}

module.exports = { InventoryError, accountNotFound, accountClosed };
