'use strict';
// filterql: see SPEC.md. Not implemented yet.

class FilterSyntaxError extends Error {}

function compile(source) {
  throw new Error('not implemented');
}

module.exports = { compile, FilterSyntaxError };
