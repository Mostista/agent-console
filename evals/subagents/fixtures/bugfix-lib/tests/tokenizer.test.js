'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { tokenize } = require('../lib/tokenizer');

const kinds = (src) => tokenize(src).map((t) => t.type);

test('tokenizer: numbers and operators', () => assert.deepStrictEqual(kinds('1 + 2'), ['num', 'op', 'num']));
test('tokenizer: a leading decimal point', () => assert.strictEqual(tokenize('.5')[0].value, 0.5));
test('tokenizer: identifiers may contain digits', () => assert.deepStrictEqual(tokenize('x1 + y')[0], { type: 'id', value: 'x1', pos: 0 }));
test('tokenizer: a bang is its own kind', () => assert.deepStrictEqual(kinds('5!'), ['num', 'bang']));
test('tokenizer: a stray character is a parse error', () => assert.throws(() => tokenize('2 $ 3'), /unexpected character/));
