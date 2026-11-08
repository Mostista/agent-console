'use strict';
const { EvalError } = require('../errors');

// Adds the postfix `!`: 5! is 120.
module.exports = {
  name: 'factorial',
  install(registry) {
    registry.addPostfix('bang', (n) => {
      if (!Number.isInteger(n) || n < 0) throw new EvalError('factorial needs a whole number, 0 or more');
      if (n > 170) return Infinity;
      let out = 1;
      for (let i = 2; i <= n; i++) out *= i;
      return out;
    });
  },
};
