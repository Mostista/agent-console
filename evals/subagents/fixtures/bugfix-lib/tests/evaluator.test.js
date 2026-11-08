'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { tokenize } = require('../lib/tokenizer');
const { parse } = require('../lib/parser');
const { evaluate } = require('../lib/evaluator');
const { Scope } = require('../lib/scope');
const { createRegistry } = require('../lib/plugins');

const run = (src, vars = {}, registry = null) => evaluate(parse(tokenize(src), registry), new Scope(vars), registry);

test('evaluator: multiplication before addition', () => assert.strictEqual(run('2 + 3 * 4'), 14));
test('evaluator: power is right associative', () => assert.strictEqual(run('2 ^ 3 ^ 2'), 512));
test('evaluator: a unary minus is looser than a power', () => assert.strictEqual(run('-2 ^ 2'), -4));
test('evaluator: division and remainder', () => assert.strictEqual(run('7 / 2 + 7 % 4'), 6.5));
test('evaluator: variables', () => assert.strictEqual(run('x * 2', { x: 4 }), 8));
test('evaluator: built-in functions', () => assert.strictEqual(run('max(1, 7, 3) + sqrt(16)'), 11));
test('evaluator: division by zero is an error', () => assert.throws(() => run('1 / 0'), /division by zero/));
test('evaluator: a plugin function through the registry', () => assert.strictEqual(run('mean(1, 2, 3)', {}, createRegistry()), 2));
