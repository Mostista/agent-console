'use strict';
const { EvalError } = require('./errors');
const { NAMED_VALUES } = require('./constants');
const { lookups } = require('./cache');

let nextId = 1;

// Variable lookup: own variables first, then the parent scope, then pi and e. Resolved names are cached.
class Scope {
  constructor(vars = {}, parent = null) {
    this.id = nextId++;
    this.vars = new Map(Object.entries(vars));
    this.parent = parent;
  }

  has(name) {
    return this.vars.has(name) || (this.parent ? this.parent.has(name) : name in NAMED_VALUES);
  }

  resolve(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    if (name in NAMED_VALUES) return NAMED_VALUES[name];
    throw new EvalError(`unknown name "${name}"`);
  }

  get(name) {
    const key = `${this.id}:${name}`;
    if (lookups.has(key)) return lookups.get(key);
    const value = this.resolve(name);
    lookups.set(key, value);
    return value;
  }

  set(name, value) {
    this.vars.set(name, value);
    return this;
  }

  child(vars) {
    return new Scope(vars, this);
  }
}

module.exports = { Scope };
