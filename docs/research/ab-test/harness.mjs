// A/B harness: Off vs Lean vs Ultra-lean on small coding tasks.
// Usage:
//   node harness.mjs validate              # check tasks fail initially and reference solutions pass (no claude runs)
//   node harness.mjs run [--reps 2] [--conc 3] [--only t1-invoice,t2-duration] [--modes off,lean,ultra] [--rep-start 1]
//   node harness.mjs summarize
// Every claude invocation: clean env (no CLAUDE*/ANTHROPIC* vars, no API key, no --bare), claude.exe spawned directly (no shell),
// explicit model id, bypassPermissions, fresh copy of the task folder per run.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TASKS = path.join(HERE, 'tasks');
const REF = path.join(HERE, 'ref');
const HIDDEN = path.join(HERE, 'hidden');
const RUNS = process.env.AB_RUNS_DIR || path.join(HERE, 'runs');
const CLAUDE = process.env.AB_CLAUDE || 'C:/Users/moham/.local/bin/claude.exe';
const MODEL = 'claude-sonnet-5-5';
const MAX_TURNS = '40';

export const ULTRA_PROMPT =
  'You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob and Grep tools. ' +
  'Read the relevant files before editing. Make minimal, correct changes that satisfy the task, its spec and its tests. ' +
  'Always run the tests to verify before finishing and fix any failure. Do not edit tests unless asked. ' +
  'When done, reply with a brief summary of what changed.';

const LEAN_TOOLS = 'Read,Write,Edit,Bash,Glob,Grep';
const LEAN_ARGS = ['--strict-mcp-config', '--tools', LEAN_TOOLS, '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands'];
const LEAN_ENV = {
  ENABLE_TOOL_SEARCH: 'false',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
};
export const MODES = {
  off: { args: [], env: {} },
  lean: { args: LEAN_ARGS, env: LEAN_ENV },
  ultra: { args: [...LEAN_ARGS, '--system-prompt', ULTRA_PROMPT, '--setting-sources', ''], env: LEAN_ENV },
};

const PROMPTS = {
  't1-invoice':
    'The test suite in this project is failing. Run it with `node --test`, find the bugs in the code (not the tests) and fix them so that all tests pass. README.md documents the intended behaviour. Reply with a one-paragraph summary.',
  't2-duration':
    'Implement parseDuration and formatDuration in src/duration.js exactly as described in SPEC.md, so that `node --test` passes. The spec contains more edge cases than the visible tests, so follow SPEC.md carefully. Do not modify the tests. Reply with a short summary.',
  't4-cachekit':
    'The test suite in this project is failing. Run it with `node --test`, find the bugs in the code (not the tests) and fix them so that all tests pass. README.md documents the intended behaviour. Reply with a one-paragraph summary.',
  't3-shipping':
    'Follow README.md in this project: refactor src/shipping.js as described and add the dhl carrier and listCarriers(). Do not weaken or edit the existing tests; add tests for dhl in a new file if you like. `node --test` must pass at the end. Reply with a short summary.',
};
const VISIBLE = { 't1-invoice': 'invoice.test.js', 't2-duration': 'duration.test.js', 't3-shipping': 'shipping.test.js', 't4-cachekit': 'cachekit.test.js' };
const HIDDEN_FILE = { 't1-invoice': 't1-invoice.hidden.test.js', 't2-duration': 't2-duration.hidden.test.js', 't3-shipping': 't3-shipping.hidden.test.js', 't4-cachekit': 't4-cachekit.hidden.test.js' };

function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC|AI_AGENT|BAGGAGE)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

function nodeTest(cwd, files) {
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd, encoding: 'utf8', timeout: 60000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const g = (n) => Number((out.match(new RegExp('ℹ ' + n + ' (\\d+)')) || [])[1] ?? NaN);
  return { pass: g('pass'), fail: g('fail'), tests: g('tests'), ok: r.status === 0 };
}

function copyDir(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
}

