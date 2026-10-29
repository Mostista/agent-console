'use strict';

class Node {
  constructor(key, value) {
    this.key = key;
    this.value = value;
    this.prev = null;
    this.next = null;
  }
}

// Least-recently-used cache. head = most recently used, tail = least recently used.
class LRU {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
    this.capacity = capacity;
    this.map = new Map();
    this.head = null;
    this.tail = null;
  }

  get size() {
    return this.map.size;
  }

  _unlink(n) {
    if (n.prev) n.prev.next = n.next;
    else this.head = n.next;
    if (n.next) n.next.prev = n.prev;
    else this.tail = n.prev;
    n.prev = null;
    n.next = null;
  }

  _pushFront(n) {
    n.prev = null;
    n.next = this.head;
    if (this.head) this.head.prev = n;
    this.head = n;
    if (!this.tail) this.tail = n;
  }

  _touch(n) {
    if (n !== this.head) {
      this._unlink(n);
      this._pushFront(n);
    }
  }

  // read without changing recency
  peek(key) {
    const n = this.map.get(key);
    return n ? n.value : undefined;
  }

  get(key) {
    const n = this.map.get(key);
    if (!n) return undefined;
    this._touch(n);
    return n.value;
  }

  set(key, value) {
    let n = this.map.get(key);
    if (n) {
      n.value = value;
      this._touch(n);
      return;
    }
    if (this.map.size >= this.capacity) {
      const t = this.tail;
      this._unlink(t);
      this.map.delete(t.key);
    }
    n = new Node(key, value);
    this.map.set(key, n);
    this._pushFront(n);
  }

  delete(key) {
    const n = this.map.get(key);
    if (!n) return false;
    this._unlink(n);
    this.map.delete(key);
    return true;
  }

  // keys from most to least recently used
  keys() {
    const out = [];
    for (let n = this.head; n; n = n.next) out.push(n.key);
    return out;
  }
}

module.exports = { LRU };
