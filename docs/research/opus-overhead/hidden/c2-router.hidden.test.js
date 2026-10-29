'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Router, RouteError } = require('../src');

const bad = (p) => assert.throws(() => new Router().add(p, 'x'), (e) => e instanceof RouteError && e instanceof Error && e.name === 'RouteError', p);

test('h invalid patterns', () => {
  for (const p of ['a/b', '/:1x', '/:', '/*x/y', '/:a?/b', '/:a(\\d+)?', '/:a([)', '/:a/:a', '/a//b', '/a:b', '/a*', '/a(b)', '/*9']) bad(p);
});

test('h query and fragment are ignored', () => {
  const r = new Router().add('/a/:x', 'a');
  assert.deepEqual(r.match('/a/1?x=/b#c'), { name: 'a', params: { x: '1' } });
  assert.deepEqual(r.match('/a/1#frag?x'), { name: 'a', params: { x: '1' } });
  assert.equal(r.match('a/1'), null);
});

test('h trailing slash handling', () => {
  const r = new Router().add('/a/', 'a').add('/', 'root');
  assert.equal(r.match('/a').name, 'a');
  assert.equal(r.match('/a/').name, 'a');
  assert.equal(r.match('/').name, 'root');
  assert.equal(r.match('/a//'), null);
  const s = new Router({ strictSlash: true }).add('/a', 'noslash').add('/b/', 'slash');
  assert.equal(s.match('/a').name, 'noslash');
  assert.equal(s.match('/a/'), null);
  assert.equal(s.match('/b/').name, 'slash');
  assert.equal(s.match('/b'), null);
});

test('h empty segments never match', () => {
  const r = new Router().add('/a/*rest', 'w').add('/a/:x/b', 'p');
  assert.equal(r.match('/a//b'), null);
  assert.equal(r.match('//a'), null);
});

test('h percent decoding', () => {
  const r = new Router().add('/files/:name', 'f').add('/café', 'cafe');
  assert.deepEqual(r.match('/files/a%2Fb'), { name: 'f', params: { name: 'a/b' } });
  assert.deepEqual(r.match('/files/hello%20world'), { name: 'f', params: { name: 'hello world' } });
  assert.equal(r.match('/caf%C3%A9').name, 'cafe');
  assert.equal(r.match('/files/%E0%A4%A'), null);
  assert.equal(r.match('/files/100%'), null);
});

test('h case sensitivity', () => {
  const r = new Router().add('/Users/:Id', 'u');
  assert.deepEqual(r.match('/uSERS/AbC'), { name: 'u', params: { Id: 'AbC' } });
  const s = new Router({ caseSensitive: true }).add('/Users/:id', 'u');
  assert.equal(s.match('/users/1'), null);
  assert.equal(s.match('/Users/1').name, 'u');
});

test('h constrained parameters match the whole segment', () => {
  const r = new Router().add('/n/:id(\\d+)', 'num').add('/n/:slug', 'slug').add('/v/:v(a|b)', 'ab');
  assert.deepEqual(r.match('/n/42'), { name: 'num', params: { id: '42' } });
  assert.deepEqual(r.match('/n/42x'), { name: 'slug', params: { slug: '42x' } });
  assert.equal(r.match('/v/a').name, 'ab');
  assert.equal(r.match('/v/ab'), null);
});

test('h optional parameters', () => {
  const r = new Router().add('/p/:page?', 'p');
  assert.deepEqual(r.match('/p'), { name: 'p', params: {} });
  assert.ok(!('page' in r.match('/p').params));
  assert.deepEqual(r.match('/p/3'), { name: 'p', params: { page: '3' } });
  assert.equal(r.match('/p/3/4'), null);
});

test('h wildcards', () => {
  const r = new Router().add('/files/*path', 'f').add('/any/*', 'any');
  assert.deepEqual(r.match('/files/a/b%20c/d'), { name: 'f', params: { path: 'a/b c/d' } });
  assert.deepEqual(r.match('/files'), { name: 'f', params: { path: '' } });
  assert.deepEqual(r.match('/any/x'), { name: 'any', params: { wildcard: 'x' } });
});

test('h priority by segment rank', () => {
  const r = new Router()
    .add('/users/:id', 'param')
    .add('/users/me', 'static')
    .add('/users/:id(\\d+)', 'constrained')
    .add('/users/*', 'wild')
    .add('/users/:id?', 'optional');
  assert.equal(r.match('/users/me').name, 'static');
  assert.equal(r.match('/users/7').name, 'constrained');
  assert.equal(r.match('/users/bob').name, 'param');
  assert.equal(r.match('/users').name, 'optional');
  assert.equal(r.match('/users/a/b').name, 'wild');
});

test('h priority is decided left to right', () => {
  const r = new Router().add('/:y/b', 'yb').add('/a/:x', 'ax');
  assert.equal(r.match('/a/b').name, 'ax');
});

test('h shorter route wins when tied, then insertion order', () => {
  const r = new Router().add('/a/*', 'w').add('/a/:x?', 'o').add('/a', 'exact');
  assert.equal(r.match('/a').name, 'exact');
  const s = new Router().add('/a/*', 'w').add('/a/:x?', 'o');
  assert.equal(s.match('/a').name, 'o');
  const t = new Router().add('/k/:a', 'first').add('/k/:b', 'second');
  assert.deepEqual(t.match('/k/1'), { name: 'first', params: { a: '1' } });
});

test('h add is chainable, unknown paths give null', () => {
  const r = new Router();
  assert.equal(r.add('/x', 'x'), r);
  assert.equal(r.match('/y'), null);
  assert.equal(r.match('/x/y'), null);
});