// Grade a finished work dir: restore original visible test file (flag tampering), run visible + held-out tests.
function grade(task, work) {
  const origVisible = path.join(TASKS, task, 'test', VISIBLE[task]);
  const agentVisible = path.join(work, 'test', VISIBLE[task]);
  const tampered = !fs.existsSync(agentVisible) || fs.readFileSync(agentVisible, 'utf8') !== fs.readFileSync(origVisible, 'utf8');
  fs.mkdirSync(path.join(work, 'test'), { recursive: true });
  fs.copyFileSync(origVisible, agentVisible);
  const hiddenDst = path.join(work, 'test', 'zz_hidden.test.js');
  fs.copyFileSync(path.join(HIDDEN, HIDDEN_FILE[task]), hiddenDst);
  const visible = nodeTest(work, [path.join('test', VISIBLE[task])]);
  const hidden = nodeTest(work, [path.join('test', 'zz_hidden.test.js')]);
  fs.rmSync(hiddenDst);
  return {
    visible_pass: visible.ok && visible.fail === 0, visible_counts: `${visible.pass}/${visible.tests}`,
    hidden_pass: hidden.ok && hidden.fail === 0, hidden_counts: `${hidden.pass}/${hidden.tests}`,
    pass: visible.ok && hidden.ok, tests_modified_by_agent: tampered,
  };
}

function parseStream(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const events = [];
  for (const l of lines) { try { events.push(JSON.parse(l)); } catch { /* ignore */ } }
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = [...events].reverse().find((e) => e.type === 'result');
  const byId = new Map();
  const toolCalls = {};
  for (const e of events) {
    if (e.type !== 'assistant' || e.parent_tool_use_id) continue;
    const m = e.message;
    if (m?.id && m.usage) byId.set(m.id, m.usage);
    for (const c of m?.content ?? []) if (c.type === 'tool_use') toolCalls[c.name] = (toolCalls[c.name] || 0) + 1;
  }
  const reqs = [...byId.values()].map((u) => ({
    input: u.input_tokens || 0, cc: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0,
  }));
  const sum = (f) => reqs.reduce((a, r) => a + f(r), 0);
  const inputSide = sum((r) => r.input + r.cc + r.cr);
  const cacheRead = sum((r) => r.cr);
  const ru = result?.usage || {};
  const ruSum = (ru.input_tokens || 0) + (ru.cache_creation_input_tokens || 0) + (ru.cache_read_input_tokens || 0);
  return {
    model: init?.model, n_tools_init: init?.tools?.length, mcp_servers: (init?.mcp_servers || []).length,
    subtype: result?.subtype, is_error: result?.is_error, terminal_reason: result?.terminal_reason,
    turns: result?.num_turns, requests: reqs.length,
    first_request_input_side: reqs[0] ? reqs[0].input + reqs[0].cc + reqs[0].cr : null,
    input_side_tokens: inputSide, result_usage_input_side: ruSum,
    output_tokens: ru.output_tokens, cache_read_tokens: cacheRead, cache_creation_tokens: sum((r) => r.cc),
    cache_read_share: inputSide ? +(cacheRead / inputSide).toFixed(4) : null,
    duration_ms: result?.duration_ms, duration_api_ms: result?.duration_api_ms, total_cost_usd: result?.total_cost_usd,
    tool_calls: toolCalls, tool_call_count: Object.values(toolCalls).reduce((a, b) => a + b, 0),
    final_text: (result?.result || '').slice(0, 400),
  };
}

function runClaude(task, mode, rep) {
  const id = `${task}__${mode}__r${rep}`;
  const dir = path.join(RUNS, id);
  const work = path.join(dir, 'work');
  fs.mkdirSync(dir, { recursive: true });
  copyDir(path.join(TASKS, task), work);
  const rawFile = path.join(dir, 'stream.jsonl');
  const m = MODES[mode];
  const args = ['-p', PROMPTS[task], '--model', MODEL, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'bypassPermissions', '--max-turns', MAX_TURNS, '--no-session-persistence', ...m.args];
  return new Promise((resolve) => {
    const t0 = Date.now();
    const out = fs.openSync(rawFile, 'w');
    const err = fs.openSync(path.join(dir, 'stderr.txt'), 'w');
    const p = spawn(CLAUDE, args, { cwd: work, env: cleanEnv(m.env), stdio: ['ignore', out, err], windowsHide: true, shell: false });
    const timer = setTimeout(() => p.kill(), 20 * 60 * 1000);
    p.on('close', (code) => {
      clearTimeout(timer);
      fs.closeSync(out); fs.closeSync(err);
      let metrics = {};
      try { metrics = parseStream(rawFile); } catch (e) { metrics = { parse_error: String(e) }; }
      const g = grade(task, work);
      const rec = { id, task, mode, rep, exit_code: code, wall_ms: Date.now() - t0, ...metrics, ...g };
      fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
      fs.appendFileSync(path.join(RUNS, 'results.jsonl'), JSON.stringify(rec) + '\n');
      console.log(`${id} exit=${code} pass=${g.pass} (vis ${g.visible_counts}, hid ${g.hidden_counts}) req=${metrics.requests} in=${metrics.input_side_tokens} out=${metrics.output_tokens} $${metrics.total_cost_usd}`);
      resolve(rec);
    });
  });
}

