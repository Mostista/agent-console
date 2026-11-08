'use strict';
const { EvalError } = require('./errors');
const { NAMED_VALUES } = require('./constants');

// Variable lookup: own variables first, then the parent scope, then pi and e.
class Scope {
  constructor(vars = {}, parent = null) {
    this.vars = new Map(Object.entries(vars));
    this.parent = parent;
  }

  has(name) {
    return this.vars.has(name) || (this.parent ? this.parent.has(name) : name in NAMED_VALUES);
  }

  get(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    if (name in NAMED_VALUES) return NAMED_VALUES[name];
    throw new EvalError(`unknown name "${name}"`);
  }

  child(vars) {
    return new Scope(vars, this);
  }
}

module.exports = { Scope };
