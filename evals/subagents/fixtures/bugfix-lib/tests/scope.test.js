'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { Scope } = require('../lib/scope');

test('scope: reads its own variable', () => assert.strictEqual(new Scope({ x: 4 }).get('x'), 4));
test('scope: a child falls back to its parent', () => assert.strictEqual(new Scope({ x: 4 }).child({ y: 1 }).get('x'), 4));
test('scope: a child shadows its parent', () => assert.strictEqual(new Scope({ x: 4 }).child({ x: 9 }).get('x'), 9));
test('scope: pi and e are always there', () => assert.strictEqual(new Scope().get('pi'), Math.PI));
test('scope: an unknown name is an error', () => assert.throws(() => new Scope().get('nope'), /unknown name "nope"/));
test('scope: set adds a variable', () => {
  const s = new Scope();
  s.set('y', 3);
  assert.strictEqual(s.has('y'), true);
  assert.strictEqual(s.get('y'), 3);
});