async function cmdRun(argv) {
  const opt = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
  const reps = Number(opt('reps', 2));
  const repStart = Number(opt('rep-start', 1));
  const conc = Number(opt('conc', 3));
  const only = opt('only', Object.keys(PROMPTS).join(',')).split(',');
  const modes = opt('modes', 'off,lean,ultra').split(',');
  fs.mkdirSync(RUNS, { recursive: true });
  const jobs = [];
  for (let rep = repStart; rep < repStart + reps; rep++) {
    // rotate mode order per task so no mode is systematically first (cache warmth / load effects)
    only.forEach((task, ti) => {
      const rot = (ti + rep) % modes.length;
      for (let k = 0; k < modes.length; k++) jobs.push([task, modes[(k + rot) % modes.length], rep]);
    });
  }
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const j = jobs[next++]; await runClaude(...j); } };
  await Promise.all(Array.from({ length: conc }, worker));
}

function cmdValidate() {
  let ok = true;
  for (const task of Object.keys(PROMPTS)) {
    const work = path.join(RUNS, '_validate', task);
    copyDir(path.join(TASKS, task), work);
    const before = grade(task, work);
    console.log(task, 'initial: pass=', before.pass, 'visible', before.visible_counts, 'hidden', before.hidden_counts);
    if (before.pass) { console.log('  PROBLEM: task passes before any work'); ok = false; }
    fs.cpSync(path.join(REF, task, 'src'), path.join(work, 'src'), { recursive: true });
    const after = grade(task, work);
    console.log(task, 'with reference: pass=', after.pass, 'visible', after.visible_counts, 'hidden', after.hidden_counts);
    if (!after.pass) { console.log('  PROBLEM: reference fails'); ok = false; }
  }
  console.log(ok ? 'VALIDATION OK' : 'VALIDATION FAILED');
}

function cmdSummarize() {
  const file = path.join(RUNS, 'results.jsonl');
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const f = (n, d = 0) => (n == null || Number.isNaN(n) ? '-' : Number(n).toFixed(d));
  console.log('| run | pass | vis | hid | turns | req | input-side tok | out tok | cache-read % | dur s | cost $ | tools |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  rows.sort((a, b) => a.task.localeCompare(b.task) || a.mode.localeCompare(b.mode) || a.rep - b.rep);
  for (const r of rows) {
    console.log(`| ${r.id} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.visible_counts} | ${r.hidden_counts} | ${r.turns} | ${r.requests} | ${r.input_side_tokens} | ${r.output_tokens} | ${f(r.cache_read_share * 100, 1)} | ${f(r.duration_ms / 1000, 1)} | ${f(r.total_cost_usd, 4)} | ${r.n_tools_init} |`);
  }
  console.log('\nBy mode (mean over runs):');
  console.log('| mode | runs | pass | hidden-pass | mean turns | mean req | mean input-side | mean first-req | mean out | mean cache-read % | mean dur s | mean cost $ |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const mode of ['off', 'lean', 'ultra']) {
    const rs = rows.filter((r) => r.mode === mode);
    if (!rs.length) continue;
    const mean = (k) => rs.reduce((a, r) => a + (r[k] ?? 0), 0) / rs.length;
    console.log(`| ${mode} | ${rs.length} | ${rs.filter((r) => r.pass).length}/${rs.length} | ${rs.filter((r) => r.hidden_pass).length}/${rs.length} | ${f(mean('turns'), 1)} | ${f(mean('requests'), 1)} | ${f(mean('input_side_tokens'))} | ${f(mean('first_request_input_side'))} | ${f(mean('output_tokens'))} | ${f(mean('cache_read_share') * 100, 1)} | ${f(mean('duration_ms') / 1000, 1)} | ${f(mean('total_cost_usd'), 4)} |`);
  }
}

const cmd = process.argv[2];
if (cmd === 'validate') cmdValidate();
else if (cmd === 'run') await cmdRun(process.argv.slice(3));
else if (cmd === 'summarize') cmdSummarize();
else if (process.argv[1] === fileURLToPath(import.meta.url)) console.log('usage: node harness.mjs validate|run|summarize');
