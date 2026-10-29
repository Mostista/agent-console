'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LRU } = require('../src/lru');
const { TTLCache } = require('../src/ttl');
const { createCache } = require('../src/cache');

function clock(start = 0) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } };
  return c;
}

test('H: lru heavy random-ish workload keeps list and map consistent', () => {
  const l = new LRU(4);
  const ref = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  for (let i = 0; i < 300; i++) {
    const k = 'k' + (rnd() % 7);
    const op = rnd() % 3;
    if (op === 0) {
      l.set(k, i);
      const ix = ref.indexOf(k);
      if (ix >= 0) ref.splice(ix, 1);
      ref.unshift(k);
      if (ref.length > 4) ref.pop();
    } else if (op === 1) {
      const v = l.get(k);
      const ix = ref.indexOf(k);
      assert.equal(v !== undefined, ix >= 0);
      if (ix >= 0) { ref.splice(ix, 1); ref.unshift(k); }
    } else {
      const d = l.delete(k);
      const ix = ref.indexOf(k);
      assert.equal(d, ix >= 0);
      if (ix >= 0) ref.splice(ix, 1);
    }
    assert.deepEqual(l.keys(), ref);
    assert.equal(l.size, ref.length);
  }
});

test('H: lru capacity 1', () => {
  const l = new LRU(1);
  l.set('a', 1);
  l.get('a');
  l.set('b', 2);
  assert.deepEqual(l.keys(), ['b']);
  assert.equal(l.delete('b'), true);
  l.set('c', 3);
  assert.deepEqual(l.keys(), ['c']);
});

test('H: expiry frees capacity so live entries are not evicted', () => {
  const c = clock();
  const cache = createCache({ capacity: 2, ttlMs: 10, now: c.now });
  cache.set('a', 1);
  c.advance(10);
  assert.equal(cache.get('a'), undefined);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.deepEqual(cache.keys(), ['c', 'b']);
});

test('H: lookup statuses', () => {
  const c = clock();
  const t = new TTLCache({ capacity: 2, ttlMs: 10, now: c.now });
  t.set('a', 'x');
  assert.deepEqual(t.lookup('a'), { status: 'hit', value: 'x' });
  assert.deepEqual(t.lookup('b'), { status: 'miss', value: undefined });
  c.advance(10);
  assert.deepEqual(t.lookup('a'), { status: 'expired', value: undefined });
  assert.deepEqual(t.lookup('a'), { status: 'miss', value: undefined });
});

test('H: has on expired entry removes it, has on missing is false, neither touches recency', () => {
  const c = clock();
  const cache = createCache({ capacity: 3, ttlMs: 10, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2, 100);
  assert.equal(cache.has('zzz'), false);
  c.advance(10);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.size, 1);
  assert.deepEqual(cache.keys(), ['b']);
});

test('H: stats mixed scenario', () => {
  const c = clock();
  const cache = createCache({ capacity: 2, ttlMs: 10, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2, 100);
  cache.get('a'); // hit
  cache.get('b'); // hit
  c.advance(10);
  cache.get('a'); // expired
  cache.get('a'); // miss (already removed)
  cache.get('q'); // miss
  assert.deepEqual(cache.stats(), { hits: 2, misses: 2, expired: 1, hitRate: 0.4 });
});

test('H: set on existing key refreshes ttl and recency', () => {
  const c = clock();
  const cache = createCache({ capacity: 2, ttlMs: 10, now: c.now });
  cache.set('a', 1);
  cache.set('b', 2);
  c.advance(5);
  cache.set('a', 11);
  c.advance(7);
  assert.equal(cache.get('a'), 11);
  assert.equal(cache.get('b'), undefined);
  assert.deepEqual(cache.keys(), ['a']);
});
