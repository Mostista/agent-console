'use strict';
const { ParseError } = require('./errors');
const { isDigit, isAlpha, isSpace } = require('./utils');

// Splits an expression into tokens: { type: 'num' | 'id' | 'op' | 'bang' | '(' | ')' | ',', value, pos }.
function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (isSpace(ch)) {
      i++;
    } else if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1] || ''))) {
      const start = i;
      while (i < source.length && (isDigit(source[i]) || source[i] === '.')) i++;
      const text = source.slice(start, i);
      if ((text.match(/\./g) || []).length > 1) throw new ParseError(`bad number "${text}"`, start);
      tokens.push({ type: 'num', value: Number(text), pos: start });
    } else if (isAlpha(ch)) {
      const start = i;
      while (i < source.length && (isAlpha(source[i]) || isDigit(source[i]))) i++;
      tokens.push({ type: 'id', value: source.slice(start, i), pos: start });
    } else if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i++ });
    } else if (ch === '!') {
      tokens.push({ type: 'bang', value: ch, pos: i++ });
    } else if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({ type: ch, value: ch, pos: i++ });
    } else {
      throw new ParseError(`unexpected character "${ch}"`, i);
    }
  }
  return tokens;
}

module.exports = { tokenize };
