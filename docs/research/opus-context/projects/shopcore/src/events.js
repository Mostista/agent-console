'use strict';
// Minimal synchronous event bus with wildcard support ("order.*").

class EventBus {
  constructor() {
    this.handlers = new Map();
    this.history = [];
    this.maxHistory = 500;
  }

  on(pattern, handler) {
    if (typeof handler !== 'function') throw new TypeError('handler must be a function');
    if (!this.handlers.has(pattern)) this.handlers.set(pattern, []);
    this.handlers.get(pattern).push(handler);
    return () => this.off(pattern, handler);
  }

  once(pattern, handler) {
    const off = this.on(pattern, (evt) => {
      off();
      handler(evt);
    });
    return off;
  }

  off(pattern, handler) {
    const list = this.handlers.get(pattern);
    if (!list) return false;
    const i = list.indexOf(handler);
    if (i < 0) return false;
    list.splice(i, 1);
    if (list.length === 0) this.handlers.delete(pattern);
    return true;
  }

  static matches(pattern, type) {
    if (pattern === '*' || pattern === type) return true;
    if (pattern.endsWith('.*')) return type.startsWith(pattern.slice(0, -1));
    return false;
  }

  emit(type, payload = {}) {
    const evt = { type, payload, at: Date.now() };
    this.history.push(evt);
    if (this.history.length > this.maxHistory) this.history.shift();
    let delivered = 0;
    for (const [pattern, list] of [...this.handlers.entries()]) {
      if (!EventBus.matches(pattern, type)) continue;
      for (const h of [...list]) {
        h(evt);
        delivered++;
      }
    }
    return delivered;
  }

  recent(type) {
    return type ? this.history.filter((e) => EventBus.matches(type, e.type)) : [...this.history];
  }

  clear() {
    this.handlers.clear();
    this.history = [];
  }
}

module.exports = { EventBus };
