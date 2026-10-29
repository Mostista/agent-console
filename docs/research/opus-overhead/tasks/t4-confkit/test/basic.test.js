'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, ConfigError } = require('../src');

test('keys, sections and scalars', () => {
  const c = parse('name = demo\nport = 8080\n\n[db]\nhost = "localhost"\nssl = true\n');
  assert.deepEqual(c, { name: 'demo', port: 8080, db: { host: 'localhost', ssl: true } });
});

test('comments and arrays', () => {
  const c = parse('# comment\n; another\n[s]\nlist = [1, two, "3"]\n');
  assert.deepEqual(c, { s: { list: [1, 'two', '3'] } });
});

test('references', () => {
  const c = parse('host = example.com\n[api]\nurl = "https://${host}/v1"\n');
  assert.equal(c.api.url, 'https://example.com/v1');
});

test('environment override', () => {
  const c = parse('[db]\nport = 5432\n', { env: { APP__DB__PORT: '6543' } });
  assert.equal(c.db.port, 6543);
});

test('errors carry a line number', () => {
  assert.throws(() => parse('a = 1\na = 2\n'), (e) => e instanceof ConfigError && e.line === 2);
});
