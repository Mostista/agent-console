// "fleet-big": the fleet project with realistic LARGE modules (380-520 lines each). Each core module gets
// a block of plausible but task-irrelevant code (exporters, report formatters, legacy tariff tables)
// inserted right after its require lines, so the code that matters sits well past line 120.
// Used to confirm the read guard on files that must actually be read and edited.
import fs from 'node:fs';
import path from 'node:path';
import { rng } from './gen-filler.mjs';

const out = path.resolve(process.argv[2] || 'out');
const src = path.join(out, 'fleet-base');
const dst = path.join(out, 'fleet-big-base');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });

const NOUNS = ['tariff', 'branch', 'season', 'corporate', 'voucher', 'region', 'partner', 'fleet', 'promo', 'ledger', 'audit', 'export', 'insurance', 'surcharge', 'deposit'];
const VERBS = ['format', 'normalize', 'summarize', 'describe', 'render', 'collect', 'index', 'group', 'merge', 'validate'];

function block(r, prefix, n) {
  let s = `\n// ---------------------------------------------------------------------------\n// ${prefix} reporting / export helpers (used by the back-office tools, not by pricing)\n// ---------------------------------------------------------------------------\n\n`;
  const table = [];
  for (let i = 0; i < 24; i++) table.push(`  { code: '${prefix.toUpperCase().slice(0, 3)}-${String(100 + i)}', label: '${NOUNS[i % NOUNS.length]} ${i}', factor: ${(0.5 + r()).toFixed(3)}, since: '20${20 + (i % 6)}-0${1 + (i % 9)}-15' },`);
  s += `const ${prefix.toUpperCase()}_LEGACY_TABLE = [\n${table.join('\n')}\n];\n\n`;
  for (let i = 0; i < n; i++) {
    const name = `${VERBS[Math.floor(r() * VERBS.length)]}${NOUNS[Math.floor(r() * NOUNS.length)].replace(/^./, (c) => c.toUpperCase())}${prefix.replace(/^./, (c) => c.toUpperCase())}${i}`;
    const kind = i % 4;
    if (kind === 0) s += `function ${name}(rows, { sep = ',', currency = 'USD' } = {}) {\n  const head = ['code', 'label', 'factor', 'since'];\n  const lines = rows.map((r) => [r.code, r.label, Number(r.factor).toFixed(3), r.since].map((v) => (String(v).includes(sep) ? '"' + v + '"' : v)).join(sep));\n  return [head.join(sep), ...lines, '# currency ' + currency].join('\\n');\n}\n\n`;
    else if (kind === 1) s += `function ${name}(items, key = 'label') {\n  const groups = {};\n  for (const it of items || []) {\n    const k = String(it[key] || 'other').split(' ')[0];\n    (groups[k] = groups[k] || []).push(it);\n  }\n  return Object.keys(groups).sort().map((k) => ({ key: k, count: groups[k].length, total: groups[k].reduce((a, x) => a + (x.factor || 0), 0) }));\n}\n\n`;
    else if (kind === 2) s += `function ${name}(code) {\n  const row = ${prefix.toUpperCase()}_LEGACY_TABLE.find((r) => r.code === String(code).toUpperCase());\n  if (!row) return null;\n  const age = new Date('2026-01-01').getUTCFullYear() - Number(row.since.slice(0, 4));\n  return { ...row, age, deprecated: age > 3, note: age > 3 ? 'superseded by the 2024 tariff' : '' };\n}\n\n`;
    else s += `function ${name}(entries, width = 72) {\n  const out = [];\n  for (const e of entries || []) {\n    const left = String(e.label || e.code || '').padEnd(Math.floor(width * 0.6), '.');\n    const right = typeof e.amount === 'number' ? (e.amount / 100).toFixed(2) : String(e.factor ?? '');\n    out.push((left + ' ' + right).slice(0, width));\n  }\n  return out.join('\\n');\n}\n\n`;
  }
  return s;
}

const r = rng(99);
const plan = { 'bookings.js': ['calendar', 40], 'rates.js': ['tariff', 42], 'fees.js': ['charges', 40], 'invoice.js': ['billing', 44], 'loyalty.js': ['rewards', 36] };
for (const [f, [prefix, n]] of Object.entries(plan)) {
  const p = path.join(dst, 'src', f);
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  let at = 0;
  lines.forEach((l, i) => { if (/require\(/.test(l) || /^const [A-Z_]+ = /.test(l)) at = i + 1; });
  if (!at) at = lines.findIndex((l) => l.startsWith("'use strict'")) + 1;
  // insert after the last top-level require/constant line so the domain code moves down
  const s = [...lines.slice(0, at), block(r, prefix, n), ...lines.slice(at)].join('\n');
  fs.writeFileSync(p, s);
  console.log(f, s.split('\n').length, 'lines');
}
console.log('generated', dst);
