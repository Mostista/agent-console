'use strict';
const { tokenize } = require('./tokenizer');
const { parse } = require('./parser');
const { evaluate } = require('./evaluator');
const { Scope } = require('./scope');
const { Cache } = require('./cache');
const { createRegistry } = require('./plugins');
const { stringify } = require('./format');
const { Session } = require('./session');

// One calculator: a plugin registry, a cache of parsed trees (a tree does not depend on variables), and the entry points.
function createCalc(options = {}) {
  const registry = options.registry || createRegistry();
  const trees = new Cache();
  const treeOf = (source) => {
    if (!trees.has(source)) trees.set(source, parse(tokenize(source), registry));
    return trees.get(source);
  };
  const engine = {
    registry,
    trees,
    evaluate: (source, scope) => evaluate(treeOf(source), scope, registry),
    calc: (source, vars = {}) => evaluate(treeOf(source), new Scope(vars), registry),
    show: (source) => stringify(treeOf(source)),
    session: () => new Session(engine),
  };
  return engine;
}

module.exports = { createCalc };
