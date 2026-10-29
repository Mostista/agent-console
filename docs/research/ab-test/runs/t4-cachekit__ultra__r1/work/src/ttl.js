'use strict';
const { LRU } = require('./lru');

// LRU cache whose entries expire.
class TTLCache {
  constructor({ capacity, ttlMs, now = Date.now }) {
    this.lru = new LRU(capacity);
    this.ttlMs = ttlMs;
    this.now = now;
  }

  get size() {
    return this.lru.size;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.lru.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  // -> { status: 'hit' | 'miss' | 'expired', value }
  lookup(key) {
    const entry = this.lru.get(key);
    if (!entry) return { status: 'miss', value: undefined };
    if (this.now() >= entry.expiresAt) {
      this.lru.delete(key);
      return { status: 'expired', value: undefined };
    }
    return { status: 'hit', value: entry.value };
  }

  get(key) {
    return this.lookup(key).value;
  }

  // existence check: does not refresh recency
  has(key) {
    const entry = this.lru.peek(key);
    if (!entry) return false;
    if (this.now() >= entry.expiresAt) {
      this.lru.delete(key);
      return false;
    }
    return true;
  }

  delete(key) {
    return this.lru.delete(key);
  }

  keys() {
    return this.lru.keys();
  }
}

module.exports = { TTLCache };
