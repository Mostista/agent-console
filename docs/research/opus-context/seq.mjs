// Multi-step session harness: a sequence of tasks on one repo, like a long-lived console agent.
//   node seq.mjs gen                                  # build start + reference folders for each sequence
//   node seq.mjs check                                # reference passes everything, start fails
//   node seq.mjs run --seq shop --arms cont,fresh,compact --reps 2 --conc 3 [--rep-start 1] [--model claude-sonnet-5-5]
// Arms:
//   cont      one stream-json process; each step is the next user message (context accumulates)
//   fresh     a NEW process per step; its prompt starts with a short handoff note (the previous step's final reply)
//   compact   one process; "/compact <focus>" is sent before every step after the first
//   th<N>     one process until the last request's context exceeds N tokens, then hand off to a fresh process
//   +filter   suffix: also enable the Bash output filter hook (e.g. fresh+filter)
// Same safety rules as harness.mjs: claude.exe spawned directly, clean env, no API key, no --bare.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRATCH = 'C:/Users/moham/AppData/Local/Temp/claude/C--/2ebe14a0-c032-4285-b832-e370398d7f2d/scratchpad/opus-context';
const GEN = path.join(SCRATCH, 'gen');
const RUNS = path.join(SCRATCH, 'seqruns');
const CLAUDE = 'C:/Users/moham/.local/bin/claude.exe';
const HOOK = path.join(HERE, 'hooks', 'bash-wrap-hook.mjs').split(path.sep).join('/');
const GUARD = path.join(HERE, 'hooks', 'read-guard-hook.mjs').split(path.sep).join('/');
export function hookSettings({ filter = false, guard = false }) {
  const pre = [];
  if (filter) pre.push({ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${HOOK}"` }] });
  if (guard) pre.push({ matcher: 'Read', hooks: [{ type: 'command', command: `node "${GUARD}"` }] });
  return JSON.stringify({ hooks: { PreToolUse: pre } });
}
const SEQS = (await import('./seqs.mjs')).default;

const LEAN_ARGS = ['--strict-mcp-config', '--tools', 'Read,Write,Edit,Bash,Glob,Grep', '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands'];
const LEAN_ENV = { ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' };
const COMPACT_FOCUS = '/compact Keep only what a successor needs: which files were changed and why, decisions made, and anything still open. Drop tool output.';
const HANDOFF = (note) => `You are continuing work on this repository in a fresh session. Handoff note from the previous session (its final report):\n"""\n${note.slice(0, 2000)}\n"""\n\nNew task:\n`;

function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AI_AGENT|BAGGAGE)/i.test(k)) env[k] = v;
  return { ...env, ...LEAN_ENV, ...extra };
}

function applyEdits(dir, edits) {
  const missed = [];
  for (const [f, find, rep] of edits || []) {
    const p = path.join(dir, f);
    const s = fs.readFileSync(p, 'utf8');
    if (!s.includes(find)) { missed.push(`${f}: ${find.slice(0, 50)}`); continue; }
    fs.writeFileSync(p, s.replace(find, rep));
  }
  return missed;
}
function addFiles(dir, files) {
  for (const [dst, src] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(path.join(dir, dst)), { recursive: true });
    fs.copyFileSync(path.join(HERE, src), path.join(dir, dst));
  }
}

function nodeTest(cwd, files) {
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd, encoding: 'utf8', timeout: 120000 });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

