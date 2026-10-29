// Shared "filler" generator: realistic utility modules plus many table-driven tests.
// Purpose: make test projects a few thousand lines long and give them a large, noisy
// (but passing) test suite, like a real codebase. Deterministic (seeded).
import fs from 'node:fs';
import path from 'node:path';

export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const VALIDATORS = [
  ['isEmail', String.raw`^[^\s@]+@[^\s@]+\.[a-z]{2,}$`, 'i', ['a@b.co', 'first.last@example.org'], ['a@b', 'no at.com', '']],
  ['isUsZip', String.raw`^\d{5}(-\d{4})?$`, '', ['94105', '10001-1234'], ['9410', 'ABCDE', '941055']],
  ['isUkPostcode', String.raw`^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$`, 'i', ['SW1A 1AA', 'M1 1AE'], ['12345', 'SW1A']],
  ['isCaPostal', String.raw`^[A-Z]\d[A-Z] ?\d[A-Z]\d$`, 'i', ['K1A 0B1', 'h2x1y4'], ['K1A0B', '123456']],
  ['isSku', String.raw`^[A-Z0-9-]{3,32}$`, 'i', ['TSHIRT-01', 'abc'], ['a', 'with space', 'x'.repeat(40)]],
  ['isCouponCode', String.raw`^[A-Z0-9]{4,16}$`, '', ['SAVE10', 'WINTER2026'], ['save10', 'AB', 'HAS-DASH']],
  ['isPhoneE164', String.raw`^\+[1-9]\d{6,14}$`, '', ['+14155550100', '+442071838750'], ['4155550100', '+0123456', '+1']],
  ['isIsoDate', String.raw`^\d{4}-\d{2}-\d{2}$`, '', ['2026-10-29', '1999-01-01'], ['2026/10/29', '29-10-2026']],
  ['isHexColor', String.raw`^#([0-9a-f]{3}|[0-9a-f]{6})$`, 'i', ['#fff', '#A1B2C3'], ['fff', '#ffff', '#GGGGGG']],
  ['isUuid', String.raw`^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`, 'i', ['123e4567-e89b-42d3-a456-426614174000'], ['123e4567e89b42d3a456426614174000', 'not-a-uuid']],
  ['isCurrencyCode', String.raw`^[A-Z]{3}$`, '', ['USD', 'EUR'], ['usd', 'US', 'DOLLAR']],
  ['isCountryCode', String.raw`^[A-Z]{2}$`, '', ['US', 'DE'], ['USA', 'u', '12']],
  ['isSlug', String.raw`^[a-z0-9]+(-[a-z0-9]+)*$`, '', ['hello-world', 'a1'], ['Hello', '-bad', 'bad-', 'two--dash']],
  ['isIpv4', String.raw`^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$`, '', ['192.168.0.1', '8.8.8.8'], ['256.1.1.1', '1.2.3', 'a.b.c.d']],
  ['isSemver', String.raw`^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$`, '', ['1.2.3', '0.0.1-beta.1'], ['1.2', 'v1.2.3']],
  ['isTime24', String.raw`^([01]\d|2[0-3]):[0-5]\d$`, '', ['00:00', '23:59'], ['24:00', '7:30', '12:60']],
  ['isIban', String.raw`^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$`, '', ['DE89370400440532013000', 'GB82WEST12345698765432'], ['DE8937', 'de89370400440532013000']],
  ['isOrderId', String.raw`^O\d{4,}$`, '', ['O1001', 'O123456'], ['1001', 'O12', 'o1001']],
  ['isWarehouseCode', String.raw`^WH-[A-Z]{3}-\d{2}$`, '', ['WH-SFO-01', 'WH-JFK-12'], ['WH-SF-01', 'wh-sfo-01']],
  ['isTrackingNumber', String.raw`^(1Z[0-9A-Z]{16}|\d{12}|\d{20,22})$`, '', ['1Z999AA10123456784', '123456789012'], ['1Z123', 'ABCDEFGHIJKL']],
];

