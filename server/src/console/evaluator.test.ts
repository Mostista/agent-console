import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, FAKE_CLAUDE, type TestRuntime } from '../../test/helpers.js';
import {
  EVALUATOR_MAX_FILES,
  boardLines,
  buildEvaluatorLaunch,
  buildEvaluatorPrompt,
  evaluatorRefusal,
  listWorkFiles,
  parseCliResult,
  parseEvaluatorVerdict,
  runEvaluator,
} from './evaluator.js';

describe('parseEvaluatorVerdict', () => {
  it('takes the first JSON block with a verdict, even inside prose and code fences', () => {
    const text = 'Sure.\n```json\n{"verdict":"fail","misses":[{"requirement":"search","evidence":"app.js:10 has no handler { }"},{"requirement":"reload","evidence":""}]}\n```\nbye {"verdict":"pass"}';
    expect(parseEvaluatorVerdict(text)).toEqual({
      verdict: 'fail',
      misses: [
        { requirement: 'search', evidence: 'app.js:10 has no handler { }' },
        { requirement: 'reload', evidence: '' },
      ],
    });
  });

  it('skips a block without a verdict, lower-cases the verdict, and accepts string misses', () => {
    expect(parseEvaluatorVerdict('{"note":1} {"verdict":"PASS","misses":[]}')).toEqual({ verdict: 'pass', misses: [] });
    expect(parseEvaluatorVerdict('{"verdict":"fail","misses":["no search box"]}')).toEqual({ verdict: 'fail', misses: [{ requirement: 'no search box', evidence: '' }] });
    expect(parseEvaluatorVerdict('{"verdict":"unknown"}')).toEqual({ verdict: 'unknown', misses: [] });
  });

  it('returns null when there is no verdict', () => {
    expect(parseEvaluatorVerdict('all good')).toBeNull();
    expect(parseEvaluatorVerdict('{"verdict":"maybe"}')).toBeNull();
    expect(parseEvaluatorVerdict('{"verdict": "pass"')).toBeNull();
    expect(parseEvaluatorVerdict('')).toBeNull();
  });
});

describe('evaluatorRefusal', () => {
  it('uses the guard prefix, counts the misses and names requirement and evidence', () => {
    const one = evaluatorRefusal([{ requirement: 'search filters cards', evidence: 'no handler' }]);
    expect(one.startsWith('error: you cannot finish yet: evaluator found 1 miss: search filters cards: no handler')).toBe(true);
    const two = evaluatorRefusal([{ requirement: 'a', evidence: 'x' }, { requirement: 'b', evidence: '' }]);
    expect(two).toContain('evaluator found 2 misses: a: x | b.');
    expect(two).toContain('the next finish is not checked');
  });

  it('shows at most six misses', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ requirement: `r${i}`, evidence: 'e' }));
    expect(evaluatorRefusal(many)).toContain('(+2 more)');
  });
});

