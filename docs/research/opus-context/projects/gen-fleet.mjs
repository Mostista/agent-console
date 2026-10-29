// Generates the "fleet" test project (confirmation set) into <out>/fleet-base.
// Table-test expectations are computed from the reference implementation at generation time.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { rng, writeFiller } from './gen-filler.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] || 'out');
const dir = path.join(out, 'fleet-base');
fs.rmSync(dir, { recursive: true, force: true });
fs.cpSync(path.join(HERE, 'fleet'), dir, { recursive: true });

// data/models.js: a large vehicle-model catalogue (realistic data file)
const r = rng(7);
const makes = { Toyota: ['Corolla', 'Camry', 'RAV4', 'Highlander', 'Sienna', 'Yaris', 'Prius'], Honda: ['Civic', 'Accord', 'CR-V', 'Pilot', 'Odyssey', 'Fit'], Ford: ['Focus', 'Fusion', 'Escape', 'Explorer', 'Transit'], Tesla: ['Model 3', 'Model S', 'Model Y', 'Model X'], BMW: ['3 Series', '5 Series', 'X3', 'X5'], Kia: ['Rio', 'Forte', 'Sportage', 'Sorento', 'Carnival'], Hyundai: ['Accent', 'Elantra', 'Tucson', 'Santa Fe'], Chevrolet: ['Spark', 'Malibu', 'Equinox', 'Tahoe', 'Express'], Nissan: ['Versa', 'Sentra', 'Altima', 'Rogue', 'Pathfinder'], Mercedes: ['C-Class', 'E-Class', 'GLC', 'GLE', 'Sprinter'] };
const cls = (m) => (/Sienna|Odyssey|Transit|Carnival|Express|Sprinter/.test(m) ? 'van' : /Model S|Model X|5 Series|E-Class|X5|GLE/.test(m) ? 'luxury' : /RAV4|Highlander|CR-V|Pilot|Escape|Explorer|Model Y|X3|Sportage|Sorento|Tucson|Santa Fe|Equinox|Tahoe|Rogue|Pathfinder|GLC/.test(m) ? 'suv' : /Yaris|Fit|Rio|Accent|Spark|Versa/.test(m) ? 'economy' : 'compact');
let d = `'use strict';\n// Vehicle model catalogue used for fleet planning: seats, doors, fuel, tank size, CO2 (g/km) and class.\n\nconst MODELS = [\n`;
const models = [];
for (const [make, list] of Object.entries(makes)) for (const m of list) for (const year of [2023, 2024, 2025]) {
  const c = cls(m);
  const ev = make === 'Tesla';
  const row = { make, model: m, year, vehicleClass: c, seats: c === 'van' ? 7 + Math.floor(r() * 2) : 5, doors: c === 'van' ? 5 : 4, fuel: ev ? 'electric' : r() < 0.2 ? 'hybrid' : 'petrol', tankLiters: ev ? 0 : 40 + Math.floor(r() * 40), co2: ev ? 0 : 95 + Math.floor(r() * 120) };
  models.push(row);
  d += `  {\n    make: '${row.make}',\n    model: '${row.model}',\n    year: ${row.year},\n    vehicleClass: '${row.vehicleClass}',\n    seats: ${row.seats},\n    doors: ${row.doors},\n    fuel: '${row.fuel}',\n    tankLiters: ${row.tankLiters},\n    co2: ${row.co2},\n  },\n`;
}
d += `];\n\nfunction findModels({ make, vehicleClass, fuel, minSeats = 0 } = {}) {\n  return MODELS.filter((m) => (!make || m.make === make) && (!vehicleClass || m.vehicleClass === vehicleClass) && (!fuel || m.fuel === fuel) && m.seats >= minSeats);\n}\n\nfunction averageCo2(vehicleClass) {\n  const list = MODELS.filter((m) => m.vehicleClass === vehicleClass && m.fuel !== 'electric');\n  return list.length ? Math.round(list.reduce((a, m) => a + m.co2, 0) / list.length) : 0;\n}\n\nmodule.exports = { MODELS, findModels, averageCo2 };\n`;
fs.mkdirSync(path.join(dir, 'src', 'data'), { recursive: true });
fs.writeFileSync(path.join(dir, 'src', 'data', 'models.js'), d);

