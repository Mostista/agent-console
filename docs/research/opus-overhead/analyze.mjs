// Summaries from runs/all.jsonl (run `node exp.mjs rebuild` first).
//   node analyze.mjs [--tasks t1-ledger,t2-filterql] [--configs S-lean-med,H-lean-med] [--md out.md]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const rows = fs.readFileSync(path.join(HERE, 'runs', 'all.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : null; };
const taskF = opt('tasks')?.split(',');
const cfgF = opt('configs')?.split(',');
const R = rows.filter((r) => (!taskF || taskF.includes(r.task)) && (!cfgF || cfgF.includes(r.config)));

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const k = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(Math.round(n)));
const ms = (a, f = k) => `${f(mean(a))}${a.length > 1 ? ' ±' + f(sd(a)) : ''}`;
const usd = (x) => '$' + x.toFixed(3);

const out = [];
const p = (s) => out.push(s);

p('## Per run');
p('| run | pass | hidden | req | input-side | uncached | output | thinking | list $ | dur s | tool calls | ran tests |');
p('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of [...R].sort((a, b) => a.task.localeCompare(b.task) || a.config.localeCompare(b.config) || a.rep - b.rep)) {
  p(`| ${r.task} ${r.config} r${r.rep} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.hidden_counts} | ${r.main_requests} | ${k(r.input_side)} | ${k(r.uncached)} | ${k(r.output_tokens)} | ${k(r.thinking_tokens)} | ${usd(r.list_usd)} | ${(r.duration_ms / 1000).toFixed(0)} | ${r.tool_call_count} | ${r.ran_tests ? 'y' : 'n'} |`);
}

p('\n## By config (all tasks pooled)');
p('| config | runs | pass | mean hidden frac | input-side | uncached | output | list $ / run | dur s |');
p('|---|---|---|---|---|---|---|---|---|');
const cfgs = [...new Set(R.map((r) => r.config))].sort();
for (const c of cfgs) {
  const rs = R.filter((r) => r.config === c);
  p(`| ${c} | ${rs.length} | ${rs.filter((r) => r.pass).length}/${rs.length} | ${mean(rs.map((r) => r.hidden_frac)).toFixed(3)} | ${ms(rs.map((r) => r.input_side))} | ${ms(rs.map((r) => r.uncached))} | ${ms(rs.map((r) => r.output_tokens))} | ${ms(rs.map((r) => r.list_usd), usd)} | ${mean(rs.map((r) => r.duration_ms / 1000)).toFixed(0)} |`);
}

// Paired comparison vs a baseline config on the tasks both ran (task-mean ratios).
const base = opt('base') || 'S-lean-med';
p(`\n## Relative to ${base} (ratio of per-task means, averaged over shared tasks)`);
p('| config | shared tasks | input-side x | uncached x | output x | list $ x | pass | base pass |');
p('|---|---|---|---|---|---|---|---|');
for (const c of cfgs) {
  if (c === base) continue;
  const tasks = [...new Set(R.filter((r) => r.config === c).map((r) => r.task))].filter((t) => R.some((r) => r.config === base && r.task === t));
  if (!tasks.length) continue;
  const ratio = (f) => mean(tasks.map((t) => mean(R.filter((r) => r.config === c && r.task === t).map(f)) / mean(R.filter((r) => r.config === base && r.task === t).map(f))));
  const cr = R.filter((r) => r.config === c && tasks.includes(r.task)), br = R.filter((r) => r.config === base && tasks.includes(r.task));
  p(`| ${c} | ${tasks.length} | ${ratio((r) => r.input_side).toFixed(2)} | ${ratio((r) => r.uncached).toFixed(2)} | ${ratio((r) => r.output_tokens).toFixed(2)} | ${ratio((r) => r.list_usd).toFixed(2)} | ${cr.filter((r) => r.pass).length}/${cr.length} | ${br.filter((r) => r.pass).length}/${br.length} |`);
}

// Cascade simulation: cheap config first; escalate to strong config when the gate fails.
// Gate = visible tests pass after the cheap run (what the console can check without hidden tests).
const cheap = opt('cheap') || 'H-lean-med', strong = opt('strong') || 'S-lean-med';
const ct = [...new Set(R.filter((r) => r.config === cheap).map((r) => r.task))].filter((t) => R.some((r) => r.config === strong && r.task === t));
if (ct.length) {
  p(`\n## Cascade ${cheap} -> ${strong} (gate: visible tests), expected values per task`);
  p('| task | cheap pass | escalation rate | cascade pass | cascade list $ | strong-only list $ | cheap-only pass |');
  p('|---|---|---|---|---|---|---|');
  for (const t of ct) {
    const cr = R.filter((r) => r.config === cheap && r.task === t), sr = R.filter((r) => r.config === strong && r.task === t);
    const esc = mean(cr.map((r) => (r.visible_pass ? 0 : 1)));
    const sPass = mean(sr.map((r) => (r.pass ? 1 : 0)));
    const casPass = mean(cr.map((r) => (r.visible_pass ? (r.pass ? 1 : 0) : sPass)));
    const casCost = mean(cr.map((r) => r.list_usd)) + esc * mean(sr.map((r) => r.list_usd));
    p(`| ${t} | ${cr.filter((r) => r.pass).length}/${cr.length} | ${esc.toFixed(2)} | ${casPass.toFixed(2)} | ${usd(casCost)} | ${usd(mean(sr.map((r) => r.list_usd)))} | ${mean(cr.map((r) => (r.pass ? 1 : 0))).toFixed(2)} |`);
  }
}

const text = out.join('\n');
if (opt('md')) fs.writeFileSync(opt('md'), text + '\n');
console.log(text);
