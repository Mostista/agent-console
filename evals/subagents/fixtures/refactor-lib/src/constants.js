'use strict';

// Limits and names shared by the whole library.
const MAX_NAME = 40;
const MIN_SKU = 2;
const MAX_SKU = 12;
const ENTRY_TYPES = ['receive', 'issue', 'transfer'];
const ACCOUNT_PREFIX = 'AC';
const ENTRY_PREFIX = 'EN';

module.exports = { MAX_NAME, MIN_SKU, MAX_SKU, ENTRY_TYPES, ACCOUNT_PREFIX, ENTRY_PREFIX };
