'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compile, FilterSyntaxError } = require('../src');

const pos = (src, p) => assert.throws(() => compile(src), (e) => {
  assert.ok(e instanceof FilterSyntaxError, 'not a FilterSyntaxError: ' + e);
  assert.ok(e instanceof Error);
  assert.equal(e.name, 'FilterSyntaxError');
  assert.equal(e.position, p, `position for ${JSON.stringify(src)}`);
  return true;
});
const t = (src, rec) => compile(src)(rec);

test('h keywords are case-insensitive', () => {
  assert.equal(t("a = 1 and not b is null Or c = TRUE", { a: 1, b: 2 }), true);
  assert.equal(t('x in (1, 2) AND y is not null', { x: 2, y: 0 }), true);
  assert.equal(t('flag = False', { flag: false }), true);
});

test('h missing and null fields: comparisons are false, != included', () => {
  assert.equal(t('x != 1', {}), false);
  assert.equal(t('x != 1', { x: null }), false);
  assert.equal(t("x ~ 'a'", {}), false);
  assert.equal(t('x NOT IN (1)', {}), false);
  assert.equal(t('NOT x = 1', {}), true);
  assert.equal(t('x IS NULL', { x: undefined }), true);
  assert.equal(t('x IS NOT NULL', { x: 0 }), true);
});

test('h type mismatch is false for every operator', () => {
  assert.equal(t("x != 'a'", { x: 5 }), false);
  assert.equal(t("x = '5'", { x: 5 }), false);
  assert.equal(t('x < 10', { x: '5' }), false);
  assert.equal(t('x = 1', { x: true }), false);
  assert.equal(t("x NOT IN ('1')", { x: 1 }), true);
  assert.equal(t('x IN (1)', { x: '1' }), false);
});

test('h objects and arrays never compare', () => {
  assert.equal(t('x = 1', { x: [1] }), false);
  assert.equal(t('x != 1', { x: { a: 1 } }), false);
  assert.equal(t('x NOT IN (1)', { x: [2] }), false);
  assert.equal(t('x IS NULL', { x: [] }), false);
});

test('h own properties only', () => {
  assert.equal(t('toString IS NULL', {}), true);
  assert.equal(t('constructor IS NOT NULL', {}), false);
  assert.equal(t("a.length = 3", { a: 'abc' }), false);
  assert.equal(t("a.b.c = 1", { a: { b: 7 } }), false);
  assert.equal(t("a.b.c = 1", { a: { b: { c: 1 } } }), true);
});

test('h ordering, booleans and contains', () => {
  assert.equal(t("s < 'b'", { s: 'B' }), true); // 'B' (66) < 'b' (98)
  assert.equal(t("s >= 'abc'", { s: 'abd' }), true);
  assert.equal(t('b < true', { b: false }), false);
  assert.equal(t('b >= false', { b: false }), false);
  assert.equal(t("s ~ 'ÄB'", { s: 'xäbx' }), true);
  assert.equal(t('n ~ 1', { n: 1 }), false);
  assert.equal(t('n <= -0.5', { n: -1 }), true);
});

test('h NOT precedence', () => {
  assert.equal(t('NOT a = 1 AND b = 2 OR c = 3', { a: 2, b: 2 }), true);
  assert.equal(t('NOT a = 1 AND b = 2 OR c = 3', { a: 1, b: 2 }), false);
  assert.equal(t('NOT (a = 1 OR b = 2)', { a: 3, b: 3 }), true);
  assert.equal(t('NOT NOT a = 1', { a: 1 }), true);
});

test('h later path segments may be keywords', () => {
  assert.equal(t('meta.in = 1 AND meta.null IS NULL', { meta: { in: 1 } }), true);
});

test('h string escapes', () => {
  assert.equal(t("s = 'it\\'s'", { s: "it's" }), true);
  assert.equal(t('s = "a\\"b\\\\c"', { s: 'a"b\\c' }), true);
  assert.equal(t("s = 'x\\ny\\tz'", { s: 'x\ny\tz' }), true);
  assert.equal(t(`s = "it's"`, { s: "it's" }), true);
});

test('h numbers', () => {
  assert.equal(t('n = 007', { n: 7 }), true);
  assert.equal(t('n = -12.25', { n: -12.25 }), true);
  pos('n = 1.', 4);
  pos('n = .5', 4);
  pos('n = - 1', 4);
});

test('h error positions (spec examples)', () => {
  pos('a = ', 4);
  pos('a = 1 b', 6);
  pos('(a = 1', 6);
  pos("a = 'x", 4);
  pos("a = 'x\\q'", 6);
});

test('h more error positions', () => {
  pos('', 0);
  pos('   ', 3);
  pos('a', 1);
  pos('a = 1 AND', 9);
  pos('a <> 1', 3);
  pos('a IN ()', 6);
  pos('a = 1)', 5);
  pos('a. = 1', 1);
  pos('a = 1 # x', 6);
  pos('and = 1', 0);
  pos('a = NULL', 4);
  pos('a IS 1', 5);
});

test('h errors at compile time, TypeError for non-strings', () => {
  assert.throws(() => compile(42), TypeError);
  let threw = false;
  try { compile('a = = 1'); } catch (e) { threw = e instanceof FilterSyntaxError && e.position === 4; }
  assert.equal(threw, true);
});
