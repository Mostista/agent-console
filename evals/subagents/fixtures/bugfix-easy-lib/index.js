'use strict';
const { tokenize } = require('./lib/tokenizer');
const { parse } = require('./lib/parser');
const { evaluate } = require('./lib/evaluator');
const { Scope } = require('./lib/scope');
const { formatNumber, stringify } = require('./lib/format');

// calc('2 * (x + 1)', { x: 4 }) -> 10
function calc(source, vars = {}) {
  return evaluate(parse(tokenize(source)), new Scope(vars));
}

// show('1 + 2 * 3') -> '(1 + (2 * 3))'
function show(source) {
  return stringify(parse(tokenize(source)));
}

module.exports = { calc, show, formatNumber };
