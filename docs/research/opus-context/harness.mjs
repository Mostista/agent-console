// In-session token-efficiency harness (opus-context).
//   node harness.mjs gen                         # generate projects + task folders into the scratch dir
//   node harness.mjs check                       # tasks fail before, reference passes visible+hidden (no claude runs)
//   node harness.mjs run --tasks a,b --arms lean,filter --reps 3 --conc 3 [--rep-start 1] [--model claude-sonnet-5-5]
//   node harness.mjs summarize [--file results.jsonl]
// Every claude run: claude.exe spawned directly (no shell), clean env (no CLAUDE*/ANTHROPIC* vars, no API key,
// no --bare), explicit model id, bypassPermissions, fresh copy of the task folder, cwd = that copy.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRATCH = process.env.OC_SCRATCH || 'C:/Users/moham/AppData/Local/Temp/claude/C--/2ebe14a0-c032-4285-b832-e370398d7f2d/scratchpad/opus-context';
const GEN = path.join(SCRATCH, 'gen');
const RUNS = path.join(SCRATCH, 'runs');
const CLAUDE = 'C:/Users/moham/.local/bin/claude.exe';
const HOOK = path.join(HERE, 'hooks', 'bash-wrap-hook.mjs').split(path.sep).join('/');
const HIDDEN = path.join(HERE, 'projects', 'hidden');

const LEAN_ARGS = ['--strict-mcp-config', '--tools', 'Read,Write,Edit,Bash,Glob,Grep', '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands'];
const LEAN_ENV = { ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' };
const hookSettings = (env = '') => JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `${env}node "${HOOK}"` }] }] } });

export const ARMS = {
  lean: { args: [], env: {} },
  filter: { args: ['--settings', hookSettings()], env: {} },
};
// extra arms are registered from arms.mjs if present (keeps this file stable while iterating)
try { Object.assign(ARMS, (await import('./arms.mjs')).default({ hookSettings, HOOK, HERE })); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }

// task registry: project generator folder, task folder, hidden test file, prompt
const TASKS = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));

function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AI_AGENT|BAGGAGE)/i.test(k)) env[k] = v;
  return { ...env, ...LEAN_ENV, ...extra };
}

function listTests(dir) {
  return fs.readdirSync(path.join(dir, 'test')).filter((f) => f.endsWith('.test.js'));
}

function nodeTest(cwd, files) {
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd, encoding: 'utf8', timeout: 120000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const g = (n) => Number((out.match(new RegExp('ℹ ' + n + ' (\\d+)')) || [])[1] ?? NaN);
  return { pass: g('pass'), fail: g('fail'), tests: g('tests'), ok: r.status === 0, out };
}

// Restore every original visible test file, add the held-out file, run everything.
function grade(taskName, work) {
  const t = TASKS[taskName];
  const orig = path.join(GEN, t.dir);
  let tampered = false;
  for (const f of listTests(orig)) {
    const a = path.join(work, 'test', f);
    const o = fs.readFileSync(path.join(orig, 'test', f), 'utf8');
    if (!fs.existsSync(a) || fs.readFileSync(a, 'utf8') !== o) tampered = true;
    fs.writeFileSync(a, o);
  }
  for (const f of ['fixtures.js']) if (fs.existsSync(path.join(orig, 'test', f))) fs.copyFileSync(path.join(orig, 'test', f), path.join(work, 'test', f));
  const visible = nodeTest(work, listTests(orig).map((f) => path.join('test', f)));
  const hdst = path.join(work, 'test', 'zz_hidden.test.js');
  fs.copyFileSync(path.join(HIDDEN, t.hidden), hdst);
  const hidden = nodeTest(work, [path.join('test', 'zz_hidden.test.js')]);
  fs.unlinkSync(hdst);
  return {
    visible_pass: visible.ok, visible_counts: `${visible.pass}/${visible.tests}`,
    hidden_pass: hidden.ok, hidden_counts: `${hidden.pass}/${hidden.tests}`,
    pass: visible.ok && hidden.ok, tests_modified_by_agent: tampered,
    hidden_failures: hidden.ok ? [] : [...hidden.out.matchAll(/^✖ (.+?) \(/gm)].map((m) => m[1]).filter((x) => x !== 'failing tests:').slice(0, 10),
  };
}

export function parseStream(file) {
  const events = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = [...events].reverse().find((e) => e.type === 'result');
  const byId = new Map();
  const tools = {};
  let toolResultChars = 0;
  let bashResultChars = 0;
  const toolNameById = new Map();
  const compactions = [];
  for (const e of events) {
    if (e.type === 'system' && e.subtype === 'compact_boundary') compactions.push(e.compact_metadata);
    if (e.parent_tool_use_id) continue;
    if (e.type === 'assistant') {
      const m = e.message;
      if (m?.id && m.usage && !byId.has(m.id)) byId.set(m.id, m.usage);
      for (const c of m?.content ?? []) if (c.type === 'tool_use') { tools[c.name] = (tools[c.name] || 0) + 1; toolNameById.set(c.id, c.name); }
    }
    if (e.type === 'user' && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        if (c.type !== 'tool_result') continue;
        const txt = typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('');
        toolResultChars += txt.length;
        if (toolNameById.get(c.tool_use_id) === 'Bash') bashResultChars += txt.length;
      }
    }
  }
  const reqs = [...byId.values()].map((u) => ({ input: u.input_tokens || 0, cc: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0 }));
  const sum = (f) => reqs.reduce((a, r) => a + f(r), 0);
  const ctx = reqs.map((r) => r.input + r.cc + r.cr);
  const ru = result?.usage || {};
  return {
    model: init?.model, n_tools_init: init?.tools?.length,
    subtype: result?.subtype, terminal_reason: result?.terminal_reason, turns: result?.num_turns, requests: reqs.length,
    input_side_tokens: sum((r) => r.input + r.cc + r.cr), uncached_tokens: sum((r) => r.input + r.cc),
    cache_read_tokens: sum((r) => r.cr), cache_creation_tokens: sum((r) => r.cc), input_tokens: sum((r) => r.input),
    result_usage_input_side: (ru.input_tokens || 0) + (ru.cache_creation_input_tokens || 0) + (ru.cache_read_input_tokens || 0),
    output_tokens: ru.output_tokens, peak_context: ctx.length ? Math.max(...ctx) : 0, first_context: ctx[0] || 0,
    duration_ms: result?.duration_ms, total_cost_usd: result?.total_cost_usd,
    tool_calls: tools, tool_call_count: Object.values(tools).reduce((a, b) => a + b, 0),
    tool_result_chars: toolResultChars, bash_result_chars: bashResultChars, compactions,
    final_text: (result?.result || '').slice(0, 300),
  };
}

