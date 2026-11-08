'use strict';
const { Scope } = require('./scope');

const ASSIGN = /^\s*([A-Za-z_]\w*)\s*=\s*(.+)$/;

// A calculator session: one scope that lives across lines, so `x = 5` then `x * 2` works.
class Session {
  constructor(engine) {
    this.engine = engine;
    this.scope = new Scope();
  }

  run(line) {
    const m = ASSIGN.exec(line);
    if (m) {
      const value = this.engine.evaluate(m[2], this.scope);
      this.scope.set(m[1], value);
      return { name: m[1], source: m[2].trim(), value };
    }
    return { name: null, source: line.trim(), value: this.engine.evaluate(line, this.scope) };
  }

  runAll(lines) {
    return lines.map((l) => this.run(l));
  }
}

module.exports = { Session };
