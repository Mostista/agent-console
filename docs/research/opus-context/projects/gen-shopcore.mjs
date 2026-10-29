// Generates the "shopcore" test project (dev set) into <out>/base, plus one folder per task
// with bugs injected / features removed. Reference = base. Usage: node gen-shopcore.mjs <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rng, writeFiller } from './gen-filler.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, 'shopcore');
const out = path.resolve(process.argv[2] || 'out');

const rha = (x) => { const s = x < 0 ? -1 : 1; const r = Math.round(Math.abs(x) + 1e-9); return r === 0 ? 0 : s * r; };

function regions() {
  const r = rng(42);
  const list = [];
  const US = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
  const exemptPool = ['grocery', 'books', 'apparel', 'medicine'];
  for (const st of US) {
    let rate = Math.round((3 + r() * 6.5) * 1000) / 1000;
    let exempt = exemptPool.filter(() => r() < 0.25);
    let taxShipping = r() < 0.4;
    if (st === 'CA') { rate = 7.25; exempt = ['grocery']; taxShipping = false; }
    if (st === 'NY') { rate = 4; exempt = ['apparel']; taxShipping = true; }
    if (['OR', 'MT', 'NH', 'DE'].includes(st)) { rate = 0; exempt = []; taxShipping = false; }
    list.push({ code: `US-${st}`, name: `US ${st}`, components: [{ name: 'SALES', rate }], exempt, taxShipping });
  }
  const CA = { AB: 0, BC: 7, MB: 7, NB: 0, NL: 0, NS: 0, ON: 0, PE: 0, QC: 9.975, SK: 6, NT: 0, NU: 0, YT: 0 };
  for (const [p, pst] of Object.entries(CA)) {
    const comps = [{ name: 'GST', rate: 5 }];
    if (p === 'ON' || p === 'NB' || p === 'NL' || p === 'NS' || p === 'PE') comps[0] = { name: 'HST', rate: p === 'NS' ? 14 : 15 - (p === 'ON' ? 2 : 0) };
    if (pst) comps.push({ name: p === 'QC' ? 'QST' : 'PST', rate: pst, compound: p === 'QC' });
    list.push({ code: `CA-${p}`, name: `Canada ${p}`, components: comps, exempt: ['grocery'], taxShipping: true });
  }
  const EU = { DE: 19, FR: 20, IT: 22, ES: 21, NL: 21, BE: 21, AT: 20, IE: 23, PT: 23, SE: 25, DK: 25, FI: 25.5, PL: 23 };
  for (const [c, v] of Object.entries(EU)) list.push({ code: `EU-${c}`, name: `EU ${c}`, components: [{ name: 'VAT', rate: v }], exempt: [], taxShipping: true });
  return list;
}

function taxOn(region, base) {
  let earlier = 0;
  for (const c of region.components) { earlier += rha(((c.compound ? base + earlier : base) * c.rate) / 100); }
  return earlier;
}

