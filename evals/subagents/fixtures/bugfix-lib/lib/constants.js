'use strict';

// Binding power of each binary operator: a higher number binds tighter.
const PRECEDENCE = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3 };

// Operators that group to the right, so `a ^ b ^ c` is `a ^ (b ^ c)`.
const RIGHT_ASSOC = new Set(['^']);

// A unary minus binds tighter than * and / but looser than ^, so `-2 ^ 2` is `-(2 ^ 2)`.
const UNARY_PRECEDENCE = 2.5;

const NAMED_VALUES = { pi: Math.PI, e: Math.E };

// The command line reads its input in blocks of this many characters.
const READ_BLOCK = 16;

// Entries kept by the parse cache of one calculator.
const CACHE_LIMIT = 32;

module.exports = { PRECEDENCE, RIGHT_ASSOC, UNARY_PRECEDENCE, NAMED_VALUES, READ_BLOCK, CACHE_LIMIT };
