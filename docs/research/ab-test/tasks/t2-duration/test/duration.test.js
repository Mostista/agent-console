'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDuration, formatDuration } = require('../src/duration');

test('parses single units', () => {
  assert.equal(parseDuration('1d'), 86400000);
  assert.equal(parseDuration('2h'), 7200000);
  assert.equal(parseDuration('5m'), 300000);
  assert.equal(parseDuration('10s'), 10000);
  assert.equal(parseDuration('250ms'), 250);
});

test('parses combined segments with and without spaces', () => {
  assert.equal(parseDuration('1h30m'), 5400000);
  assert.equal(parseDuration(' 1h 30m 15s '), 5415000);
});

test('parses fractions', () => {
  assert.equal(parseDuration('1.5h'), 5400000);
});

test('rejects garbage with RangeError', () => {
  assert.throws(() => parseDuration(''), RangeError);
  assert.throws(() => parseDuration('10'), RangeError);
  assert.throws(() => parseDuration('5x'), RangeError);
});

test('non-string input is a TypeError', () => {
  assert.throws(() => parseDuration(5), TypeError);
});

test('formats basic values', () => {
  assert.equal(formatDuration(3600000), '1h');
  assert.equal(formatDuration(1500), '1s 500ms');
  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(90061001), '1d 1h 1m 1s 1ms');
});

test('formats negatives', () => {
  assert.equal(formatDuration(-90000), '-1m 30s');
});
