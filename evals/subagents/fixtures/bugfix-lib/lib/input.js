'use strict';
const { READ_BLOCK } = require('./constants');
const { splitEvery } = require('./utils');

// Input arrives from the command line in READ_BLOCK-sized blocks; this puts the blocks back together and trims the ends.
function readInput(text) {
  return splitEvery(String(text), READ_BLOCK).join('').trim();
}

module.exports = { readInput };
