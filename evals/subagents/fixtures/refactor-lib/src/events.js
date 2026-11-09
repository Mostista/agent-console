'use strict';

/** A tiny event emitter: on(name, fn) returns a function that removes the listener. */
class Emitter {
  constructor() {
    this.listeners = new Map();
  }

  on(name, fn) {
    const list = this.listeners.get(name) || [];
    list.push(fn);
    this.listeners.set(name, list);
    return () => {
      const now = this.listeners.get(name) || [];
      this.listeners.set(name, now.filter((f) => f !== fn));
    };
  }

  emit(name, payload) {
    for (const fn of this.listeners.get(name) || []) fn(payload);
  }
}

module.exports = { Emitter };
