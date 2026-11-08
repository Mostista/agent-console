'use strict';
const { EvalError } = require('./errors');

const need = (name, args, n) => {
  if (args.length !== n) throw new EvalError(`${name}() takes ${n} argument(s), got ${args.length}`);
};

// The built-in functions: name -> (args) -> number. Plugins add more through the registry.
const FUNCTIONS = {
  sqrt: (a) => (need('sqrt', a, 1), Math.sqrt(a[0])),
  abs: (a) => (need('abs', a, 1), Math.abs(a[0])),
  round: (a) => (need('round', a, 1), Math.round(a[0])),
  floor: (a) => (need('floor', a, 1), Math.floor(a[0])),
  ceil: (a) => (need('ceil', a, 1), Math.ceil(a[0])),
  min: (a) => (a.length === 0 ? NaN : Math.min(...a)),
  max: (a) => (a.length === 0 ? NaN : Math.max(...a)),
  sum: (a) => a.reduce((s, x) => s + x, 0),
};

module.exports = { FUNCTIONS };