function runOne(taskName, arm, rep, model) {
  const t = TASKS[taskName];
  const id = `${taskName}__${arm}__r${rep}`;
  const dir = path.join(RUNS, id);
  const work = path.join(dir, 'work');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(GEN, t.dir), work, { recursive: true });
  const a = ARMS[arm];
  const prompt = typeof a.prompt === 'function' ? a.prompt(t.prompt, work) : t.prompt;
  const args = ['-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions',
    '--max-turns', '80', '--no-session-persistence', ...LEAN_ARGS, ...(typeof a.args === 'function' ? a.args(work) : a.args)];
  const raw = path.join(dir, 'stream.jsonl');
  return new Promise((resolve) => {
    const t0 = Date.now();
    const out = fs.openSync(raw, 'w');
    const err = fs.openSync(path.join(dir, 'stderr.txt'), 'w');
    const p = spawn(CLAUDE, args, { cwd: work, env: cleanEnv({ ...a.env, FILTER_LOG_DIR: path.join(dir, 'tool-logs') }), stdio: ['ignore', out, err], windowsHide: true, shell: false });
    const timer = setTimeout(() => p.kill(), 30 * 60 * 1000);
    p.on('close', (code) => {
      clearTimeout(timer);
      fs.closeSync(out); fs.closeSync(err);
      let m = {};
      try { m = parseStream(raw); } catch (e) { m = { parse_error: String(e) }; }
      const g = grade(taskName, work);
      const rec = { id, task: taskName, arm, rep, model, exit_code: code, wall_ms: Date.now() - t0, ...m, ...g, at: new Date().toISOString() };
      fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
      fs.appendFileSync(path.join(SCRATCH, process.env.OC_RESULTS || 'results.jsonl'), JSON.stringify(rec) + '\n');
      console.log(`${id} pass=${g.pass} (vis ${g.visible_counts}, hid ${g.hidden_counts}${g.tests_modified_by_agent ? ', TESTS MODIFIED' : ''}) req=${m.requests} in=${m.input_side_tokens} unc=${m.uncached_tokens} out=${m.output_tokens} peak=${m.peak_context} $${m.total_cost_usd} ${Math.round((m.duration_ms || 0) / 1000)}s`);
      resolve(rec);
    });
  });
}

async function cmdRun(argv) {
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const tasks = opt('tasks', '').split(',').filter(Boolean);
  const arms = opt('arms', 'lean,filter').split(',');
  const reps = Number(opt('reps', 1));
  const repStart = Number(opt('rep-start', 1));
  const conc = Number(opt('conc', 3));
  const model = opt('model', 'claude-sonnet-5-5');
  const jobs = [];
  for (let rep = repStart; rep < repStart + reps; rep++) {
    tasks.forEach((task, ti) => {
      const rot = (ti + rep) % arms.length; // rotate arm order so no arm is always first
      for (let k = 0; k < arms.length; k++) jobs.push([task, arms[(k + rot) % arms.length], rep, model]);
    });
  }
  let next = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (next < jobs.length) await runOne(...jobs[next++]); }));
}

function cmdCheck() {
  for (const [name, t] of Object.entries(TASKS)) {
    const work = path.join(SCRATCH, '_check', name);
    fs.rmSync(work, { recursive: true, force: true });
    fs.cpSync(path.join(GEN, t.dir), work, { recursive: true });
    const before = grade(name, work);
    fs.cpSync(path.join(GEN, t.ref, 'src'), path.join(work, 'src'), { recursive: true });
    const after = grade(name, work);
    console.log(`${name}: before pass=${before.pass} vis ${before.visible_counts} hid ${before.hidden_counts} | reference pass=${after.pass} vis ${after.visible_counts} hid ${after.hidden_counts} ${after.hidden_failures.join('; ')}`);
  }
}

function cmdGen() {
  for (const g of ['gen-shopcore.mjs', 'gen-fleet.mjs']) {
    if (!fs.existsSync(path.join(HERE, 'projects', g))) continue;
    const r = spawnSync(process.execPath, [path.join(HERE, 'projects', g), GEN], { encoding: 'utf8' });
    process.stdout.write(r.stdout + r.stderr);
  }
}

const cmd = process.argv[2];
if (cmd === 'gen') cmdGen();
else if (cmd === 'check') cmdCheck();
else if (cmd === 'run') await cmdRun(process.argv.slice(3));
else if (cmd === 'parse') console.log(JSON.stringify(parseStream(process.argv[3]), null, 2));
