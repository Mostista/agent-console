'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { Cache } = require('../lib/cache');
const { splitEvery, approx } = require('../lib/utils');

test('cache: a stored value is read back', () => assert.strictEqual(new Cache(4).set('a', 1).get('a'), 1));
test('cache: the least recently used key goes first', () => {
  const c = new Cache(2);
  c.set('a', 1).set('b', 2);
  c.get('a');
  c.set('c', 3);
  assert.deepStrictEqual([c.has('a'), c.has('b'), c.has('c')], [true, false, true]);
});
test('utils: splitEvery keeps a short text whole', () => assert.deepStrictEqual(splitEvery('abc', 5), ['abc']));
test('utils: splitEvery on an exact multiple', () => assert.deepStrictEqual(splitEvery('abcdefgh', 4), ['abcd', 'efgh']));
test('utils: splitEvery with a two character rest', () => assert.deepStrictEqual(splitEvery('abcdefghij', 4), ['abcd', 'efgh', 'ij']));
test('utils: approx ignores float noise', () => assert.ok(approx(0.1 + 0.2, 0.3)));