function writeBase(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(SRC, dir, { recursive: true });
  const regs = regions();
  // data/regions.js: one multi-line object per region (realistic, large data file)
  let d = `'use strict';\n// Tax regions. Rates are percentages. components[i].compound = charged on base + earlier components.\n// exempt: categories that are not taxed. taxShipping: whether shipping charges are taxable.\n\nconst REGIONS = {\n`;
  for (const g of regs) {
    d += `  '${g.code}': {\n    code: '${g.code}',\n    name: '${g.name}',\n    components: [\n`;
    for (const c of g.components) d += `      { name: '${c.name}', rate: ${c.rate}${c.compound ? ', compound: true' : ''} },\n`;
    d += `    ],\n    exempt: [${g.exempt.map((e) => `'${e}'`).join(', ')}],\n    taxShipping: ${g.taxShipping},\n  },\n`;
  }
  d += `};\n\nfunction listRegions(prefix = '') {\n  return Object.keys(REGIONS).filter((k) => k.startsWith(prefix)).sort();\n}\n\nmodule.exports = { REGIONS, listRegions };\n`;
  fs.mkdirSync(path.join(dir, 'src', 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'data', 'regions.js'), d);
  // generated tax table tests (one per region)
  let tt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst { computeTax } = require('../src/tax');\n\n`;
  for (const g of regs) tt += `test('tax table > ${g.code} on 100.00 apparel', () => assert.strictEqual(computeTax([{ sku: 'X', category: 'apparel', net: 10000 }], '${g.code}').total, ${g.exempt.includes('apparel') ? 0 : taxOn(g, 10000)}));\n`;
  for (const g of regs.filter((x, i) => i % 3 === 0)) tt += `test('tax table > ${g.code} on 37.99 home', () => assert.strictEqual(computeTax([{ sku: 'Y', category: 'home', net: 3799 }], '${g.code}').total, ${taxOn(g, 3799)}));\n`;
  fs.writeFileSync(path.join(dir, 'test', 'tax-table.test.js'), tt);
  // shipping table tests
  const ZONES = [['Z-WEST', '90210', [599, 899, 1999]], ['Z-SF', '94110', [499, 699, 1599]], ['Z-EAST', '02139', [649, 949, 2099]], ['Z-NYC', '10012', [549, 799, 1799]], ['Z-CENTRAL', '60601', [579, 859, 1899]], ['Z-SOUTH', '30301', [619, 909, 1949]], ['Z-MOUNTAIN', '80202', [639, 929, 2049]]];
  let sh = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst { quote } = require('../src/shipping');\n\n`;
  for (const [id, pc, prices] of ZONES) {
    [[100, 0], [500, 0], [501, 1], [2000, 1], [2001, 2], [10000, 2]].forEach(([g, b]) => {
      sh += `test('shipping table > ${id} ${g}g standard', () => assert.deepStrictEqual([quote({ postalCode: '${pc}', grams: ${g} }).zone, quote({ postalCode: '${pc}', grams: ${g} }).price], ['${id}', ${prices[b]}]));\n`;
    });
    sh += `test('shipping table > ${id} overnight 1500g', () => assert.strictEqual(quote({ postalCode: '${pc}', grams: 1500, method: 'overnight' }).price, ${Math.round(prices[1] * 3)}));\n`;
  }
  fs.writeFileSync(path.join(dir, 'test', 'shipping-table.test.js'), sh);
  // money table tests
  let mt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst money = require('../src/money');\n\n`;
  const fm = [[0, 'USD', '$0.00'], [5, 'USD', '$0.05'], [123456789, 'USD', '$1,234,567.89'], [-1999, 'USD', '-$19.99'], [1000, 'EUR', '€10.00'], [99, 'GBP', '£0.99'], [1500, 'JPY', '¥1,500'], [250000, 'CAD', 'CA$2,500.00']];
  fm.forEach(([c, cur, s]) => (mt += `test('money > format ${c} ${cur}', () => assert.strictEqual(money.format(${c}, '${cur}'), '${s}'));\n`));
  const tc = [[19.99, 1999], [0.005, 1], [-0.005, -1], [1.005, 101], [2.675, 268], [100, 10000]];
  tc.forEach(([a, c]) => (mt += `test('money > toCents ${a}', () => assert.strictEqual(money.toCents(${a}), ${c}));\n`));
  const al = [[100, [1, 1, 1], [34, 33, 33]], [1000, [3, 7], [300, 700]], [5, [1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 0]], [-100, [1, 1, 1], [-34, -33, -33]]];
  al.forEach(([c, w, e], i) => (mt += `test('money > allocate case ${i + 1}', () => assert.deepStrictEqual(money.allocate(${c}, ${JSON.stringify(w)}), ${JSON.stringify(e)}));\n`));
  mt += `test('money > percentOf rounds half away', () => assert.deepStrictEqual([money.percentOf(1000, 12.5), money.percentOf(1, 50), money.percentOf(-1, 50)], [125, 1, -1]));\n`;
  mt += `test('money > non-integer cents rejected', () => assert.throws(() => money.add(1, 1.5), money.MoneyError));\n`;
  fs.writeFileSync(path.join(dir, 'test', 'money.test.js'), mt);
  // legacy compat module: noisy deprecation warnings (like many real codebases)
  const compat = `'use strict';
// Deprecated v1 API kept for old integrations. Every call logs a deprecation warning.
const money = require('../money');
const shipping = require('../shipping');
const tax = require('../tax');

let calls = 0;
function deprecate(name, alt) {
  calls++;
  console.warn('[shopcore] DeprecationWarning: ' + name + '() is deprecated and will be removed in v3; use ' + alt + ' instead (call #' + calls + ')');
}

function legacyFormatPrice(cents, currency) {
  deprecate('legacyFormatPrice', 'money.format');
  return money.format(cents, currency);
}

function legacyZoneFor(postalCode) {
  deprecate('legacyZoneFor', 'shipping.findZone');
  return shipping.findZone(postalCode).id;
}

function legacyTaxRate(regionCode) {
  deprecate('legacyTaxRate', 'tax.getRegion');
  return tax.getRegion(regionCode).components.reduce((a, c) => a + c.rate, 0);
}

function legacyCartTotal(cart) {
  deprecate('legacyCartTotal', 'cart.totals().total');
  return cart.totals().total;
}

module.exports = { legacyFormatPrice, legacyZoneFor, legacyTaxRate, legacyCartTotal };
`;
  fs.mkdirSync(path.join(dir, 'src', 'legacy'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'legacy', 'compat.js'), compat);
  let lt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst L = require('../src/legacy/compat');\n\n`;
  [[1999, '$19.99'], [5, '$0.05'], [100000, '$1,000.00'], [42, '$0.42'], [7, '$0.07'], [123400, '$1,234.00'], [99999, '$999.99'], [1, '$0.01']].forEach(([c, s]) => (lt += `test('legacy > legacyFormatPrice ${c}', () => assert.strictEqual(L.legacyFormatPrice(${c}), '${s}'));\n`));
  [['90001', 'Z-WEST'], ['94016', 'Z-WEST'], ['94107', 'Z-SF'], ['10011', 'Z-NYC'], ['11201', 'Z-EAST'], ['48201', 'Z-CENTRAL'], ['73301', 'Z-SOUTH'], ['84101', 'Z-MOUNTAIN']].forEach(([pc, z]) => (lt += `test('legacy > legacyZoneFor ${pc}', () => assert.strictEqual(L.legacyZoneFor('${pc}'), '${z}'));\n`));
  regs.filter((x, i) => i % 4 === 0).forEach((g) => (lt += `test('legacy > legacyTaxRate ${g.code}', () => assert.strictEqual(L.legacyTaxRate('${g.code}'), ${g.components.reduce((a, c) => a + c.rate, 0)}));\n`));
  fs.writeFileSync(path.join(dir, 'test', 'legacy.test.js'), lt);
  writeFiller(dir, { pkg: 'shopcore' });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shopcore', version: '2.4.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n');
}

