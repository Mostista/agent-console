'use strict';
const { TTLCache } = require('./ttl');

// TTL + LRU cache with statistics.
function createCache(opts) {
  const inner = new TTLCache(opts);
  const counters = { hits: 0, misses: 0, expired: 0 };
  return {
    get(key) {
      const r = inner.lookup(key);
      if (r.status === 'hit') counters.hits++;
      else if (r.status === 'expired') counters.expired++;
      else counters.misses++;
      return r.value;
    },
    set: (k, v, ttl) => inner.set(k, v, ttl),
    has: (k) => inner.has(k),
    delete: (k) => inner.delete(k),
    keys: () => inner.keys(),
    get size() {
      return inner.size;
    },
    stats() {
      const total = counters.hits + counters.misses + counters.expired;
      return { ...counters, hitRate: total === 0 ? 0 : counters.hits / total };
    },
  };
}

module.exports = { createCache };
