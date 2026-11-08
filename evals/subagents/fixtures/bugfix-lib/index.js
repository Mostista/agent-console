'use strict';
const { createCalc } = require('./lib/engine');
const { createRegistry, plugins } = require('./lib/plugins');
const { formatNumber, formatSession } = require('./lib/format');

const engine = createCalc();

// calc('2 * (x + 1)', { x: 4 }) -> 10
const calc = engine.calc;

// show('1 + 2 * 3') -> '(1 + (2 * 3))'
const show = engine.show;

module.exports = { calc, show, formatNumber, formatSession, createCalc, createRegistry, plugins };
