'use strict';
const { CACHE_LIMIT } = require('./constants');

// A small least-recently-used cache: reading a key makes it the newest, the oldest key goes when the limit is passed.
class Cache {
  constructor(limit = CACHE_LIMIT) {
    this.limit = limit;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  has(key) {
    return this.map.has(key);
  }

  get(key) {
    if (!this.map.has(key)) {
      this.misses++;
      return undefined;
    }
    const value = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, value);
    this.hits++;
    return value;
  }

  set(key, value) {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value);
    return this;
  }

  delete(key) {
    return this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}

// Name lookups of all scopes share this one cache (keys are "<scope id>:<name>").
const lookups = new Cache(256);

module.exports = { Cache, lookups };
