'use strict';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Runs every registered test, prints PASS/FAIL lines and a summary, and sets the exit code.
function runAll() {
  let failed = 0;
  for (const t of tests) {
    try {
      t.fn();
      console.log(`PASS ${t.name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${t.name}\n     ${String(err.message).split('\n')[0]}`);
    }
  }
  console.log(`${tests.length - failed} passed, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

module.exports = { test, runAll };
