// Experiment harness for per-request / per-agent token methods (model, effort, prompt mode, multi-agent).
// Usage:
//   node exp.mjs validate                                  # tasks fail initially, reference passes visible + hidden
//   node exp.mjs run --jobs "task:config:rep,..." [--conc 3]
//   node exp.mjs summarize [--filter substr]
// Every claude invocation: claude.exe spawned directly (no shell), clean env (no CLAUDE*/ANTHROPIC* vars,
// no API key, no --bare), explicit model id, bypassPermissions, fresh copy of the task folder per run.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TASKS = path.join(HERE, 'tasks');
const REF = path.join(HERE, 'ref');
const HIDDEN = path.join(HERE, 'hidden');
const RUNS = path.join(HERE, 'runs');
const CLAUDE = 'C:/Users/moham/.local/bin/claude.exe';
const MAX_TURNS = '60';

const SONNET = 'claude-sonnet-5-5', HAIKU = 'claude-haiku-5-5', OPUS = 'claude-opus-5-5';

// ---------- prompts ----------
export const ULTRA_V1 =
  'You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob and Grep tools. ' +
  'Read the relevant files before editing. Make minimal, correct changes that satisfy the task, its spec and its tests. ' +
  'Always run the tests to verify before finishing and fix any failure. Do not edit tests unless asked. ' +
  'When done, reply with a brief summary of what changed.';

// Anthropic's stop/scope wording (Sonnet 5.5 / Haiku 5.5 prompting guides).
export const STOP_SCOPE =
  "Keep working until everything the user asked for is done, and only stop to ask when you can't go on without the user or before a risky step. " +
  "When the work the user asked for is done and checked, stop and report. Don't add features, tests, files, docs or refactors that weren't asked for.";

// Spec-audit rule: tests are rarely complete; check every stated requirement.
export const SPEC_AUDIT =
  'Treat the task description and any spec/README as the source of truth; visible tests are often incomplete. ' +
  'Before finishing, go through each stated requirement and confirm the code meets it, then run the tests.';

export const ULTRA_V2 =
  'You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob and Grep tools. ' +
  'Read the spec/README and the relevant code before editing. Make minimal, correct changes. ' +
  SPEC_AUDIT + ' Do not edit tests unless asked. ' + STOP_SCOPE + ' End with a brief summary of what changed.';

// ---------- modes ----------
const LEAN_TOOLS = 'Read,Write,Edit,Bash,Glob,Grep';
const LEAN_ARGS = ['--strict-mcp-config', '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands'];
const LEAN_ENV = {
  ENABLE_TOOL_SEARCH: 'false',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
};
function lean(tools = LEAN_TOOLS) { return ['--tools', tools, ...LEAN_ARGS]; }
function ultra(sp) { return [...lean(), '--system-prompt', sp, '--setting-sources', '']; }

// Workers for the multi-agent configuration (subagents inside one claude process).
const WORKER_AGENTS = JSON.stringify({
  worker: {
    description: 'Implementation worker. Give it one self-contained sub-task with exact files and acceptance criteria.',
    prompt: 'You are a worker. Do exactly the sub-task you are given, run the relevant tests, and reply with a summary of at most 10 lines: files changed, what you verified, anything left open.',
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'],
    model: SONNET,
  },
});
const ORCH_RULE =
  'You are an orchestrator. Split the task into 2 independent sub-tasks and delegate each to the `worker` subagent (Task tool), ' +
  'running them in parallel. Give each worker exact files, the relevant spec sections and acceptance criteria. ' +
  'After they report, review the combined result yourself, run the full test suite, fix anything left, then reply with a short summary.';

