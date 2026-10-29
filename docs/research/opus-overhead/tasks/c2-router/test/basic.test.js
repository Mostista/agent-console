'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Router, RouteError } = require('../src');

test('static and parameter routes', () => {
  const r = new Router().add('/', 'home').add('/users/:id', 'user');
  assert.deepEqual(r.match('/'), { name: 'home', params: {} });
  assert.deepEqual(r.match('/users/42'), { name: 'user', params: { id: '42' } });
  assert.equal(r.match('/nope'), null);
});

test('static beats parameter', () => {
  const r = new Router().add('/users/:id', 'user').add('/users/me', 'me');
  assert.equal(r.match('/users/me').name, 'me');
});

test('wildcard', () => {
  const r = new Router().add('/files/*path', 'files');
  assert.deepEqual(r.match('/files/a/b.txt'), { name: 'files', params: { path: 'a/b.txt' } });
});

test('invalid pattern', () => {
  assert.throws(() => new Router().add('/a/*rest/b', 'x'), RouteError);
});
