'use strict';
const { EvalError } = require('./errors');
const { FUNCTIONS } = require('./functions');

// Walks a syntax tree and returns a number.
function evaluate(node, scope, registry = null) {
  const go = (n) => evaluate(n, scope, registry);
  switch (node.type) {
    case 'num':
      return node.value;
    case 'ident':
      return scope.get(node.name);
    case 'unary': {
      const v = go(node.arg);
      return node.op === '-' ? -v : v;
    }
    case 'postfix': {
      const handler = registry && registry.postfix(node.op);
      if (!handler) throw new EvalError(`no handler for "${node.op}"`);
      return handler(go(node.arg));
    }
    case 'binary': {
      const a = go(node.left);
      const b = go(node.right);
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
      const fn = FUNCTIONS[node.name] || (registry && registry.fn(node.name));
      if (!fn) throw new EvalError(`unknown function "${node.name}"`);
      return fn(node.args.map(go));
    }
    default:
      throw new EvalError(`unknown node "${node.type}"`);
  }
}

module.exports = { evaluate };
