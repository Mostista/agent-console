'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compile, FilterSyntaxError } = require('../src');

const people = [
  { name: 'Bobby', age: 30, admin: true, address: { city: 'Oslo' } },
  { name: 'alice', age: 17, admin: false, address: { city: 'Rome' } },
  { name: 'Carol', age: 45, admin: false },
];
const names = (src) => people.filter(compile(src)).map((p) => p.name);

test('comparisons', () => {
  assert.deepEqual(names('age >= 18'), ['Bobby', 'Carol']);
  assert.deepEqual(names("name = 'alice'"), ['alice']);
  assert.deepEqual(names('admin = true'), ['Bobby']);
});

test('and / or precedence', () => {
  assert.deepEqual(names("age < 20 OR age > 40 AND admin = false"), ['alice', 'Carol']);
  assert.deepEqual(names("(age < 20 OR age > 40) AND name ~ 'CAR'"), ['Carol']);
});

test('nested paths and null checks', () => {
  assert.deepEqual(names("address.city = 'Oslo'"), ['Bobby']);
  assert.deepEqual(names('address IS NULL'), ['Carol']);
});

test('in lists', () => {
  assert.deepEqual(names('age IN (17, 45)'), ['alice', 'Carol']);
});

test('syntax errors have a position', () => {
  assert.throws(() => compile('age >= '), (e) => e instanceof FilterSyntaxError && e.position === 7);
});
