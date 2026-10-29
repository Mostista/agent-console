'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDuration, formatDuration } = require('../src/duration');

const bad = (s) => assert.throws(() => parseDuration(s), (e) => e instanceof RangeError && /^Invalid duration/.test(e.message), JSON.stringify(s));

test('H: ms vs m+s', () => {
  assert.equal(parseDuration('5ms'), 5);
  assert.equal(parseDuration('5m5ms'), 300005);
  assert.equal(parseDuration('1m 1s'), 61000);
});
test('H: case-insensitive', () => {
  assert.equal(parseDuration('1H30M'), 5400000);
  assert.equal(parseDuration('2MS'), 2);
  assert.equal(parseDuration('1D'), 86400000);
});
test('H: signs', () => {
  assert.equal(parseDuration('-1h30m'), -5400000);
  assert.equal(parseDuration('+ 2s'), 2000);
  assert.equal(parseDuration('- 2s'), -2000);
  assert.ok(Object.is(parseDuration('-0s'), 0));
  assert.ok(Object.is(parseDuration('-0.1ms'), 0));
});
test('H: rounding half away from zero', () => {
  assert.equal(parseDuration('0.5ms'), 1);
  assert.equal(parseDuration('-0.5ms'), -1);
  assert.equal(parseDuration('1.0004s'), 1000);
  assert.equal(parseDuration('0.0015s'), 2);
});
test('H: any order, no duplicate units', () => {
  assert.equal(parseDuration('30m1h'), 5400000);
  bad('1h 2h');
  bad('1m2m');
  bad('1s1S');
});
test('H: invalid forms', () => {
  for (const s of ['', '   ', '-', '+', '.5h', '1.h', '1e3s', '1 h', 'h', '1h30', '1h,30m', '1hh', '--1h', '+-1h', '1w', '1h x', 'abc', '1h\n\n2x']) bad(s);
});
test('H: type errors', () => {
  for (const v of [null, undefined, 1, {}, [], ['1h']]) assert.throws(() => parseDuration(v), TypeError);
});
test('H: unsafe result', () => {
  assert.throws(() => parseDuration('99999999999999999999d'), RangeError);
});
test('H: whitespace between segments', () => {
  assert.equal(parseDuration('1h\t30m\n5s'), 5405000);
  assert.equal(parseDuration('1h30m5s'), 5405000);
});
test('H: format', () => {
  assert.equal(formatDuration(86400000), '1d');
  assert.equal(formatDuration(86399999), '23h 59m 59s 999ms');
  assert.equal(formatDuration(1000 * 86400 * 400), '400d');
  assert.equal(formatDuration(-1), '-1ms');
  assert.equal(formatDuration(61000), '1m 1s');
  for (const v of [1.5, NaN, Infinity, '5', null, undefined]) assert.throws(() => formatDuration(v), TypeError);
  assert.equal(formatDuration(-0), '0ms');
});
test('H: round trip', () => {
  for (const x of [0, 1, 999, 1000, 59999, 60001, 3599999, 3600001, 86400001, -123456789, 9007199254740991 - 86400000, 5400000, -5400000]) {
    assert.equal(parseDuration(formatDuration(x)), x);
  }
});