// Each task: copy of base with edits. edits: [file, find, replace]. hidden: held-out test file in hidden/.
export const TASKS = {
  'shop-bugs': {
    edits: [
      ['src/pricing.js', 'if (qty >= t.minQty && (!best || t.minQty > best.minQty)) best = t;', 'if (qty > t.minQty && (!best || t.minQty > best.minQty)) best = t;'],
      ['src/tax.js', 'const base = Math.max(l.net - shares[i], 0);', 'const base = Math.max(l.net, 0);'],
      ['src/inventory.js', 'else r.lines.set(sku, held - n);', 'else r.lines.set(sku, n);'],
      ['src/orders.js', "const cap = o.status === 'paid' ? o.paid : o.paid - o.totals.shipping;", 'const cap = o.paid;'],
      ['src/shipping.js', 'if (pc.startsWith(p) && p.length > bestLen) {', 'if (pc.startsWith(p) && bestLen < 0) {'],
    ],
  },
};

function applyTask(name, dir) {
  const t = TASKS[name];
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(out, 'base'), dir, { recursive: true });
  for (const [f, find, rep] of t.edits) {
    const p = path.join(dir, f);
    const s = fs.readFileSync(p, 'utf8');
    if (!s.includes(find)) throw new Error(`edit not found in ${f}: ${find}`);
    fs.writeFileSync(p, s.replace(find, rep));
  }
  if (t.remove) for (const f of t.remove) fs.rmSync(path.join(dir, f), { force: true });
  if (t.write) for (const [f, content] of Object.entries(t.write)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), content); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeBase(path.join(out, 'base'));
  for (const name of Object.keys(TASKS)) applyTask(name, path.join(out, 'tasks', name));
  console.log('generated', out);
}
