'use strict';

class CalcError extends Error {
  constructor(message, pos) {
    super(pos === undefined ? message : `${message} (at ${pos})`);
    this.name = this.constructor.name;
    this.pos = pos;
  }
}

class ParseError extends CalcError {}
class EvalError extends CalcError {}

module.exports = { CalcError, ParseError, EvalError };
