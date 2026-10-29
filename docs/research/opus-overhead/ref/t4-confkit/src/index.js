'use strict';
// Reference implementation of SPEC.md (confkit).

class ConfigError extends Error {
  constructor(message, line = null) {
    super(line == null ? message : `${message} (line ${line})`);
    this.name = 'ConfigError';
    this.line = line;
  }
}

const NAME = /^[A-Za-z0-9_-]+$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function coerce(s) {
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^null$/i.test(s)) return null;
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

// Parse a quoted string starting at s[0]; returns { value, rest, parts } where parts marks interpolation.
function readQuoted(s, line) {
  const q = s[0];
  let i = 1;
  const parts = []; // { lit } or { ref }
  let lit = '';
  for (;;) {
    if (i >= s.length) throw new ConfigError('Unterminated string', line);
    const c = s[i];
    if (c === q) { i++; break; }
    if (q === '"' && c === '\\') {
      const e = s[i + 1];
      const map = { '\\': '\\', '"': '"', n: '\n', t: '\t', $: '$' };
      if (!(e in map)) throw new ConfigError('Unknown escape', line);
      lit += map[e];
      i += 2;
      continue;
    }
    if (q === '"' && c === '$' && s[i + 1] === '{') {
      const end = s.indexOf('}', i);
      if (end < 0) throw new ConfigError('Unterminated reference', line);
      if (lit) parts.push({ lit });
      lit = '';
      parts.push({ ref: s.slice(i + 2, end).trim() });
      i = end + 1;
      continue;
    }
    lit += c;
    i++;
  }
  if (lit || !parts.length) parts.push({ lit });
  const rest = s.slice(i).trim();
  if (rest && rest[0] !== '#' && rest[0] !== ';') throw new ConfigError('Unexpected text after string', line);
  return { parts, quoted: q };
}

function stripComment(s) {
  const m = /\s[#;]/.exec(s);
  return (m ? s.slice(0, m.index) : s).trim();
}

function parseUnquoted(raw, line) {
  // handles $$ and ${ref}
  const parts = [];
  let lit = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '$' && raw[i + 1] === '$') { lit += '$'; i++; continue; }
    if (raw[i] === '$' && raw[i + 1] === '{') {
      const end = raw.indexOf('}', i);
      if (end < 0) throw new ConfigError('Unterminated reference', line);
      if (lit) parts.push({ lit });
      lit = '';
      parts.push({ ref: raw.slice(i + 2, end).trim() });
      i = end;
      continue;
    }
    lit += raw[i];
  }
  if (lit || !parts.length) parts.push({ lit });
  return parts;
}

function splitArray(body, line) {
  const items = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ',') { items.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (q) throw new ConfigError('Unterminated string', line);
  if (cur.trim()) items.push(cur.trim());
  else if (items.length && cur.trim() === '') { /* trailing comma */ }
  return items.map((it) => {
    if (it === '') throw new ConfigError('Empty array item', line);
    if (it.includes('${')) throw new ConfigError('References are not allowed in arrays', line);
    if (it[0] === '"' || it[0] === "'") {
      const { parts } = readQuoted(it, line);
      if (parts.some((p) => p.ref)) throw new ConfigError('References are not allowed in arrays', line);
      return parts.map((p) => p.lit).join('');
    }
    return coerce(it);
  });
}

