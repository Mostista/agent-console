'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { calc, createCalc, plugins } = require('../index');
const { Registry } = require('../lib/plugins');

const withFactorial = () => createCalc({ registry: new Registry().register(plugins.factorial) });

test('plugins: the stats median of an odd and an even list', () => {
  assert.strictEqual(calc('median(5, 1, 3)'), 3);
  assert.strictEqual(calc('median(4, 1, 3, 2)'), 2.5);
});
test('plugins: factorial once it is registered', () => assert.strictEqual(withFactorial().calc('5!'), 120));
test('plugins: factorial of zero is one, of a negative is an error', () => {
  assert.strictEqual(withFactorial().calc('0!'), 1);
  assert.throws(() => withFactorial().calc('(0 - 2)!'), /whole number/);
});
test('plugins: registering a plugin twice is an error', () => assert.throws(() => new Registry().register(plugins.stats).register(plugins.stats), /already registered/));
test('plugins: the default calculator computes 5!', () => assert.strictEqual(calc('5!'), 120));
