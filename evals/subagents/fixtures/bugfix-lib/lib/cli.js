'use strict';
const { createCalc } = require('./engine');
const { CalcError } = require('./errors');
const { formatNumber, formatSession } = require('./format');
const { readInput } = require('./input');

// calc eval <expression> | calc show <expression> | calc repl (lines on stdin). Returns { code, stdout, stderr } so it can be tested.
function main(args, stdin = '') {
  const [cmd, ...rest] = args;
  const engine = createCalc();
  const ok = (stdout) => ({ code: 0, stdout, stderr: '' });
  try {
    if (cmd === 'eval') return ok(formatNumber(engine.calc(readInput(rest.join(' ')))));
    if (cmd === 'show') return ok(engine.show(readInput(rest.join(' '))));
    if (cmd === 'repl') {
      const lines = readInput(stdin).split('\n').map((s) => s.trim()).filter((s) => s !== '');
      return ok(formatSession(engine.session().runAll(lines)));
    }
    return { code: 2, stdout: '', stderr: 'usage: calc eval|show <expression>, calc repl' };
  } catch (err) {
    if (err instanceof CalcError) return { code: 1, stdout: '', stderr: `error: ${err.message}` };
    throw err;
  }
}

module.exports = { main };