// legacy compat with noisy deprecation warnings
fs.mkdirSync(path.join(dir, 'src', 'legacy'), { recursive: true });
fs.writeFileSync(path.join(dir, 'src', 'legacy', 'compat.js'), `'use strict';
// v1 API shims. Every call logs a deprecation warning (old integrations still call these a lot).
const rates = require('../rates');
const fees = require('../fees');

let n = 0;
function warn(name, alt) {
  n++;
  console.warn('(fleetops) [DEP0042] ' + name + ' is deprecated since 3.0 and will be removed in 4.0. Use ' + alt + '. occurrence=' + n);
}

function legacyQuote(vehicleClass, start, end) {
  warn('legacyQuote()', 'rates.quoteRental()');
  return rates.quoteRental({ vehicleClass, start, end }).total;
}

function legacyDays(start, end) {
  warn('legacyDays()', 'rates.billableDays()');
  return rates.billableDays(Date.parse(start), Date.parse(end));
}

function legacyLateFee(vehicleClass, bookedEnd, returned) {
  warn('legacyLateFee()', 'fees.lateFee()');
  return fees.lateFee(vehicleClass, Date.parse(bookedEnd), Date.parse(returned)).amount;
}

module.exports = { legacyQuote, legacyDays, legacyLateFee };
`);

// generated table tests from the reference implementation
const req = createRequire(path.join(dir, 'x.js'));
const rates = req('./src/rates');
const fees = req('./src/fees');
const T = (s) => Date.parse(s);
const starts = ['2026-11-02T09:00:00Z', '2026-11-06T15:30:00Z', '2026-11-07T08:00:00Z'];
const lens = [[0, 30], [24, 0], [24, 59], [25, 0], [49, 10], [72, 0], [168, 0], [170, 0], [336, 0], [720, 0]];
let rt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst rates = require('../src/rates');\n\n`;
for (const c of ['economy', 'compact', 'suv', 'van', 'luxury']) for (const s of starts) for (const [h, m] of lens) {
  if (r() < 0.5) continue;
  const e = new Date(T(s) + (h * 60 + m) * 60000).toISOString().replace('.000Z', 'Z');
  const q = rates.quoteRental({ vehicleClass: c, start: s, end: e });
  rt += `test('rates table > ${c} ${s.slice(5, 16)} +${h}h${m}m', () => assert.deepStrictEqual((({ days, rental }) => ({ days, rental }))(rates.quoteRental({ vehicleClass: '${c}', start: '${s}', end: '${e}' })), { days: ${q.days}, rental: ${q.rental} }));\n`;
}
fs.writeFileSync(path.join(dir, 'test', 'rates-table.test.js'), rt);
let ft = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst fees = require('../src/fees');\n\n`;
for (const c of ['economy', 'suv', 'luxury']) for (const lateMin of [10, 29, 30, 61, 150, 600, 1500, 1800, 3000]) {
  const end = T('2026-11-04T09:00:00Z');
  const f = fees.lateFee(c, end, end + lateMin * 60000);
  ft += `test('fees table > late ${c} +${lateMin}min', () => assert.deepStrictEqual(fees.lateFee('${c}', ${end}, ${end + lateMin * 60000}), ${JSON.stringify(f)}));\n`;
}
for (const [tank, a, b] of [[40, 8, 7], [48, 8, 4], [55, 6, 6], [68, 8, 0], [80, 5, 2]]) ft += `test('fees table > fuel ${tank}L ${a}->${b}', () => assert.deepStrictEqual(fees.fuelFee(${tank}, ${a}, ${b}), ${JSON.stringify(fees.fuelFee(tank, a, b))}));\n`;
for (const [c, days, km] of [['economy', 1, 200], ['economy', 1, 300], ['van', 3, 900], ['luxury', 2, 1000], ['compact', 7, 1750]]) ft += `test('fees table > mileage ${c} ${days}d ${km}km', () => assert.deepStrictEqual(fees.mileageFee('${c}', ${days}, ${km}), ${JSON.stringify(fees.mileageFee(c, days, km))}));\n`;
fs.writeFileSync(path.join(dir, 'test', 'fees-table.test.js'), ft);
const compat = req('./src/legacy/compat');
let lt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst L = require('../src/legacy/compat');\n\n`;
const realWarn = console.warn; console.warn = () => {};
for (const [s, e] of [['2026-11-02T09:00:00Z', '2026-11-03T09:30:00Z'], ['2026-11-02T09:00:00Z', '2026-11-03T10:30:00Z'], ['2026-11-06T09:00:00Z', '2026-11-09T09:00:00Z'], ['2026-11-01T09:00:00Z', '2026-11-15T09:00:00Z']]) {
  for (const c of ['economy', 'suv', 'van', 'luxury']) lt += `test('legacy > legacyQuote ${c} ${s.slice(5, 10)}..${e.slice(5, 16)}', () => assert.strictEqual(L.legacyQuote('${c}', '${s}', '${e}'), ${compat.legacyQuote(c, s, e)}));\n`;
  lt += `test('legacy > legacyDays ${s.slice(5, 10)}..${e.slice(5, 16)}', () => assert.strictEqual(L.legacyDays('${s}', '${e}'), ${compat.legacyDays(s, e)}));\n`;
}
for (const m of [20, 45, 200, 2000]) lt += `test('legacy > legacyLateFee +${m}min', () => assert.strictEqual(L.legacyLateFee('compact', '2026-11-04T09:00:00Z', '${new Date(T('2026-11-04T09:00:00Z') + m * 60000).toISOString()}'), ${compat.legacyLateFee('compact', '2026-11-04T09:00:00Z', new Date(T('2026-11-04T09:00:00Z') + m * 60000).toISOString())}));\n`;
console.warn = realWarn;
fs.writeFileSync(path.join(dir, 'test', 'legacy.test.js'), lt);
let mt = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst { MODELS, findModels, averageCo2 } = require('../src/data/models');\n\n`;
mt += `test('models > catalogue size', () => assert.strictEqual(MODELS.length, ${models.length}));\n`;
for (const c of ['economy', 'compact', 'suv', 'van', 'luxury']) mt += `test('models > ${c} count', () => assert.strictEqual(findModels({ vehicleClass: '${c}' }).length, ${models.filter((m) => m.vehicleClass === c).length}));\ntest('models > ${c} average co2', () => assert.strictEqual(averageCo2('${c}'), ${(() => { const l = models.filter((m) => m.vehicleClass === c && m.fuel !== 'electric'); return l.length ? Math.round(l.reduce((a, m) => a + m.co2, 0) / l.length) : 0; })()}));\n`;
fs.writeFileSync(path.join(dir, 'test', 'models.test.js'), mt);
writeFiller(dir, { pkg: 'fleetops' });
fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fleetops', version: '3.2.1', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n');
console.log('generated', dir);

