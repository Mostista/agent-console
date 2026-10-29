'use strict';
// Reference implementation of SPEC.md (router).

class RouteError extends Error {
  constructor(message) { super(message); this.name = 'RouteError'; }
}

const RANK = { static: 5, constrained: 4, param: 3, optional: 2, wildcard: 1 };
const PNAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function trimSlash(p) { return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p; }

function compilePattern(pattern, strictSlash) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) throw new RouteError('Pattern must start with /');
  const p = strictSlash ? pattern : trimSlash(pattern);
  const raw = p === '/' ? [] : p.slice(1).split('/');
  if (!strictSlash || !p.endsWith('/') || p === '/') { /* ok */ }
  const segs = [];
  const names = new Set();
  raw.forEach((s, i) => {
    const last = i === raw.length - 1;
    let seg;
    if (s.startsWith('*')) {
      const name = s.slice(1) || 'wildcard';
      if (!PNAME.test(name)) throw new RouteError('Bad wildcard name');
      if (!last) throw new RouteError('Wildcard must be last');
      seg = { kind: 'wildcard', name };
    } else if (s.startsWith(':')) {
      const m = /^:([^(?]*)(?:\((.*)\))?(\?)?$/.exec(s);
      if (!m || !PNAME.test(m[1])) throw new RouteError('Bad parameter');
      if (m[2] !== undefined && m[3]) throw new RouteError('Optional parameters cannot be constrained');
      if (m[3] && !last) throw new RouteError('Optional parameter must be last');
      let re = null;
      if (m[2] !== undefined) {
        try { re = new RegExp('^(?:' + m[2] + ')$'); } catch { throw new RouteError('Bad constraint'); }
      }
      seg = { kind: m[3] ? 'optional' : re ? 'constrained' : 'param', name: m[1], re };
    } else {
      if (s === '' && !(strictSlash && last)) throw new RouteError('Empty segment');
      if (/[:*()?]/.test(s)) throw new RouteError('Bad static segment');
      seg = { kind: 'static', text: s };
    }
    if (seg.name) {
      if (names.has(seg.name)) throw new RouteError('Duplicate parameter');
      names.add(seg.name);
    }
    segs.push(seg);
  });
  return segs;
}

class Router {
  constructor({ caseSensitive = false, strictSlash = false } = {}) {
    this.caseSensitive = caseSensitive;
    this.strictSlash = strictSlash;
    this.routes = [];
  }

  add(pattern, name) {
    this.routes.push({ segs: compilePattern(pattern, this.strictSlash), name, order: this.routes.length });
    return this;
  }

  match(path) {
    if (typeof path !== 'string') return null;
    path = path.replace(/[?#].*$/, '');
    if (!path.startsWith('/')) return null;
    if (!this.strictSlash) path = trimSlash(path);
    const rawSegs = path === '/' ? [] : path.slice(1).split('/');
    // an empty segment is only allowed as the trailing one in strict mode
    if (rawSegs.some((s, i) => s === '' && !(this.strictSlash && i === rawSegs.length - 1))) return null;
    let segs;
    try { segs = rawSegs.map((s) => decodeURIComponent(s)); } catch { return null; }
    const eq = (a, b) => (this.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase());
    let best = null;
    for (const r of this.routes) {
      const params = this._try(r.segs, segs, eq);
      if (!params) continue;
      if (!best || this._better(r, best.r)) best = { r, params };
    }
    return best ? { name: best.r.name, params: best.params } : null;
  }

  _try(pat, segs, eq) {
    const params = {};
    for (let i = 0; i < pat.length; i++) {
      const p = pat[i];
      const s = segs[i];
      if (p.kind === 'wildcard') { params[p.name] = segs.slice(i).join('/'); return params; }
      if (p.kind === 'optional') {
        if (segs.length > i + 1) return null;
        if (s !== undefined) { if (s === '') return null; params[p.name] = s; }
        return params;
      }
      if (s === undefined) return null;
      if (p.kind === 'static') { if (!eq(p.text, s)) return null; continue; }
      if (s === '') return null;
      if (p.kind === 'constrained' && !p.re.test(s)) return null;
      params[p.name] = s;
    }
    return segs.length === pat.length ? params : null;
  }

  _better(a, b) {
    const n = Math.max(a.segs.length, b.segs.length);
    for (let i = 0; i < n; i++) {
      const x = a.segs[i], y = b.segs[i];
      if (!x) return true;
      if (!y) return false;
      if (RANK[x.kind] !== RANK[y.kind]) return RANK[x.kind] > RANK[y.kind];
    }
    return a.order < b.order;
  }
}

module.exports = { Router, RouteError };