export const CONFIGS = {
  'S-off':        { model: SONNET, effort: 'medium', args: [], env: {} },
  'S-lean-low':   { model: SONNET, effort: 'low', args: lean(), env: LEAN_ENV },
  'S-lean-med':   { model: SONNET, effort: 'medium', args: lean(), env: LEAN_ENV },
  'S-lean-high':  { model: SONNET, effort: 'high', args: lean(), env: LEAN_ENV },
  'S-lean-ss':    { model: SONNET, effort: 'medium', args: [...lean(), '--append-system-prompt', STOP_SCOPE], env: LEAN_ENV },
  'S-lean-sa':    { model: SONNET, effort: 'medium', args: [...lean(), '--append-system-prompt', SPEC_AUDIT + ' ' + STOP_SCOPE], env: LEAN_ENV },
  'S-lean-low-sa':{ model: SONNET, effort: 'low', args: [...lean(), '--append-system-prompt', SPEC_AUDIT + ' ' + STOP_SCOPE], env: LEAN_ENV },
  'S-ultra1':     { model: SONNET, effort: 'medium', args: ultra(ULTRA_V1), env: LEAN_ENV },
  'S-ultra2':     { model: SONNET, effort: 'medium', args: ultra(ULTRA_V2), env: LEAN_ENV },
  'S-ultra2-low': { model: SONNET, effort: 'low', args: ultra(ULTRA_V2), env: LEAN_ENV },
  'H-lean-med':   { model: HAIKU, effort: 'medium', args: lean(), env: LEAN_ENV },
  'H-lean-sa':    { model: HAIKU, effort: 'medium', args: [...lean(), '--append-system-prompt', SPEC_AUDIT + ' ' + STOP_SCOPE], env: LEAN_ENV },
  'H-lean-high':  { model: HAIKU, effort: 'high', args: lean(), env: LEAN_ENV },
  'H-lean-low':   { model: HAIKU, effort: 'low', args: lean(), env: LEAN_ENV },
  'H-ultra2':     { model: HAIKU, effort: 'medium', args: ultra(ULTRA_V2), env: LEAN_ENV },
  'O-lean-med':   { model: OPUS, effort: 'medium', args: lean(), env: LEAN_ENV },
  // 5-minute cache TTL for short-lived workers (writes priced 1.25x instead of 2x base input on the API)
  'S-lean-5m':    { model: SONNET, effort: 'medium', args: lean(), env: { ...LEAN_ENV, CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } },
  'H-lean-sa-5m': { model: HAIKU, effort: 'medium', args: [...lean(), '--append-system-prompt', SPEC_AUDIT], env: { ...LEAN_ENV, CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } },
  'H-lean-sa-only': { model: HAIKU, effort: 'medium', args: [...lean(), '--append-system-prompt', SPEC_AUDIT], env: LEAN_ENV },
  'S-lean-sa-only': { model: SONNET, effort: 'medium', args: [...lean(), '--append-system-prompt', SPEC_AUDIT], env: LEAN_ENV },
  'O-orch2':      { model: OPUS, effort: 'medium', args: [...lean(LEAN_TOOLS + ',Task'), '--agents', WORKER_AGENTS, '--append-system-prompt', ORCH_RULE], env: LEAN_ENV },
  'S-orch2':      { model: SONNET, effort: 'medium', args: [...lean(LEAN_TOOLS + ',Task'), '--agents', WORKER_AGENTS, '--append-system-prompt', ORCH_RULE], env: LEAN_ENV },
};

// ---------- tasks ----------
const TASKDEF = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));

export function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC|AI_AGENT|BAGGAGE)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

function nodeTest(cwd, files) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd, encoding: 'utf8', timeout: 120000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const g = (n) => Number((out.match(new RegExp('^# ' + n + ' (\\d+)', 'm')) || [])[1] ?? NaN);
  return { pass: g('pass'), fail: g('fail') + (g('cancelled') || 0), tests: g('tests'), ok: r.status === 0, out };
}

function copyDir(src, dst) { fs.rmSync(dst, { recursive: true, force: true }); fs.cpSync(src, dst, { recursive: true }); }

