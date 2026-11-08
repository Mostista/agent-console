'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { show, createCalc, formatNumber, formatSession } = require('../index');
const { formatEntry } = require('../lib/format');

test('format: formatNumber hides float noise', () => assert.strictEqual(formatNumber(0.1 + 0.2), '0.3'));
test('format: formatNumber keeps a huge number as it is', () => assert.strictEqual(formatNumber(1e21), '1e+21'));
test('format: show prints the grouping of a precedence chain', () => assert.strictEqual(show('1 + 2 * 3'), '(1 + (2 * 3))'));
test('format: show prints a call', () => assert.strictEqual(show('max(1, x)'), 'max(1, x)'));
test('format: an assignment entry', () => assert.strictEqual(formatEntry({ name: 'x', source: '5', value: 5 }), 'x = 5'));
test('format: an expression entry', () => assert.strictEqual(formatEntry({ name: null, source: '1 + 1', value: 2 }), '1 + 1 = 2'));
test('format: a session shows each line with its value', () => {
  const lines = ['x = 2', 'x * 3', 'y = x + 1', 'y * x'];
  assert.strictEqual(formatSession(createCalc().session().runAll(lines)), 'x = 2\nx * 3 = 6\ny = 3\ny * x = 6');
});
test('format: a session shows the new value after a variable is set again', () => {
  const lines = ['x = 2', 'x * 3', 'x = 5', 'x * 3'];
  assert.strictEqual(formatSession(createCalc().session().runAll(lines)), 'x = 2\nx * 3 = 6\nx = 5\nx * 3 = 15');
});
test('format: a counter line reads the value the line before it set', () => {
  const lines = ['n = 1', 'n = n + 1', 'n = n + 1', 'n'];
  assert.strictEqual(formatSession(createCalc().session().runAll(lines)), 'n = 1\nn = 2\nn = 3\nn = 3');
});
test('format: show prints a factorial', () => assert.strictEqual(show('4!'), '4!'));