function parse(text, { env = {}, prefix = 'APP' } = {}) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  const root = {};
  const pending = []; // { obj, key, parts, mode: 'string'|'unquoted', line, section }
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  let section = root;
  let sectionPath = [];
  const keyLine = new Map(); // obj -> Map(key -> line)
  const seen = (obj) => { if (!keyLine.has(obj)) keyLine.set(obj, new Map()); return keyLine.get(obj); };

  for (let n = 0; n < lines.length; n++) {
    const lineNo = n + 1;
    const t = lines[n].trim();
    if (!t || t[0] === '#' || t[0] === ';') continue;
    if (t[0] === '[') {
      const close = t.indexOf(']');
      if (close < 0) throw new ConfigError('Invalid section header', lineNo);
      const after = t.slice(close + 1).trim();
      if (after && after[0] !== '#' && after[0] !== ';') throw new ConfigError('Invalid section header', lineNo);
      const name = t.slice(1, close).trim();
      const segs = name.split('.');
      if (!name || segs.some((s) => !NAME.test(s))) throw new ConfigError('Invalid section name', lineNo);
      let obj = root;
      for (const s of segs) {
        if (!(s in obj)) { obj[s] = {}; seen(obj).set(s, lineNo); }
        else if (!isObj(obj[s]) || obj[s].__pending) throw new ConfigError('Section conflicts with key', lineNo);
        obj = obj[s];
      }
      section = obj;
      sectionPath = segs;
      continue;
    }
    const eq = t.indexOf('=');
    if (eq < 0) throw new ConfigError('Expected key = value', lineNo);
    const key = t.slice(0, eq).trim();
    if (!NAME.test(key)) throw new ConfigError('Invalid key', lineNo);
    if (key in section) throw new ConfigError(isObj(section[key]) && !section[key].__pending ? 'Key conflicts with section' : 'Duplicate key', lineNo);
    seen(section).set(key, lineNo);
    let v = t.slice(eq + 1).trim();
    let entry;
    if (v[0] === '"' || v[0] === "'") {
      const { parts, quoted } = readQuoted(v, lineNo);
      entry = { parts, mode: quoted === '"' ? 'string' : 'literal' };
    } else if (v[0] === '[') {
      const s = stripComment(v);
      if (s[s.length - 1] !== ']') throw new ConfigError('Unterminated array', lineNo);
      section[key] = splitArray(s.slice(1, -1), lineNo);
      continue;
    } else {
      let s = stripComment(v);
      while (s.endsWith('\\')) {
        s = s.slice(0, -1).trimEnd();
        n++;
        if (n >= lines.length) break;
        const nxt = stripComment(lines[n].trim());
        s = s ? (nxt ? s + ' ' + nxt : s) : nxt;
      }
      entry = { parts: parseUnquoted(s, lineNo), mode: 'unquoted' };
    }
    section[key] = { __pending: true };
    pending.push({ obj: section, key, ...entry, line: lineNo, sectionPath: [...sectionPath] });
  }

  // Env overrides: applied after parsing, before interpolation.
  const norm = (s) => s.toLowerCase().replace(/-/g, '_');
  for (const [name, val] of Object.entries(env)) {
    if (!name.startsWith(prefix + '__')) continue;
    const segs = name.slice(prefix.length + 2).split('__');
    let obj = root;
    let ok = true;
    for (let i = 0; i < segs.length - 1 && ok; i++) {
      const k = Object.keys(obj).find((x) => norm(x) === norm(segs[i]));
      if (k === undefined || !isObj(obj[k]) || obj[k].__pending) ok = false;
      else obj = obj[k];
    }
    if (!ok) continue;
    const k = Object.keys(obj).find((x) => norm(x) === norm(segs[segs.length - 1]));
    if (k === undefined || (isObj(obj[k]) && !obj[k].__pending)) continue;
    const p = pending.find((e) => e.obj === obj && e.key === k);
    if (p) pending.splice(pending.indexOf(p), 1);
    obj[k] = coerce(String(val));
  }

  // Interpolation.
  const state = new Map(); // entry -> 'busy' | 'done'
  const byTarget = new Map(pending.map((e) => [e, e]));
  function lookupRef(ref, from) {
    const segs = ref.split('.');
    const walk = (base) => {
      let o = base;
      for (const s of segs) {
        if (!isObj(o) || !(s in o)) return undefined;
        o = o[s];
      }
      return { holder: null, value: o };
    };
    let found;
    if (segs.length === 1) {
      let sec = root;
      for (const s of from.sectionPath) sec = sec[s];
      found = walk(sec) || walk(root);
    } else found = walk(root);
    if (!found) throw new ConfigError(`Unknown reference ${ref}`, from.line);
    return found.value;
  }
  function resolveValue(v, from) {
    if (isObj(v) && v.__pending) {
      const e = pending.find((x) => x.obj[x.key] === v);
      return resolve(e);
    }
    return v;
  }
  function resolve(e) {
    if (state.get(e) === 'done') return e.obj[e.key];
    if (state.get(e) === 'busy') throw new ConfigError('Circular reference', e.line);
    state.set(e, 'busy');
    const vals = e.parts.map((p) => {
      if (!('ref' in p)) return { lit: p.lit };
      const v = resolveValue(lookupRef(p.ref, e), e);
      if (isObj(v) || Array.isArray(v)) {
        if (e.mode === 'unquoted' && e.parts.length === 1 && Array.isArray(v)) return { whole: v };
        throw new ConfigError(`Reference ${p.ref} is not a scalar`, e.line);
      }
      return { val: v };
    });
    let out;
    if (e.mode === 'literal') out = e.parts.map((p) => p.lit).join('');
    else if (e.mode === 'unquoted' && vals.length === 1 && !('lit' in vals[0])) out = 'whole' in vals[0] ? [...vals[0].whole] : vals[0].val;
    else {
      const s = vals.map((x) => ('lit' in x ? x.lit : String(x.val))).join('');
      out = e.mode === 'unquoted' ? coerce(s) : s;
    }
    e.obj[e.key] = out;
    state.set(e, 'done');
    return out;
  }
  for (const e of [...byTarget.keys()]) resolve(e);
  return root;
}

module.exports = { parse, ConfigError };
