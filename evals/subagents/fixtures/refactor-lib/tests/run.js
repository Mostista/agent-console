'use strict';

// Prints PASS <name> / FAIL <name> for each case and a final "N passed, M failed" line. Exit code 1 when any case fails.
const assert = require('node:assert/strict');

const cases = [];
const test = (name, fn) => cases.push({ name, fn });
global.test = test;
global.assert = assert;

require('./cases-account');
require('./cases-ledger');
require('./cases-report');

let passed = 0;
let failed = 0;
for (const c of cases) {
  try {
    c.fn();
    passed += 1;
    console.log(`PASS ${c.name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${c.name}: ${String(err && err.message).split('\n')[0]}`);
  }
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