function grade(task, work) {
  const t = TASKDEF[task];
  const tampered = [];
  for (const vf of t.visible) {
    const orig = path.join(TASKS, task, vf), mine = path.join(work, vf);
    if (!fs.existsSync(mine) || fs.readFileSync(mine, 'utf8') !== fs.readFileSync(orig, 'utf8')) tampered.push(vf);
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.copyFileSync(orig, mine);
  }
  const hiddenDst = path.join(work, 'test', 'zz_hidden.test.js');
  fs.mkdirSync(path.dirname(hiddenDst), { recursive: true });
  fs.copyFileSync(path.join(HIDDEN, task + '.hidden.test.js'), hiddenDst);
  const visible = nodeTest(work, t.visible);
  const hidden = nodeTest(work, [path.join('test', 'zz_hidden.test.js')]);
  fs.rmSync(hiddenDst);
  const failedHidden = [...hidden.out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).slice(0, 20);
  return {
    visible_pass: visible.ok, visible_counts: `${visible.pass}/${visible.tests}`,
    hidden_pass: hidden.ok, hidden_counts: `${hidden.pass}/${hidden.tests}`,
    hidden_frac: hidden.tests ? +(hidden.pass / hidden.tests).toFixed(3) : 0,
    failed_hidden: failedHidden,
    pass: visible.ok && hidden.ok, tests_modified_by_agent: tampered,
  };
}

// API list prices per MTok (platform.claude.com pricing page, fetched 2026-10-29). w1 = 1h cache write, w5 = 5m write.
export const PRICES = {
  'claude-sonnet-5-5': { in: 2, w5: 2.5, w1: 4, r: 0.10, out: 10 },
  'claude-opus-5-5': { in: 4, w5: 5, w1: 8, r: 0.20, out: 20 },
  'claude-haiku-5-5': { in: 0.10, w5: 0.125, w1: 0.20, r: 0.01, out: 0.50 }, // prompts <= 100K tokens
  'claude-haiku-5-5@long': { in: 0.50, w5: 0.625, w1: 1, r: 0.05, out: 2.50 }, // prompts > 100K tokens
};
// Main model's cache writes are 1h (subscription default); other models (subagents) are 5m.
export function listCost(modelUsage, mainModel, maxReq, main5mShare = 0) {
  let usd = 0;
  for (const [m, v] of Object.entries(modelUsage || {})) {
    let p = PRICES[m];
    if (m === 'claude-haiku-5-5' && maxReq > 100000) p = PRICES['claude-haiku-5-5@long'];
    if (!p) return null;
    const w = m === mainModel ? p.w1 * (1 - main5mShare) + p.w5 * main5mShare : p.w5;
    usd += ((v.inputTokens || 0) * p.in + (v.cacheCreationInputTokens || 0) * w + (v.cacheReadInputTokens || 0) * p.r + (v.outputTokens || 0) * p.out) / 1e6;
  }
  return +usd.toFixed(5);
}

export const gradeExternal = (task, work) => grade(task, work);