function grade(seqName, work) {
  const S = SEQS[seqName];
  const ref = path.join(GEN, `seq-${seqName}`, 'ref');
  let tampered = false;
  const visibleFiles = fs.readdirSync(path.join(ref, 'test')).filter((f) => f.endsWith('.test.js'));
  for (const f of [...visibleFiles, 'fixtures.js']) {
    const o = fs.readFileSync(path.join(ref, 'test', f), 'utf8');
    const a = path.join(work, 'test', f);
    if (!fs.existsSync(a) || fs.readFileSync(a, 'utf8') !== o) { if (f !== 'fixtures.js') tampered = true; }
    fs.writeFileSync(a, o);
  }
  const visible = nodeTest(work, visibleFiles.map((f) => path.join('test', f)));
  fs.copyFileSync(path.join(HERE, S.hidden), path.join(work, 'test', 'zz_hidden.test.js'));
  const hidden = nodeTest(work, [path.join('test', 'zz_hidden.test.js')]);
  fs.unlinkSync(path.join(work, 'test', 'zz_hidden.test.js'));
  const failed = [...hidden.out.matchAll(/^✖ (s\d) > (.+?) \(/gm)].map((m) => `${m[1]} > ${m[2]}`);
  const passed = [...hidden.out.matchAll(/^✔ (s\d) > /gm)].map((m) => m[1]);
  const steps = {};
  for (const s of S.steps) steps[s.id] = passed.includes(s.id) && !failed.some((f) => f.startsWith(s.id + ' '));
  return { visible_pass: visible.ok, hidden_pass: hidden.ok, steps_pass: steps, steps_passed: Object.values(steps).filter(Boolean).length, hidden_failures: [...new Set(failed)].slice(0, 12), tests_modified_by_agent: tampered, pass: visible.ok && hidden.ok };
}

// One claude process in stream-json input mode. send(text) -> Promise<result event>; events are appended to file.
function startProc(work, file, { model, filter, guard, slash = false }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', model,
    '--permission-mode', 'bypassPermissions', '--max-turns', '60', ...LEAN_ARGS.filter((a) => !(slash && a === '--disable-slash-commands'))];
  if (filter || guard) args.push('--settings', hookSettings({ filter, guard }));
  const out = fs.createWriteStream(file, { flags: 'a' });
  const p = spawn(CLAUDE, args, { cwd: work, env: cleanEnv({ FILTER_LOG_DIR: path.join(path.dirname(file), 'tool-logs') }), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
  let buf = '';
  let waiter = null;
  let lastCtx = 0;
  p.stdout.on('data', (d) => {
    out.write(d);
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage) {
        const u = e.message.usage;
        lastCtx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      }
      if (e.type === 'result' && waiter) { const w = waiter; waiter = null; w(e); }
    }
  });
  p.stderr.on('data', (d) => out.write(`{"type":"stderr","text":${JSON.stringify(d.toString())}}\n`));
  const closed = new Promise((r) => p.on('close', r));
  return {
    send(text) {
      return new Promise((resolve) => {
        waiter = resolve;
        p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
      });
    },
    get lastCtx() { return lastCtx; },
    async end() { p.stdin.end(); await closed; out.end(); },
    kill() { p.kill(); },
  };
}

// Token accounting over all processes of a run: dedupe main-loop requests by message.id.
function account(files) {
  let reqs = 0, input = 0, cc = 0, cr = 0, out = 0, cost = 0, peak = 0, compactions = 0, toolCalls = 0, bashChars = 0;
  for (const f of files) {
    const ev = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const seen = new Set();
    const idName = new Map();
    let last = null;
    for (const e of ev) {
      if (e.type === 'system' && e.subtype === 'compact_boundary') compactions++;
      if (e.type === 'result') last = e;
      if (e.parent_tool_use_id) continue;
      if (e.type === 'assistant' && e.message?.id && e.message.usage && !seen.has(e.message.id)) {
        seen.add(e.message.id);
        const u = e.message.usage;
        reqs++;
        const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        peak = Math.max(peak, ctx);
      }
      if (e.type === 'assistant') for (const c of e.message?.content || []) if (c.type === 'tool_use') { toolCalls++; idName.set(c.id, c.name); }
      if (e.type === 'user' && Array.isArray(e.message?.content)) for (const c of e.message.content) {
        if (c.type === 'tool_result' && idName.get(c.tool_use_id) === 'Bash') bashChars += (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('')).length;
      }
    }
    // modelUsage on the last result is cumulative for the process and includes compaction requests
    for (const m of Object.values(last?.modelUsage || {})) { input += m.inputTokens || 0; cc += m.cacheCreationInputTokens || 0; cr += m.cacheReadInputTokens || 0; out += m.outputTokens || 0; }
    cost += last?.total_cost_usd || 0;
  }
  return { processes: files.length, requests: reqs, input_side_tokens: input + cc + cr, uncached_tokens: input + cc, cache_read_tokens: cr, cache_creation_tokens: cc, output_tokens: out, peak_context: peak, total_cost_usd: +cost.toFixed(4), compactions, tool_calls: toolCalls, bash_result_chars: bashChars };
}

async function runSeq(seqName, arm, rep, model) {
  const S = SEQS[seqName];
  const id = `${seqName}__${arm}__r${rep}`;
  const dir = path.join(RUNS, id);
  const work = path.join(dir, 'work');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(GEN, `seq-${seqName}`, 'start'), work, { recursive: true });
  const hooks = arm.includes('+hooks');
  const filter = hooks || arm.includes('+filter');
  const guard = hooks || arm.includes('+guard');
  const base = arm.replace(/[+](filter|guard|hooks)/g, '');
  const th = base.startsWith('th') ? Number(base.slice(2)) : null;
  const files = [];
  const stepLog = [];
  let proc = null;
  let note = '';
  const t0 = Date.now();
  const newProc = () => { const f = path.join(dir, `proc${files.length + 1}.jsonl`); files.push(f); proc = startProc(work, f, { model, filter, guard, slash: base === 'compact' }); };
  for (const [k, step] of S.steps.entries()) {
    const missed = applyEdits(work, step.edits);
    addFiles(work, step.add);
    let prompt = step.prompt;
    let handoff = false;
    if (!proc) newProc();
    else if (base === 'fresh' || (th && proc.lastCtx > th)) {
      await proc.end();
      newProc();
      handoff = true;
    } else if (base === 'compact') {
      await proc.send(COMPACT_FOCUS);
    }
    if (handoff) prompt = HANDOFF(note) + prompt;
    const ctxBefore = proc.lastCtx;
    const r = await proc.send(prompt);
    note = r.result || '';
    stepLog.push({ step: step.id, handoff, ctx_before: ctxBefore, ctx_after: proc.lastCtx, subtype: r.subtype, num_turns: r.num_turns, missed_edits: missed });
    console.log(`  ${id} ${step.id} done: turns=${r.num_turns} ctx ${ctxBefore}->${proc.lastCtx}${handoff ? ' (handoff)' : ''}`);
  }
  await proc.end();
  const acc = account(files);
  const g = grade(seqName, work);
  const rec = { id, seq: seqName, arm, rep, model, wall_ms: Date.now() - t0, ...acc, ...g, steps: stepLog, at: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
  fs.appendFileSync(path.join(SCRATCH, 'seq-results.jsonl'), JSON.stringify(rec) + '\n');
  console.log(`${id} pass=${g.pass} steps=${g.steps_passed}/${S.steps.length}${g.tests_modified_by_agent ? ' TESTS MODIFIED' : ''} req=${acc.requests} in=${acc.input_side_tokens} unc=${acc.uncached_tokens} out=${acc.output_tokens} peak=${acc.peak_context} $${acc.total_cost_usd} ${Math.round((Date.now() - t0) / 1000)}s ${g.hidden_failures.join('; ')}`);
  return rec;
}

