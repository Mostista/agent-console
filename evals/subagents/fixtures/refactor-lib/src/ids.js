'use strict';

/** Returns a function that hands out PREFIX-1, PREFIX-2, ... in order. */
function makeIdGenerator(prefix) {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}-${n}`;
  };
}

module.exports = { makeIdGenerator };
