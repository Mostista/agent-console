'use strict';
const ast = require('./ast');
const { ParseError } = require('./errors');
const { PRECEDENCE, RIGHT_ASSOC, UNARY_PRECEDENCE } = require('./constants');

// Precedence-climbing parser: tokens in, syntax tree out. A postfix token (`!`) is accepted only when the registry has a handler for its kind.
function parse(tokens, registry = null) {
  let at = 0;
  const peek = () => tokens[at];
  const next = () => tokens[at++];
  const expect = (type) => {
    const t = next();
    if (!t || t.type !== type) throw new ParseError(`expected "${type}"`, t ? t.pos : undefined);
    return t;
  };

  function primary() {
    const t = next();
    if (!t) throw new ParseError('unexpected end of input');
    if (t.type === 'num') return postfixes(ast.num(t.value));
    if (t.type === 'id') {
      if (peek() && peek().type === '(') {
        next();
        const args = [];
        if (peek() && peek().type !== ')') {
          args.push(expression(0));
          while (peek() && peek().type === ',') {
            next();
            args.push(expression(0));
          }
        }
        expect(')');
        return postfixes(ast.call(t.value, args));
      }
      return postfixes(ast.ident(t.value));
    }
    if (t.type === '(') {
      const inner = expression(0);
      expect(')');
      return postfixes(inner);
    }
    if (t.type === 'op' && (t.value === '-' || t.value === '+')) {
      return ast.unary(t.value, expression(UNARY_PRECEDENCE));
    }
    throw new ParseError(`unexpected "${t.value}"`, t.pos);
  }

  function postfixes(node) {
    let out = node;
    while (peek() && peek().type === 'bang') {
      const t = next();
      if (!registry || !registry.postfix(t.type)) throw new ParseError(`unexpected "${t.value}"`, t.pos);
      out = ast.postfix(t.type, out);
    }
    return out;
  }

  function expression(minPrec) {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.type !== 'op') break;
      const prec = PRECEDENCE[t.value];
      if (prec < minPrec) break;
      next();
      const right = expression(RIGHT_ASSOC.has(t.value) ? prec : prec + 1);
      left = ast.binary(t.value, left, right);
    }
    return left;
  }

  const tree = expression(0);
  if (at < tokens.length) throw new ParseError(`unexpected "${tokens[at].value}"`, tokens[at].pos);
  return tree;
}

module.exports = { parse };
