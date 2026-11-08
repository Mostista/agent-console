'use strict';
const { EvalError } = require('./errors');
const { FUNCTIONS } = require('./functions');

// Walks a syntax tree and returns a number.
function evaluate(node, scope) {
  switch (node.type) {
    case 'num':
      return node.value;
    case 'ident':
      return scope.get(node.name);
    case 'unary': {
      const v = evaluate(node.arg, scope);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const a = evaluate(node.left, scope);
      const b = evaluate(node.right, scope);
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/':
          if (b === 0) throw new EvalError('division by zero');
          return a / b;
        case '%':
          if (b === 0) throw new EvalError('division by zero');
          return a % b;
        case '^': return Math.pow(a, b);
        default: throw new EvalError(`unknown operator "${node.op}"`);
      }
    }
    case 'call': {
      const fn = FUNCTIONS[node.name];
      if (!fn) throw new EvalError(`unknown function "${node.name}"`);
      return fn(node.args.map((arg) => evaluate(arg, scope)));
    }
    default:
      throw new EvalError(`unknown node "${node.type}"`);
  }
}

module.exports = { evaluate };