describe('prompt and files', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-files-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('lists names and sizes breadth first, skipping node_modules, dot folders and the check helper, at most 60', () => {
    fs.writeFileSync(path.join(dir, 'index.html'), 'abc');
    fs.writeFileSync(path.join(dir, 'console-check.mjs'), 'x');
    fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'i.js'), '1');
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), '1');
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), '12345');
    expect(listWorkFiles(dir)).toEqual([
      { path: 'index.html', bytes: 3 },
      { path: 'src/app.js', bytes: 5 },
    ]);
    for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}.txt`), '');
    expect(listWorkFiles(dir)).toHaveLength(EVALUATOR_MAX_FILES);
    expect(listWorkFiles(path.join(dir, 'missing'))).toEqual([]);
  });

  it('builds a prompt from the request, board, decisions, outcome, files and gate output, and asks for JSON only', () => {
    const prompt = buildEvaluatorPrompt({
      request: 'Build a kanban board with search.',
      board: { items: [{ id: 'b1', title: 'Board UI', status: 'done', owner: 'ui' }, { id: 'b2', title: 'Search', status: 'todo', closedAtFinish: true }], next: 3 },
      decisions: ['Used localStorage'],
      outcome: 'Built it.',
      files: [{ path: 'index.html', bytes: 120 }],
      gateOutput: 'gate: node check.mjs exit 0',
    });
    expect(prompt).toContain('Build a kanban board with search.');
    expect(prompt).toContain('- b1 [done] Board UI (ui)');
    expect(prompt).toContain('- b2 [todo] Search (closed at finish)');
    expect(prompt).toContain('- Used localStorage');
    expect(prompt).toContain('The outcome it reported: Built it.');
    expect(prompt).toContain('index.html (120 B)');
    expect(prompt).toContain('Last gate output: gate: node check.mjs exit 0');
    expect(prompt).toContain('{"verdict":"pass"|"fail"|"unknown","misses":[{"requirement":"...","evidence":"..."}]}');
    expect(prompt).toContain('ONLY');
    expect(boardLines(null)).toBe('(no board)');
    expect(buildEvaluatorPrompt({ request: '', board: null, decisions: [], outcome: '', files: [], gateOutput: null })).toContain('Last gate output: (no gate ran)');
  });
});

describe('the evaluator process', () => {
  it('has the documented argv, no MCP config, no API key and the lean env', () => {
    const l = buildEvaluatorLaunch({
      exe: 'C:/bin/claude.exe',
      cwd: 'C:/work',
      baseEnv: { PATH: 'C:/bin', ANTHROPIC_API_KEY: 'sk-x', CLAUDE_CODE_FOO: '1', claude_lower: '2', HOME: 'h' },
    });
    expect(l.file).toBe('C:/bin/claude.exe');
    expect(l.cwd).toBe('C:/work');
    expect(l.args).toEqual([
      '-p',
      '--output-format', 'json',
      '--model', 'claude-sonnet-5-5',
      '--tools', 'Read,Glob,Grep,Bash',
      '--allowedTools', 'Read,Glob,Grep,Bash',
      '--permission-mode', 'dontAsk',
      '--max-turns', '12',
      '--strict-mcp-config',
      '--no-session-persistence',
    ]);
    expect(l.args).not.toContain('--mcp-config');
    expect(l.args).not.toContain('--bare');
    expect(l.env.PATH).toBe('C:/bin');
    expect(l.env.HOME).toBe('h');
    expect(Object.keys(l.env).filter((k) => /^(claude|anthropic)/i.test(k) && k !== 'CLAUDE_CODE_DISABLE_CLAUDE_MDS' && k !== 'CLAUDE_CODE_DISABLE_AUTO_MEMORY' && k !== 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS')).toEqual([]);
    expect(l.env.ENABLE_TOOL_SEARCH).toBe('false');
    expect(l.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1');
  });

  it('parses the CLI result object or the last result of an event array', () => {
    expect(parseCliResult('{"type":"result","result":"hi","total_cost_usd":0.5}')).toEqual({ text: 'hi', costUsd: 0.5, isError: false });
    expect(parseCliResult('[{"type":"system"},{"type":"result","result":"x","is_error":true}]')).toEqual({ text: 'x', costUsd: 0, isError: true });
    expect(parseCliResult('not json')).toBeNull();
    expect(parseCliResult('{"type":"system"}')).toBeNull();
  });

  it('runs the fake CLI: pass, fail with misses, garbage, error, a missing exe and a timeout', async () => {
    const opts = { exe: process.execPath, exePrefixArgs: [FAKE_CLAUDE], cwd: os.tmpdir() };
    const pass = await runEvaluator('check this', opts);
    expect(pass).toMatchObject({ verdict: 'pass', misses: [], status: 'ok', costUsd: 0.0421 });
    const fail = await runEvaluator('EVAL_FAIL', opts);
    expect(fail.verdict).toBe('fail');
    expect(fail.misses.map((m) => m.requirement)).toEqual(['search box filters cards', 'data survives reload']);
    expect(await runEvaluator('EVAL_GARBAGE', opts)).toMatchObject({ verdict: 'unknown', status: 'parse', costUsd: 0.0421 });
    expect(await runEvaluator('EVAL_ERROR', opts)).toMatchObject({ verdict: 'unknown', status: 'error' });
    expect(await runEvaluator('x', { ...opts, exe: path.join(os.tmpdir(), 'no-such-claude.exe'), exePrefixArgs: [] })).toMatchObject({ verdict: 'unknown', status: 'error' });
    expect(await runEvaluator('EVAL_HANG', { ...opts, timeoutMs: 300 })).toMatchObject({ verdict: 'unknown', status: 'timeout' });
  }, 20_000); // six node processes started one after another plus a taskkill: well over the 5 s default on a busy machine
});

// ---- through the service and the real manager (the fake CLI also stands in for the evaluator) ----

const runtimes: TestRuntime[] = [];
let logFile: string;
beforeEach(() => {
  logFile = path.join(os.tmpdir(), `fake-eval-${Math.random().toString(16).slice(2)}.log`);
  process.env.FAKE_EVAL_LOG = logFile;
});
afterEach(async () => {
  delete process.env.FAKE_EVAL_LOG;
  fs.rmSync(logFile, { force: true });
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

async function setup(evaluator: 'off' | 'firstFinish', request: string) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, evaluator });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const folder = path.join(rt.dataDir, 'work');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'index.html'), '<title>x</title>');
  rt.manager.setCwd(boss, folder);
  rt.manager.sendMessage(boss, request);
  await until(() => rt.manager.transcript(boss, 0, 100).items.some((i) => i.kind === 'user_message' && i.text === request));
  return { rt, svc: rt.console, boss, folder };
}
const calls = (): Array<{ argv: string[]; cwd: string; envKeys: string[]; prompt: string }> =>
  fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const OK = /ok: you are finished/;

describe('evaluator = firstFinish', () => {
  it('fail: refuses the first finish with the misses, accepts the second without a new evaluation', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test-never-passed-on';
    const { rt, svc, boss, folder } = await setup('firstFinish', 'EVAL_FAIL build a kanban board with search');
    svc.board(boss, { add: ['Board UI', 'Search box'] });
    const first = await svc.finish(boss, { outcome: 'Built it.', decisions: ['Used localStorage'] });
    expect(first).toMatch(/^error: you cannot finish yet: evaluator found 2 misses: search box filters cards: app\.js has no input handler \| data survives reload: no localStorage call\./);
    expect(rt.manager.getAgent(boss).finished).toBeNull();
    expect(rt.manager.getAgent(boss).status.board!.items.every((i) => i.status === 'todo')).toBe(true); // a refusal changes nothing
    expect(await svc.finish(boss, { outcome: 'Built it, fixed.' })).toMatch(OK);
    expect(calls()).toHaveLength(1);

    const [call] = calls();
    expect(call!.argv).toEqual(expect.arrayContaining(['-p', '--model', 'claude-sonnet-5-5', '--tools', 'Read,Glob,Grep,Bash', '--max-turns', '12', '--output-format', 'json']));
    expect(call!.argv).not.toContain('--mcp-config');
    expect(fs.realpathSync(call!.cwd)).toBe(fs.realpathSync(folder));
    expect(call!.envKeys).not.toContain('ANTHROPIC_API_KEY');
    expect(call!.envKeys.filter((k) => /^(claude|anthropic)/i.test(k) && !/^CLAUDE_CODE_(DISABLE_CLAUDE_MDS|DISABLE_AUTO_MEMORY|DISABLE_GIT_INSTRUCTIONS|AUTO_COMPACT_WINDOW)$/.test(k))).toEqual([]);
    expect(call!.prompt).toContain('EVAL_FAIL build a kanban board with search');
    expect(call!.prompt).toContain('- b2 [todo] Search box');
    expect(call!.prompt).toContain('- Used localStorage');
    expect(call!.prompt).toContain('index.html (16 B)');
    delete process.env.ANTHROPIC_API_KEY;

    // What the harness reads: memory, evaluator.json under the agent's data dir, and a timeline line.
    expect(rt.manager.evaluatorResult(boss)).toMatchObject({ verdict: 'fail', status: 'ok', costUsd: 0.0421 });
    const saved = JSON.parse(fs.readFileSync(path.join(rt.dataDir, 'agents', boss, 'evaluator.json'), 'utf8'));
    expect(saved).toMatchObject({ verdict: 'fail', costUsd: 0.0421 });
    expect(saved.misses).toHaveLength(2);
    expect(rt.manager.timeline(boss, 20).some((e) => /^Evaluator: fail, 2 misses, \$0\.042, \d+s$/.test(e.text))).toBe(true);
  });

  it('pass: the finish is accepted and nothing is appended', async () => {
    const { rt, svc, boss } = await setup('firstFinish', 'build a thing');
    const reply = await svc.finish(boss, { outcome: 'Done.' });
    expect(reply).toBe('ok: you are finished. Reply with one short closing line.');
    expect(rt.manager.evaluatorResult(boss)).toMatchObject({ verdict: 'pass', misses: [] });
    expect(calls()).toHaveLength(1);
  });

  it('a verdict with no parsable answer or an error is accepted', async () => {
    for (const trigger of ['EVAL_GARBAGE', 'EVAL_ERROR']) {
      const { rt, svc, boss } = await setup('firstFinish', `${trigger} build a thing`);
      expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(OK);
      expect(rt.manager.evaluatorResult(boss)).toMatchObject({ verdict: 'unknown' });
    }
  });

  it('timeout: the finish is accepted', async () => {
    const { rt, svc, boss } = await setup('firstFinish', 'EVAL_HANG build a thing');
    (rt.manager as unknown as { opts: { evaluatorTimeoutMs: number } }).opts.evaluatorTimeoutMs = 400;
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(OK);
    expect(rt.manager.evaluatorResult(boss)).toMatchObject({ verdict: 'unknown', status: 'timeout' });
    // The finish now returns only after the hung evaluator has exited (so cleanup can delete the folder it ran in): setup, the 400 ms
    // timeout and a taskkill, about 1 s when idle but several seconds on a loaded machine, hence a budget above the 5 s default.
  }, 30_000);

  it('a finish refused by another guard does not count as the first finish', async () => {
    const { rt, svc, boss } = await setup('firstFinish', 'EVAL_FAIL build a thing');
    svc.spawn(boss, { name: 'hang', task: 'hang' });
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(/^error: you cannot finish yet: 1 subagent is still running/);
    expect(calls()).toHaveLength(0);
    await rt.manager.stop(rt.manager.listAgents().find((a) => a.config.name === 'hang')!.config.id);
    await until(() => rt.manager.runningSubagents(boss).length === 0);
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(/^error: you cannot finish yet: evaluator found 2 misses/);
  });

  it('runs after a green gate and hands the evaluator the gate output', async () => {
    const { rt, svc, boss } = await setup('firstFinish', 'EVAL_FAIL build a thing');
    rt.manager.updateSettings({ gate: 'report+finish', gateCommand: 'node -e "process.exit(0)"' });
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(/^error: you cannot finish yet: evaluator found/);
    expect(calls()[0]!.prompt).toContain('Last gate output: gate: node -e "process.exit(0)" exit 0');
    rt.manager.updateSettings({ gateCommand: 'node -e "process.exit(3)"' });
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(/^error: you cannot finish yet: gate: node -e "process\.exit\(3\)" exit 3/);
    expect(calls()).toHaveLength(1); // the red gate refused before any evaluation
  });
});

describe('evaluator = off', () => {
  it('never spawns the evaluator', async () => {
    const { svc, boss } = await setup('off', 'EVAL_FAIL build a thing');
    expect(await svc.finish(boss, { outcome: 'Done.' })).toMatch(OK);
    expect(calls()).toHaveLength(0);
  });
});
