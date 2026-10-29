'use strict';
// Reference implementation of SPEC.md (filter expression language).

class FilterSyntaxError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'FilterSyntaxError';
    this.position = position;
  }
}

const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'IS', 'NULL', 'IN', 'TRUE', 'FALSE']);
const ESCAPES = { '\\': '\\', "'": "'", '"': '"', n: '\n', t: '\t' };

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    const start = i;
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const first = src.slice(i, j);
      if (KEYWORDS.has(first.toUpperCase())) {
        toks.push({ t: 'kw', v: first.toUpperCase(), pos: start });
        i = j;
        continue;
      }
      const segs = [first];
      while (src[j] === '.' && /[A-Za-z_]/.test(src[j + 1] || '')) {
        let k = j + 1;
        while (k < src.length && /[A-Za-z0-9_]/.test(src[k])) k++;
        segs.push(src.slice(j + 1, k));
        j = k;
      }
      if (src[j] === '.') throw new FilterSyntaxError('Invalid field path', j);
      toks.push({ t: 'path', v: segs, pos: start });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i + (c === '-' ? 1 : 0);
      while (j < src.length && /[0-9]/.test(src[j])) j++;
      if (src[j] === '.') {
        if (!/[0-9]/.test(src[j + 1] || '')) throw new FilterSyntaxError('Invalid number', start);
        j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      toks.push({ t: 'val', v: Number(src.slice(i, j)), pos: start });
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let out = '';
      for (;;) {
        if (j >= src.length) throw new FilterSyntaxError('Unterminated string', start);
        const d = src[j];
        if (d === c) { j++; break; }
        if (d === '\\') {
          const e = src[j + 1];
          if (e === undefined) throw new FilterSyntaxError('Unterminated string', start);
          if (!(e in ESCAPES)) throw new FilterSyntaxError('Unknown escape', j);
          out += ESCAPES[e];
          j += 2;
          continue;
        }
        out += d;
        j++;
      }
      toks.push({ t: 'val', v: out, pos: start });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '!=' || two === '<=' || two === '>=') { toks.push({ t: 'op', v: two, pos: start }); i += 2; continue; }
    if ('=<>~'.includes(c)) { toks.push({ t: 'op', v: c, pos: start }); i++; continue; }
    if ('(),'.includes(c)) { toks.push({ t: c, v: c, pos: start }); i++; continue; }
    throw new FilterSyntaxError(`Unexpected character '${c}'`, start);
  }
  return toks;
}

function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const fail = (msg) => { throw new FilterSyntaxError(msg, p < toks.length ? toks[p].pos : src.length); };
  const isKw = (v) => peek() && peek().t === 'kw' && peek().v === v;
  const expect = (t, v) => {
    const k = peek();
    if (!k || k.t !== t || (v !== undefined && k.v !== v)) fail(`Expected ${v || t}`);
    p++;
    return k;
  };
  function value() {
    const k = peek();
    if (k && k.t === 'val') { p++; return k.v; }
    if (k && k.t === 'kw' && (k.v === 'TRUE' || k.v === 'FALSE')) { p++; return k.v === 'TRUE'; }
    return fail('Expected a value');
  }
  function predicate() {
    const k = peek();
    if (!k || k.t !== 'path') fail('Expected a field');
    p++;
    const path = k.v;
    const n = peek();
    if (n && n.t === 'op') { p++; return { kind: 'cmp', path, op: n.v, value: value() }; }
    if (isKw('IS')) {
      p++;
      let neg = false;
      if (isKw('NOT')) { p++; neg = true; }
      expect('kw', 'NULL');
      return { kind: 'isnull', path, neg };
    }
    let neg = false;
    if (isKw('NOT')) { p++; neg = true; if (!isKw('IN')) fail('Expected IN'); }
    if (isKw('IN')) {
      p++;
      expect('(');
      const list = [value()];
      while (peek() && peek().t === ',') { p++; list.push(value()); }
      expect(')');
      return { kind: 'in', path, list, neg };
    }
    return fail('Expected an operator');
  }
  function primary() {
    if (peek() && peek().t === '(') {
      p++;
      const e = orExpr();
      expect(')');
      return e;
    }
    return predicate();
  }
  function notExpr() {
    if (isKw('NOT')) { p++; return { kind: 'not', e: notExpr() }; }
    return primary();
  }
  function andExpr() {
    let l = notExpr();
    while (isKw('AND')) { p++; l = { kind: 'and', l, r: notExpr() }; }
    return l;
  }
  function orExpr() {
    let l = andExpr();
    while (isKw('OR')) { p++; l = { kind: 'or', l, r: andExpr() }; }
    return l;
  }
  const ast = orExpr();
  if (p < toks.length) fail('Unexpected input');
  return ast;
}

function lookup(rec, path) {
  let cur = rec;
  for (const seg of path) {
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

const scalar = (v) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';

function compare(a, op, b) {
  if (!scalar(a) || typeof a !== typeof b) return false;
  switch (op) {
    case '=': return a === b;
    case '!=': return a !== b;
    case '~': return typeof a === 'string' && a.toLowerCase().includes(b.toLowerCase());
    default:
      if (typeof a === 'boolean') return false;
      if (op === '<') return a < b;
      if (op === '<=') return a <= b;
      if (op === '>') return a > b;
      return a >= b;
  }
}

function evaluate(n, rec) {
  switch (n.kind) {
    case 'or': return evaluate(n.l, rec) || evaluate(n.r, rec);
    case 'and': return evaluate(n.l, rec) && evaluate(n.r, rec);
    case 'not': return !evaluate(n.e, rec);
    case 'isnull': { const v = lookup(rec, n.path); const isNull = v === undefined || v === null; return n.neg ? !isNull : isNull; }
    case 'cmp': return compare(lookup(rec, n.path), n.op, n.value);
    case 'in': {
      const v = lookup(rec, n.path);
      if (v === undefined || v === null) return false;
      const hit = n.list.some((x) => compare(v, '=', x));
      return n.neg ? scalar(v) && !hit : hit;
    }
  }
  throw new Error('bad node');
}

function compile(source) {
  if (typeof source !== 'string') throw new TypeError('source must be a string');
  const ast = parse(source);
  return (record) => evaluate(ast, record);
}

module.exports = { compile, FilterSyntaxError };