const STRING_FNS = `
function slugify(s) {
  return String(s).normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function titleCase(s) {
  const small = new Set(['a', 'an', 'and', 'of', 'the', 'in', 'on', 'for', 'to', 'or']);
  return String(s).toLowerCase().split(/\\s+/).filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
}

function truncate(s, n, ellipsis = '…') {
  s = String(s);
  if (s.length <= n) return s;
  return s.slice(0, Math.max(0, n - ellipsis.length)).trimEnd() + ellipsis;
}

function padLeft(s, n, ch = ' ') {
  s = String(s);
  return s.length >= n ? s : ch.repeat(n - s.length) + s;
}

function padRight(s, n, ch = ' ') {
  s = String(s);
  return s.length >= n ? s : s + ch.repeat(n - s.length);
}

function camelToKebab(s) {
  return String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function kebabToCamel(s) {
  return String(s).replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function initials(name) {
  return String(name).split(/\\s+/).filter(Boolean).map((p) => p[0].toUpperCase()).join('');
}

function maskMiddle(s, keep = 4, ch = '*') {
  s = String(s);
  if (s.length <= keep * 2) return s;
  return s.slice(0, keep) + ch.repeat(s.length - keep * 2) + s.slice(-keep);
}

function countWords(s) {
  return String(s).trim() ? String(s).trim().split(/\\s+/).length : 0;
}

function collapseWhitespace(s) {
  return String(s).replace(/\\s+/g, ' ').trim();
}

function pluralize(word, n, plural) {
  return n === 1 ? word : plural || (/(s|x|z|ch|sh)$/.test(word) ? word + 'es' : /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' : word + 's');
}

function template(str, vars) {
  return String(str).replace(/\\{(\\w+)\\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
`;

const STRING_CASES = [
  ['slugify', ['Hello World!'], 'hello-world'], ['slugify', ['  Crème Brûlée  '], 'creme-brulee'], ['slugify', ['A--B__C'], 'a-b-c'],
  ['titleCase', ['the lord of the rings'], 'The Lord of the Rings'], ['titleCase', ['HELLO world'], 'Hello World'],
  ['truncate', ['abcdefghij', 5], 'abcd…'], ['truncate', ['short', 10], 'short'], ['truncate', ['hello world', 8, '...'], 'hello...'],
  ['padLeft', ['7', 3, '0'], '007'], ['padLeft', ['1234', 3, '0'], '1234'], ['padRight', ['ab', 4, '.'], 'ab..'],
  ['camelToKebab', ['orderTotalCents'], 'order-total-cents'], ['kebabToCamel', ['order-total-cents'], 'orderTotalCents'],
  ['initials', ['ada lovelace'], 'AL'], ['initials', ['Grace  Brewster Hopper'], 'GBH'],
  ['maskMiddle', ['4111111111111111'], '4111********1111'], ['maskMiddle', ['short'], 'short'],
  ['countWords', ['  one two   three '], 3], ['countWords', [''], 0], ['collapseWhitespace', [' a \n b\t c '], 'a b c'],
  ['pluralize', ['box', 2], 'boxes'], ['pluralize', ['city', 3], 'cities'], ['pluralize', ['item', 1], 'item'], ['pluralize', ['day', 2], 'days'],
  ['template', ['Hi {name}, {n} items', { name: 'Ann', n: 3 }], 'Hi Ann, 3 items'], ['template', ['{missing}', {}], '{missing}'],
  ['escapeHtml', ['<a href="x">&</a>'], '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;'],
  ['parseCsvLine', ['a,"b,c",d'], ['a', 'b,c', 'd']], ['parseCsvLine', ['"he said ""hi""",2'], ['he said "hi"', '2']],
];

const DATE_FNS = `
const DAY = 24 * 3600 * 1000;

function parseIso(s) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) throw new RangeError('expected YYYY-MM-DD, got ' + s);
  const d = new Date(s + 'T00:00:00.000Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new RangeError('invalid date ' + s);
  return d;
}

function toIso(d) {
  return new Date(d).toISOString().slice(0, 10);
}

function addDays(iso, n) {
  return toIso(parseIso(iso).getTime() + n * DAY);
}

function daysBetween(a, b) {
  return Math.round((parseIso(b) - parseIso(a)) / DAY);
}

function isWeekend(iso) {
  const w = parseIso(iso).getUTCDay();
  return w === 0 || w === 6;
}

function addBusinessDays(iso, n) {
  let d = iso;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (!isWeekend(d)) left--;
  }
  return d;
}

function startOfMonth(iso) {
  return iso.slice(0, 8) + '01';
}

function endOfMonth(iso) {
  const d = parseIso(startOfMonth(iso));
  d.setUTCMonth(d.getUTCMonth() + 1);
  return toIso(d.getTime() - DAY);
}

function quarter(iso) {
  return Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1;
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function weekNumber(iso) {
  const d = parseIso(iso);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - firstThursday) / DAY - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}
`;

