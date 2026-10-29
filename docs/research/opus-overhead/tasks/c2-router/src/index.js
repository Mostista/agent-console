'use strict';
// router: see SPEC.md. Not implemented yet.

class RouteError extends Error {}

class Router {
  constructor(options = {}) {}
  add(pattern, name) { throw new Error('not implemented'); }
  match(path) { throw new Error('not implemented'); }
}

module.exports = { Router, RouteError };