function cmdGen(only) {
  for (const [name, S] of Object.entries(SEQS)) {
    if (only && !only.split(',').includes(name)) continue;
    const root = path.join(GEN, `seq-${name}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.cpSync(path.join(GEN, S.base), path.join(root, 'ref'), { recursive: true });
    fs.cpSync(path.join(GEN, S.base), path.join(root, 'start'), { recursive: true });
    const m = applyEdits(path.join(root, 'ref'), S.refEdits);
    addFiles(path.join(root, 'ref'), S.refAdd);
    for (const s of S.steps) addFiles(path.join(root, 'ref'), s.add);
    applyEdits(path.join(root, 'start'), S.startEdits);
    console.log(name, 'generated', m.length ? `MISSED ref edits: ${m.join(' | ')}` : '');
  }
}

function cmdCheck(only) {
  for (const name of Object.keys(SEQS)) {
    if (only && !only.split(',').includes(name)) continue;
    const root = path.join(GEN, `seq-${name}`);
    const w1 = path.join(SCRATCH, '_check', `seq-${name}-ref`);
    fs.rmSync(w1, { recursive: true, force: true });
    fs.cpSync(path.join(root, 'ref'), w1, { recursive: true });
    console.log(name, 'reference:', JSON.stringify(grade(name, w1)));
    const w2 = path.join(SCRATCH, '_check', `seq-${name}-start`);
    fs.rmSync(w2, { recursive: true, force: true });
    fs.cpSync(path.join(root, 'start'), w2, { recursive: true });
    for (const s of SEQS[name].steps) { applyEdits(w2, s.edits); addFiles(w2, s.add); }
    const g = grade(name, w2);
    console.log(name, 'start (all step edits applied, no fixes):', JSON.stringify({ steps: g.steps_pass, visible: g.visible_pass }));
  }
}

async function cmdRun(argv) {
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const seqs = opt('seq', 'shop').split(',');
  const arms = opt('arms', 'cont,fresh').split(',');
  const reps = Number(opt('reps', 1));
  const repStart = Number(opt('rep-start', 1));
  const conc = Number(opt('conc', 3));
  const model = opt('model', 'claude-sonnet-5-5');
  const jobs = [];
  for (let rep = repStart; rep < repStart + reps; rep++) seqs.forEach((s, si) => { const rot = (si + rep) % arms.length; for (let k = 0; k < arms.length; k++) jobs.push([s, arms[(k + rot) % arms.length], rep, model]); });
  let next = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (next < jobs.length) await runSeq(...jobs[next++]); }));
}

// Re-grade finished runs (e.g. after a held-out test was corrected); writes seq-results-regraded.jsonl
function cmdRegrade() {
  const rows = fs.readFileSync(path.join(SCRATCH, 'seq-results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const out = rows.map((r) => {
    const work = path.join(RUNS, r.id, 'work');
    if (!fs.existsSync(work)) return r;
    const g = grade(r.seq, work);
    return { ...r, ...g, regraded: true };
  });
  fs.writeFileSync(path.join(SCRATCH, 'seq-results-regraded.jsonl'), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
  for (const r of out) console.log(r.id, r.pass, r.steps_passed, r.hidden_failures.join('; '));
}

const cmd = process.argv[2];
if (cmd === 'regrade') cmdRegrade();
if (cmd === 'gen') cmdGen(process.argv[3]);
else if (cmd === 'check') cmdCheck(process.argv[3]);
else if (cmd === 'run') await cmdRun(process.argv.slice(3));
else if (cmd === 'account') console.log(account(process.argv.slice(3)));
