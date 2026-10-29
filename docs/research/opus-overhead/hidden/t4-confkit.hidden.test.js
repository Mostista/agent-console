'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, ConfigError } = require('../src');
// R`...` is String.raw with @{ standing for ${ (so references are not JS-interpolated)
const R = (strs, ...v) => String.raw(strs, ...v).split('@{').join('$' + '{');

const err = (text, line, re, opts) => assert.throws(() => parse(text, opts), (e) => {
  assert.ok(e instanceof ConfigError, 'not a ConfigError: ' + e);
  assert.ok(e instanceof Error);
  assert.equal(e.name, 'ConfigError');
  if (line !== undefined) assert.equal(e.line, line, 'line for ' + JSON.stringify(text));
  if (re) assert.match(e.message, re);
  return true;
});

test('h scalar conversion', () => {
  const c = parse(R`
a = TRUE
b = False
c = NULL
d = 007
e = -12
f = 1.50
g = 1e3
h = +1
i = .5
j =
k = 0
l = -0.25`);
  assert.deepEqual(c, { a: true, b: false, c: null, d: '007', e: -12, f: 1.5, g: '1e3', h: '+1', i: '.5', j: '', k: 0, l: -0.25 });
});

test('h quoted values are always strings', () => {
  const c = parse(R`
a = "true"
b = '12'
c = "x\ty\n\"q\"\\"
d = 'it''s'`.replace("'it''s'", `'it"s'`));
  assert.deepEqual(c, { a: 'true', b: '12', c: 'x\ty\n"q"\\', d: 'it"s' });
});

test('h inline comments', () => {
  const c = parse(R`
url = http://x/#top
a = 5 # five
b = hello ;semi
c = "q # not a comment" # but this is
d = 'x' ; c
[s] # section comment
e = [1, 2] # arr`);
  assert.deepEqual(c, { url: 'http://x/#top', a: 5, b: 'hello', c: 'q # not a comment', d: 'x', s: { e: [1, 2] } });
});

test('h line continuation', () => {
  const c = parse('cmd = run \\\n   --fast \\\n   --verbose # c\nnext = 1\nn = 1\\\n2');
  assert.deepEqual(c, { cmd: 'run --fast --verbose', next: 1, n: '1 2' });
});

test('h arrays', () => {
  const c = parse(R`
a = [80, 443, "8080", 'x,y', true, null, b c]
b = []
c = [1, 2,]`);
  assert.deepEqual(c, { a: [80, 443, '8080', 'x,y', true, null, 'b c'], b: [], c: [1, 2] });
  err('x = [1,,2]', 1);
  err('x = 1\ny = [${x}]', 2);
});

test('h sections, nesting and reopening', () => {
  const c = parse(R`
top = 1
[ db.primary ]
host = a
[cache]
ttl = 5
[db.primary]
port = 5432
[db]
name = main`);
  assert.deepEqual(c, { top: 1, db: { primary: { host: 'a', port: 5432 }, name: 'main' }, cache: { ttl: 5 } });
});

test('h duplicate keys and conflicts', () => {
  err('a = 1\na = 2', 2, /Duplicate/);
  err('[s]\nx = 1\n[t]\n[s]\nx = 2', 5, /Duplicate/);
  err('x = 1\n[x]', 2);
  err('[x.y]\n[x]\ny = 1', 3);
});

test('h syntax errors carry the line', () => {
  err('a = 1\n\n# c\nnot a key line', 4);
  err('[]', 1);
  err('[a..b]', 1);
  err('[a] = 1', 1);
  err('bad key = 1', 1);
  err('a = "open', 1);
  err("a = 'open", 1);
  err('a = "x\\q"', 1);
  err('a = "a" b', 1);
});

test('h CRLF and whitespace', () => {
  assert.deepEqual(parse('[s]\r\n  k = v  \r\n'), { s: { k: 'v' } });
});

test('h references: lookup order and forward refs', () => {
  const c = parse(R`
name = root
port = 80
[db]
name = dbname
a = @{name}
b = @{port}
c = @{db.name}-@{ name }
d = @{later}
later = 7
[x]
e = @{db.d}`);
  assert.deepEqual(c, { name: 'root', port: 80, db: { name: 'dbname', a: 'dbname', b: 80, c: 'dbname-dbname', d: 7, later: 7 }, x: { e: 7 } });
});

test('h references: whole-value types and text conversion', () => {
  const c = parse(R`
p = 80
on = true
nil = null
list = [1, "a"]
whole_num = @{p}
whole_bool = @{on}
whole_null = @{nil}
whole_list = @{list}
joined = @{p}1
joined_bool = @{on}
text = "port @{p} @{on} @{nil}"
lit = '@{p}'
esc = "\@{p}"
dollars = $$5 and $@{p}`);
  assert.deepEqual(c, {
    p: 80, on: true, nil: null, list: [1, 'a'], whole_num: 80, whole_bool: true, whole_null: null, whole_list: [1, 'a'],
    joined: 801, joined_bool: true, text: 'port 80 true null', lit: '${p}', esc: '${p}', dollars: '$5 and ${p}',
  });
  assert.notEqual(c.whole_list, c.list);
});

test('h reference errors', () => {
  err('a = 1\nb = ${nope}', 2);
  err('a = ${b}\nb = ${a}', undefined, /Circular/);
  err('a = ${a}', 1, /Circular/);
  err('[s]\nk = 1\n[t]\nv = ${s}', 4);
  err('l = [1]\nv = "x ${l}"', 2);
});

test('h environment overrides', () => {
  const text = R`
host = localhost
url = http://@{host}:@{db.max-conn}
[db]
max-conn = 10
Name = x
[db.replica]
port = 1`;
  const c = parse(text, { env: { APP__HOST: 'example.com', APP__DB__MAX_CONN: '25', APP__db__name: 'TRUE', APP__DB__REPLICA: 'x', APP__NEW: '1', APP__DB__NEW: '1', OTHER__HOST: 'no', APPHOST: 'no' } });
  assert.deepEqual(c, { host: 'example.com', url: 'http://example.com:25', db: { 'max-conn': 25, Name: true, replica: { port: 1 } } });
  const d = parse('k = 1', { env: { CFG__K: '$$2' }, prefix: 'CFG' });
  assert.deepEqual(d, { k: '$$2' });
});

test('h TypeError for non-string input', () => {
  assert.throws(() => parse(42), TypeError);
});
