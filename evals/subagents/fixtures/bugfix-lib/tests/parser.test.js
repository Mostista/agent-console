'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { tokenize } = require('../lib/tokenizer');
const { parse } = require('../lib/parser');
const { Registry, plugins } = require('../lib/plugins');

const tree = (src, registry) => parse(tokenize(src), registry);

test('parser: multiplication binds tighter than addition', () => {
  const t = tree('1 + 2 * 3');
  assert.strictEqual(t.op, '+');
  assert.strictEqual(t.right.op, '*');
});
test('parser: subtraction groups to the left', () => {
  const t = tree('10 - 4 - 3');
  assert.strictEqual(t.left.op, '-');
  assert.strictEqual(t.right.type, 'num');
});
test('parser: power groups to the right', () => {
  const t = tree('2 ^ 3 ^ 2');
  assert.strictEqual(t.left.type, 'num');
  assert.strictEqual(t.right.op, '^');
});
test('parser: a unary minus is looser than a power', () => {
  const t = tree('-2 ^ 2');
  assert.strictEqual(t.type, 'unary');
  assert.strictEqual(t.arg.op, '^');
});
test('parser: call arguments', () => {
  const t = tree('max(1, 2, 3)');
  assert.strictEqual(t.type, 'call');
  assert.strictEqual(t.args.length, 3);
});
test('parser: a postfix token needs a plugin', () => assert.throws(() => tree('3!'), /unexpected "!"/));
test('parser: a postfix token with the factorial plugin', () => {
  const t = tree('3!', new Registry().register(plugins.factorial));
  assert.strictEqual(t.type, 'postfix');
  assert.strictEqual(t.arg.value, 3);
});
