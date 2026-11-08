'use strict';

// Node constructors: the parser builds these, the evaluator and the formatter read them.
const num = (value) => ({ type: 'num', value });
const ident = (name) => ({ type: 'ident', name });
const unary = (op, arg) => ({ type: 'unary', op, arg });
const binary = (op, left, right) => ({ type: 'binary', op, left, right });
const call = (name, args) => ({ type: 'call', name, args });
const postfix = (op, arg) => ({ type: 'postfix', op, arg });

module.exports = { num, ident, unary, binary, call, postfix };