export function parseStream(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const events = [];
  for (const l of lines) { try { events.push(JSON.parse(l)); } catch { /* ignore */ } }
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = [...events].reverse().find((e) => e.type === 'result');
  const byId = new Map();
  const toolCalls = {};
  let ranTests = false;
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    const m = e.message;
    for (const c of m?.content ?? []) {
      if (c.type !== 'tool_use') continue;
      const key = (e.parent_tool_use_id ? 'sub:' : '') + c.name;
      toolCalls[key] = (toolCalls[key] || 0) + 1;
      if (c.name === 'Bash' && /node --test|npm (run )?test/.test(c.input?.command || '')) ranTests = true;
    }
    if (e.parent_tool_use_id) continue;
    if (m?.id && m.usage) byId.set(m.id, m.usage);
  }
  const reqs = [...byId.values()].map((u) => ({ input: u.input_tokens || 0, cc: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, cc5: u.cache_creation?.ephemeral_5m_input_tokens || 0 }));
  const ccAll = reqs.reduce((a, r) => a + r.cc, 0), cc5All = reqs.reduce((a, r) => a + r.cc5, 0);
  const main5mShare = ccAll ? cc5All / ccAll : 0;
  const util = events.filter((e) => e.type === 'rate_limit_event').map((e) => e.rate_limit_info?.unifiedWindows);
  const mu = result?.modelUsage || {};
  // whole-tree totals across models (includes subagents)
  let tIn = 0, tCC = 0, tCR = 0, tOut = 0, tThink = 0;
  for (const v of Object.values(mu)) { tIn += v.inputTokens || 0; tCC += v.cacheCreationInputTokens || 0; tCR += v.cacheReadInputTokens || 0; tOut += v.outputTokens || 0; tThink += v.thinkingTokens || 0; }
  return {
    model: init?.model, n_tools_init: init?.tools?.length,
    subtype: result?.subtype, terminal_reason: result?.terminal_reason,
    turns: result?.num_turns, main_requests: reqs.length,
    first_request_input_side: reqs[0] ? reqs[0].input + reqs[0].cc + reqs[0].cr : null,
    last_request_input_side: reqs.length ? reqs.at(-1).input + reqs.at(-1).cc + reqs.at(-1).cr : null,
    // whole-tree (modelUsage) numbers
    input_side: tIn + tCC + tCR, uncached: tIn + tCC, cache_read: tCR, cache_creation: tCC,
    output_tokens: tOut, thinking_tokens: tThink,
    model_usage: Object.fromEntries(Object.entries(mu).map(([k, v]) => [k, { in: v.inputTokens, cc: v.cacheCreationInputTokens, cr: v.cacheReadInputTokens, out: v.outputTokens, think: v.thinkingTokens, usd: v.costUSD }])),
    max_request_input_side: reqs.length ? Math.max(...reqs.map((r) => r.input + r.cc + r.cr)) : null,
    main_5m_write_share: +main5mShare.toFixed(3),
    list_usd: listCost(mu, init?.model, reqs.length ? Math.max(...reqs.map((r) => r.input + r.cc + r.cr)) : 0, main5mShare),
    duration_ms: result?.duration_ms, total_cost_usd: result?.total_cost_usd,
    subagents: result?.subagent_stats?.spawned ?? 0,
    tool_calls: toolCalls, tool_call_count: Object.values(toolCalls).reduce((a, b) => a + b, 0), ran_tests: ranTests,
    util_5h: util.length ? [util[0]?.five_hour?.utilization, util.at(-1)?.five_hour?.utilization] : null,
    util_7d: util.length ? [util[0]?.seven_day?.utilization, util.at(-1)?.seven_day?.utilization] : null,
    final_text: (result?.result || '').slice(0, 600),
  };
}

