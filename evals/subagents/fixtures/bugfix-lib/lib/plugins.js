'use strict';
const factorial = require('./plugins/factorial');
const stats = require('./plugins/stats');

// Holds what plugins add to the language: postfix handlers (by token kind) and functions (by name).
class Registry {
  constructor() {
    this.postfixes = new Map();
    this.functions = new Map();
    this.names = [];
  }

  register(plugin) {
    if (this.names.includes(plugin.name)) throw new Error(`plugin "${plugin.name}" is already registered`);
    plugin.install(this);
    this.names.push(plugin.name);
    return this;
  }

  addPostfix(kind, handler) {
    this.postfixes.set(kind, handler);
  }

  addFunction(name, fn) {
    this.functions.set(name, fn);
  }

  postfix(kind) {
    return this.postfixes.get(kind);
  }

  fn(name) {
    return this.functions.get(name);
  }
}

// The plugins a calculator starts with.
const DEFAULT_PLUGINS = [stats];

function createRegistry(plugins = DEFAULT_PLUGINS) {
  const registry = new Registry();
  for (const p of plugins) registry.register(p);
  return registry;
}

module.exports = { Registry, DEFAULT_PLUGINS, createRegistry, plugins: { factorial, stats } };