// single-task confirmation: five injected bugs at once
const FLEET_BUGS = [
  ['src/bookings.js', 'if (s < b.endMs + this.bufferMs && b.startMs < e + this.bufferMs) out.push(b);', 'if (s < b.endMs && b.startMs < e) out.push(b);'],
  ['src/rates.js', 'const days = full + (rest > GRACE_MINUTES ? 1 : 0);', 'const days = full + (rest > 0 ? 1 : 0);'],
  ['src/fees.js', 'amount += Math.min(Math.min(left, 24) * hourly, rate);', 'amount += Math.min(left, 24) * hourly;'],
  ['src/invoice.js', "{ code: 'FUEL', amount: fuel.amount, taxable: false },", "{ code: 'FUEL', amount: fuel.amount, taxable: true },"],
  ['src/loyalty.js', 'const capCents = Math.floor((rentalCents * MAX_REDEEM_PCT) / 100);', 'const capCents = rentalCents;'],
];
const td = path.join(out, 'tasks', 'fleet-bugs');
fs.rmSync(td, { recursive: true, force: true });
fs.cpSync(dir, td, { recursive: true });
for (const [f, find, rep] of FLEET_BUGS) {
  const p = path.join(td, f);
  const s = fs.readFileSync(p, 'utf8');
  if (!s.includes(find)) throw new Error('fleet-bugs edit not found: ' + find);
  fs.writeFileSync(p, s.replace(find, rep));
}
console.log('generated', td);