const DATE_CASES = [
  ['addDays', ['2026-02-27', 2], '2026-03-01'], ['addDays', ['2024-02-28', 1], '2024-02-29'], ['addDays', ['2026-01-01', -1], '2025-12-31'],
  ['daysBetween', ['2026-01-01', '2026-03-01'], 59], ['daysBetween', ['2024-01-01', '2025-01-01'], 366],
  ['isWeekend', ['2026-10-31'], true], ['isWeekend', ['2026-10-29'], false],
  ['addBusinessDays', ['2026-10-30', 1], '2026-11-02'], ['addBusinessDays', ['2026-10-26', 5], '2026-11-02'],
  ['startOfMonth', ['2026-10-29'], '2026-10-01'], ['endOfMonth', ['2026-02-10'], '2026-02-28'], ['endOfMonth', ['2024-02-10'], '2024-02-29'], ['endOfMonth', ['2026-12-05'], '2026-12-31'],
  ['quarter', ['2026-01-15'], 1], ['quarter', ['2026-06-30'], 2], ['quarter', ['2026-10-29'], 4],
  ['isLeapYear', [2000], true], ['isLeapYear', [1900], false], ['isLeapYear', [2024], true], ['isLeapYear', [2026], false],
  ['weekNumber', ['2026-01-01'], 1], ['weekNumber', ['2026-10-29'], 44], ['weekNumber', ['2021-01-03'], 53],
];

function moduleExports(src) {
  const names = [...src.matchAll(/^function (\w+)/gm)].map((m) => m[1]);
  return `\nmodule.exports = { ${names.join(', ')} };\n`;
}

// Writes util modules + their tests. `pkg` is a short name used in headers and log prefixes.
export function writeFiller(root, { pkg, testDir = 'test' }) {
  const u = path.join(root, 'src', 'util');
  fs.mkdirSync(u, { recursive: true });
  fs.mkdirSync(path.join(root, testDir), { recursive: true });
  // validate.js
  let v = `'use strict';\n// ${pkg}: input validators. Each returns a boolean and never throws.\n\n`;
  for (const [name, re, flags] of VALIDATORS) {
    v += `const RE_${name.slice(2).toUpperCase()} = /${re}/${flags};\n`;
  }
  v += '\n';
  for (const [name] of VALIDATORS) {
    v += `function ${name}(value) {\n  return typeof value === 'string' && RE_${name.slice(2).toUpperCase()}.test(value);\n}\n\n`;
  }
  v += `function validateAll(record, schema) {\n  const errors = [];\n  for (const [field, check] of Object.entries(schema)) {\n    const fn = module.exports[check];\n    if (typeof fn !== 'function') throw new Error('unknown validator ' + check);\n    if (!fn(record[field])) errors.push({ field, check });\n  }\n  return { ok: errors.length === 0, errors };\n}\n`;
  v += moduleExports(v);
  fs.writeFileSync(path.join(u, 'validate.js'), v);
  let vt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst V = require('../src/util/validate');\n\n`;
  for (const [name, , , good, bad] of VALIDATORS) {
    for (const g of good) vt += `test('validate > ${name} accepts ${JSON.stringify(g).replace(/'/g, "\\'")}', () => assert.strictEqual(V.${name}(${JSON.stringify(g)}), true));\n`;
    for (const b of bad) vt += `test('validate > ${name} rejects ${JSON.stringify(b).slice(0, 30).replace(/'/g, "\\'")}', () => assert.strictEqual(V.${name}(${JSON.stringify(b)}), false));\n`;
  }
  vt += `test('validate > validateAll collects errors', () => {\n  const r = V.validateAll({ email: 'x', zip: '94105' }, { email: 'isEmail', zip: 'isUsZip' });\n  assert.deepStrictEqual(r, { ok: false, errors: [{ field: 'email', check: 'isEmail' }] });\n});\n`;
  fs.writeFileSync(path.join(root, testDir, 'util-validate.test.js'), vt);
  // strings.js
  const s = `'use strict';\n// ${pkg}: string helpers.\n${STRING_FNS}${moduleExports(STRING_FNS)}`;
  fs.writeFileSync(path.join(u, 'strings.js'), s);
  let st = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst S = require('../src/util/strings');\n\n`;
  STRING_CASES.forEach(([fn, args, exp], i) => {
    st += `test('strings > ${fn} case ${i + 1}', () => assert.deepStrictEqual(S.${fn}(...${JSON.stringify(args)}), ${JSON.stringify(exp)}));\n`;
  });
  fs.writeFileSync(path.join(root, testDir, 'util-strings.test.js'), st);
  // dates.js
  const d = `'use strict';\n// ${pkg}: date helpers on ISO YYYY-MM-DD strings (UTC).\n${DATE_FNS}${moduleExports(DATE_FNS)}`;
  fs.writeFileSync(path.join(u, 'dates.js'), d);
  let dt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst D = require('../src/util/dates');\n\n`;
  DATE_CASES.forEach(([fn, args, exp], i) => {
    dt += `test('dates > ${fn} case ${i + 1}', () => assert.deepStrictEqual(D.${fn}(...${JSON.stringify(args)}), ${JSON.stringify(exp)}));\n`;
  });
  dt += `test('dates > parseIso rejects 2026-02-30', () => assert.throws(() => D.parseIso('2026-02-30'), RangeError));\n`;
  fs.writeFileSync(path.join(root, testDir, 'util-dates.test.js'), dt);
}
