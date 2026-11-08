'use strict';
const assert = require('node:assert');
const { test } = require('./harness');
const { main } = require('../lib/cli');

test('cli eval: a short sum', () => assert.deepStrictEqual(main(['eval', '2 + 3 * 4']), { code: 0, stdout: '14', stderr: '' }));
test('cli show: a short expression', () => assert.strictEqual(main(['show', '1 + 2 * 3']).stdout, '(1 + (2 * 3))'));
test('cli: a parse error exits with 1 and says so', () => {
  const r = main(['eval', '2 $ 3']);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /^error: unexpected character/);
});
test('cli: no command prints the usage and exits with 2', () => assert.strictEqual(main([]).code, 2));
test('cli repl: a variable is used on the next line', () => assert.strictEqual(main(['repl'], 'x = 4\nx * 2').stdout, 'x = 4\nx * 2 = 8'));
test('cli repl: a variable set twice keeps its latest value', () => assert.strictEqual(main(['repl'], 'n = 1\nn = n + 5\nn * 2').stdout, 'n = 1\nn = 6\nn * 2 = 12'));
test('cli eval: a factorial in a sum', () => assert.strictEqual(main(['eval', '4! + 1']).stdout, '25'));
test('cli eval: a 17 character product', () => assert.strictEqual(main(['eval', '2 * (3 + 4) * 100']).stdout, '1400'));
test('cli show: a 33 character expression', () => assert.strictEqual(main(['show', '(1 + 2) * (3 + 4) * (5 + 6) * 777']).stdout, '((((1 + 2) * (3 + 4)) * (5 + 6)) * 777)'));
test('cli repl: a four line program', () => assert.strictEqual(main(['repl'], 'a = 100\nb = 200\nc = a + b + 100\nc').stdout, 'a = 100\nb = 200\nc = 400\nc = 400'));
test('cli eval: a long sum ending in a factorial', () => assert.strictEqual(main(['eval', '10 + 20 + 30 + 4!']).stdout, '84'));
test('cli repl: a reassigned variable in a long program', () => assert.strictEqual(main(['repl'], 'x = 2\nx = x * 3\nx').stdout, 'x = 2\nx = 6\nx = 6'));