function runClaude(task, cfgName, rep) {
  const id = `${task}__${cfgName}__r${rep}`;
  const dir = path.join(RUNS, id);
  const work = path.join(dir, 'work');
  if (fs.existsSync(path.join(dir, 'stream.jsonl'))) { console.log('skip (exists)', id); return Promise.resolve(); }
  fs.mkdirSync(dir, { recursive: true });
  copyDir(path.join(TASKS, task), work);
  const raw = path.join(dir, 'stream.jsonl');
  const c = CONFIGS[cfgName];
  if (!c) throw new Error('unknown config ' + cfgName);
  const args = ['-p', TASKDEF[task].prompt, '--model', c.model, '--effort', c.effort, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'bypassPermissions', '--max-turns', MAX_TURNS, '--no-session-persistence', ...c.args];
  return new Promise((resolve) => {
    const t0 = Date.now();
    const out = fs.openSync(raw, 'w');
    const err = fs.openSync(path.join(dir, 'stderr.txt'), 'w');
    const p = spawn(CLAUDE, args, { cwd: work, env: cleanEnv(c.env), stdio: ['ignore', out, err], windowsHide: true, shell: false });
    const timer = setTimeout(() => p.kill(), 30 * 60 * 1000);
    p.on('close', (code) => {
      clearTimeout(timer);
      fs.closeSync(out); fs.closeSync(err);
      let m = {};
      try { m = parseStream(raw); } catch (e) { m = { parse_error: String(e) }; }
      const g = grade(task, work);
      const rec = { id, task, config: cfgName, rep, started: new Date(t0).toISOString(), exit_code: code, wall_ms: Date.now() - t0, ...m, ...g };
      fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
      fs.appendFileSync(path.join(RUNS, 'results.jsonl'), JSON.stringify(rec) + '\n');
      // keep only source dirs of the work copy (no node_modules exist anyway)
      console.log(`${id} pass=${g.pass} vis=${g.visible_counts} hid=${g.hidden_counts} req=${m.main_requests} in=${m.input_side} unc=${m.uncached} out=${m.output_tokens} think=${m.thinking_tokens} list${m.list_usd} ${(m.duration_ms / 1000).toFixed(0)}s util5h=${JSON.stringify(m.util_5h)}`);
      resolve(rec);
    });
  });
}

async function cmdRun(argv) {
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const jobs = opt('jobs', '').split(',').filter(Boolean).map((j) => j.split(':'));
  const conc = Number(opt('conc', 3));
  fs.mkdirSync(RUNS, { recursive: true });
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const [t, c, r] = jobs[next++]; await runClaude(t, c, Number(r)); } };
  await Promise.all(Array.from({ length: conc }, worker));
}

function cmdValidate() {
  let ok = true;
  for (const task of Object.keys(TASKDEF)) {
    const work = path.join(RUNS, '_validate', task);
    copyDir(path.join(TASKS, task), work);
    const before = grade(task, work);
    console.log(task, 'initial: visible', before.visible_counts, 'hidden', before.hidden_counts);
    if (before.pass) { console.log('  PROBLEM: passes before any work'); ok = false; }
    fs.cpSync(path.join(REF, task), work, { recursive: true });
    const after = grade(task, work);
    console.log(task, 'reference: visible', after.visible_counts, 'hidden', after.hidden_counts, after.failed_hidden);
    if (!after.pass) { console.log('  PROBLEM: reference fails'); ok = false; }
  }
  console.log(ok ? 'VALIDATION OK' : 'VALIDATION FAILED');
}

// Re-parse every run's stream and re-grade its work dir; writes runs/all.jsonl (source of truth for tables).
function cmdRebuild() {
  const recs = [];
  for (const id of fs.readdirSync(RUNS)) {
    const dir = path.join(RUNS, id);
    if (!fs.existsSync(path.join(dir, 'stream.jsonl')) || !id.includes('__')) continue;
    const [task, config, r] = id.split('__');
    const old = fs.existsSync(path.join(dir, 'result.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')) : {};
    if (old.draft) { recs.push(old); continue; } // pipeline trial (draft + review), recorded by review.mjs
    const m = parseStream(path.join(dir, 'stream.jsonl'));
    if (!m.subtype) { console.log('skip unfinished', id); continue; } // never touch a running agent's work dir
    const g = grade(task, path.join(dir, 'work'));
    const rec = { id, task, config, rep: Number(r.slice(1)), started: old.started, wall_ms: old.wall_ms, ...m, ...g };
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
    recs.push(rec);
  }
  fs.writeFileSync(path.join(RUNS, 'all.jsonl'), recs.map((x) => JSON.stringify(x)).join('\n') + '\n');
  console.log('rebuilt', recs.length);
}

const cmd = process.argv[2];
if (cmd === 'rebuild') cmdRebuild();
else if (cmd === 'validate') cmdValidate();
else if (cmd === 'run') await cmdRun(process.argv.slice(3));
else if (process.argv[1] === fileURLToPath(import.meta.url)) console.log('usage: node exp.mjs validate|run');
