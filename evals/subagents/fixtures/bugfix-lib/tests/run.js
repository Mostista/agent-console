'use strict';
const assert = require('node:assert');
const { calc, show, formatNumber } = require('../index');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('adds and subtracts left to right', () => assert.strictEqual(calc('10 - 4 - 3'), 3));
test('multiplication binds tighter than addition', () => assert.strictEqual(calc('2 + 3 * 4'), 14));
test('parentheses override precedence', () => assert.strictEqual(calc('(2 + 3) * 4'), 20));
test('division and remainder', () => assert.strictEqual(calc('7 / 2 + 7 % 4'), 6.5));
test('unary minus', () => assert.strictEqual(calc('-3 + 5'), 2));
test('unary minus binds looser than power', () => assert.strictEqual(calc('-2 ^ 2'), -4));
test('a single power', () => assert.strictEqual(calc('2 ^ 10'), 1024));
test('power is right associative: 2 ^ 3 ^ 2', () => assert.strictEqual(calc('2 ^ 3 ^ 2'), 512));
test('power is right associative: 2 ^ 2 ^ 3', () => assert.strictEqual(calc('2 ^ 2 ^ 3'), 256));
test('parentheses on the left of a power', () => assert.strictEqual(calc('(2 ^ 3) ^ 2'), 64));
test('variables', () => assert.strictEqual(calc('2 * (x + 1)', { x: 4 }), 10));
test('functions', () => assert.strictEqual(calc('max(1, 7, 3) + sqrt(16)'), 11));
test('pi', () => assert.ok(Math.abs(calc('pi * 2') - 6.283185307179586) < 1e-12));
test('division by zero is an error', () => assert.throws(() => calc('1 / 0'), /division by zero/));
test('unknown names are an error', () => assert.throws(() => calc('y + 1'), /unknown name "y"/));
test('a stray character is a parse error', () => assert.throws(() => calc('2 $ 3'), /unexpected character/));
test('show prints the grouping of a precedence chain', () => assert.strictEqual(show('1 + 2 * 3'), '(1 + (2 * 3))'));
test('formatNumber hides float noise', () => assert.strictEqual(formatNumber(0.1 + 0.2), '0.3'));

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
