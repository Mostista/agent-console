'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LRU } = require('../src/lru');
const { createCache } = require('../src/cache');

function clock(start = 1000) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } };
  return c;
}

test('lru evicts the least recently used key', () => {
  const l = new LRU(2);
  l.set('a', 1);
  l.set('b', 2);
  l.get('a');
  l.set('c', 3);
  assert.deepEqual(l.keys(), ['c', 'a']);
  assert.equal(l.peek('b'), undefined);
});

test('lru get of the least recently used key moves it to the front', () => {
  const l = new LRU(3);
  l.set('a', 1);
  l.set('b', 2);
  l.set('c', 3);
  l.get('a');
  assert.deepEqual(l.keys(), ['a', 'c', 'b']);
  l.set('d', 4);
  assert.deepEqual(l.keys(), ['d', 'a', 'c']);
});

test('lru delete of tail and head keeps the list consistent', () => {
  const l = new LRU(3);
  l.set('a', 1);
  l.set('b', 2);
  l.set('c', 3);
  assert.equal(l.delete('a'), true);
  assert.equal(l.delete('zzz'), false);
  l.set('d', 4);
  l.set('e', 5);
  assert.deepEqual(l.keys(), ['e', 'd', 'c']);
});

test('lru capacity validation', () => {
  assert.throws(() => new LRU(0), RangeError);
  assert.throws(() => new LRU(1.5), RangeError);
});

test('entries are fresh before expiry and expired exactly at expiry', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 100, now: c.now });
  cache.set('a', 1);
  c.advance(99);
  assert.equal(cache.get('a'), 1);
  c.advance(1);
  assert.equal(cache.get('a'), undefined);
});

test('expired entries are removed and stop counting towards size', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 50, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2);
  c.advance(60);
  assert.equal(cache.size, 2);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.size, 1);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.size, 0);
});

test('per-entry ttl overrides the default', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 50, now: c.now });
  cache.set('long', 1, 500);
  cache.set('short', 2);
  c.advance(100);
  assert.equal(cache.get('long'), 1);
  assert.equal(cache.get('short'), undefined);
});

test('has does not refresh recency', () => {
  const c = clock();
  const cache = createCache({ capacity: 2, ttlMs: 1000, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.has('a'), true);
  cache.set('c', 3);
  assert.deepEqual(cache.keys(), ['c', 'b']);
});

test('stats: hits, misses and expired are counted separately', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 100, now: c.now });
  cache.set('a', 1);
  cache.get('a');
  cache.get('nope');
  c.advance(100);
  cache.get('a');
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, expired: 1, hitRate: 1 / 3 });
});

test('stats: has does not count and hitRate is 0 without lookups', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 100, now: c.now });
  cache.set('a', 1);
  cache.has('a');
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, expired: 0, hitRate: 0 });
});

test('capacity eviction with ttl cache', () => {
  const c = clock();
  const cache = createCache({ capacity: 2, ttlMs: 1000, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.deepEqual(cache.stats(), { hits: 3, misses: 1, expired: 0, hitRate: 0.75 });
});
