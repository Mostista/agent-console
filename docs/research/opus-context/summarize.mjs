// Summaries with spread. Usage: node summarize.mjs <results.jsonl> [--by seq|task] [--filter key=value]
import fs from 'node:fs';

const [file, ...rest] = process.argv.slice(2);
const opt = (n, d) => { const i = rest.indexOf('--' + n); return i >= 0 ? rest[i + 1] : d; };
const groupKey = opt('by', 'seq');
let rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// dev round 2 "compact" runs had --disable-slash-commands, so /compact was a no-op ("isn't available")
for (const r of rows) if (r.arm === 'compact' && r.compactions === 0) r.arm = 'compact-NOOP(=cont)';
const flt = opt('filter', null);
if (flt) { const [k, v] = flt.split('='); rows = rows.filter((r) => String(r[k]) === v); }

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const fmt = (a, d = 0) => `${mean(a).toFixed(d)} ± ${sd(a).toFixed(d)}`;
const k = (n) => (n / 1000).toFixed(1) + 'K';

const groups = new Map();
for (const r of rows) {
  const g = `${r[groupKey] ?? r.task} | ${r.arm}`;
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(r);
}
console.log('| group | n | pass (all hidden) | steps passed | input-side tok | uncached tok | output tok | requests | peak ctx | est. cost $ | duration s |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const [g, rs] of [...groups.entries()].sort()) {
  const col = (f) => rs.map(f);
  const steps = rs[0].steps_passed !== undefined ? `${col((r) => r.steps_passed).reduce((a, b) => a + b, 0)}/${rs.length * (rs[0].steps?.length || 4)}` : '-';
  console.log(`| ${g} | ${rs.length} | ${rs.filter((r) => r.pass).length}/${rs.length} | ${steps} | ${k(mean(col((r) => r.input_side_tokens)))} ± ${k(sd(col((r) => r.input_side_tokens)))} | ${k(mean(col((r) => r.uncached_tokens)))} ± ${k(sd(col((r) => r.uncached_tokens)))} | ${k(mean(col((r) => r.output_tokens)))} ± ${k(sd(col((r) => r.output_tokens)))} | ${fmt(col((r) => r.requests), 1)} | ${k(mean(col((r) => r.peak_context)))} | ${fmt(col((r) => r.total_cost_usd), 3)} | ${fmt(col((r) => (r.duration_ms || r.wall_ms) / 1000), 0)} |`);
}
