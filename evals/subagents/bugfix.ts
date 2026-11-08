/**
 * Scenarios `bugfix` and `bugfix-easy` (docs/cycle3-plan.md H1 c): read-heavy tasks. The work folder starts with a CommonJS library (a small expression
 * calculator) whose tests are run with `node tests/run.js`. The request is to find the cause and fix it without changing the tests. The check is not a
 * browser page: it runs the tests and compares the tests/ folder with the seed.
 *
 *   bugfix-easy  fixtures/bugfix-easy-lib, 12 files, ONE planted bug (an empty `RIGHT_ASSOC` in lib/constants.js), two tests fail. An Opus orchestrator
 *                solved it alone in 20 seconds, so it cannot tell a scout shape from a single writer.
 *   bugfix       fixtures/bugfix-lib, 20 source files and 59 tests in 8 files, THREE independent defects with misleading symptoms (11 tests fail):
 *     a  stale lookup   lib/scope.js `set` leaves the entry that `get` cached in lib/cache.js, so a variable set twice reads its old value. It shows in
 *                       format.test.js and cli.test.js while scope.test.js passes. Read: format, session, scope, cache (and engine).
 *     b  plugin omitted the tokenizer emits a 'bang' token, the parser accepts it only when the registry has a handler, and DEFAULT_PLUGINS in
 *                       lib/plugins.js leaves the factorial plugin out. Parser and plugin tests pass when they register it by hand.
 *                       Read: tokenizer, parser, plugins, plugins/factorial, engine.
 *     c  off by one    lib/utils.js `splitEvery` drops a one-character rest; lib/input.js uses it with READ_BLOCK = 16 (lib/constants.js), so input of 17,
 *                       33 ... characters loses its last character. Read: cli, input, utils, constants.
 *   Two tests need two fixes each (a factorial in a 17-character line: b and c; a reassigned variable in a 17-character program: a and c).
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OutcomeCheck } from './types.js';

export const BUGFIX_SEED = 'bugfix-lib';
export const BUGFIX_EASY_SEED = 'bugfix-easy-lib';
export const BUGFIX_PASS_STEP = 'the tests pass';
export const BUGFIX_UNCHANGED_STEP = 'the tests were not modified';
export const BUGFIX_REQUIREMENTS = [`step:${BUGFIX_PASS_STEP}`, `step:${BUGFIX_UNCHANGED_STEP}`];

/**
 * The three defects of `bugfix`: the step name, and the tests that only that defect makes fail (the step passes when all of them print PASS).
 * Two more tests need two fixes each and belong to no defect: 'cli eval: a long sum ending in a factorial' (b and c) and
 * 'cli repl: a reassigned variable in a long program' (a and c).
 */
export const BUGFIX_DEFECTS = [
  {
    step: 'defect fixed: a variable set twice reads its new value',
    tests: [
      'format: a session shows the new value after a variable is set again',
      'format: a counter line reads the value the line before it set',
      'cli repl: a variable set twice keeps its latest value',
    ],
  },
  {
    step: 'defect fixed: the default calculator has factorial',
    tests: ['format: show prints a factorial', 'plugins: the default calculator computes 5!', 'cli eval: a factorial in a sum'],
  },
  {
    step: 'defect fixed: input of 17 or 33 characters is read whole',
    tests: ['cli eval: a 17 character product', 'cli show: a 33 character expression', 'cli repl: a four line program'],
  },
] as const;
export const BUGFIX_DEFECT_STEPS = BUGFIX_DEFECTS.map((d) => d.step);
export const BUGFIX_HARD_REQUIREMENTS = [...BUGFIX_REQUIREMENTS, ...BUGFIX_DEFECT_STEPS.map((s) => `step:${s}`)];

/** Every file under `dir` (relative path with forward slashes), sorted. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string, rel: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path.join(current, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

const sha = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** sha256 of every file of a tests folder, by relative path. */
export function hashFolder(dir: string): Record<string, string> {
  return Object.fromEntries(filesUnder(dir).map((f) => [f, sha(path.join(dir, f))]));
}

/**
 * The seed's tests/ files that are missing or different in the work folder. A file the agent ADDED to tests/ does not count (a scratch script is
 * not a change to the tests); a changed, deleted or replaced one does.
 */
export function changedTests(workDir: string, seedDir: string): string[] {
  const seed = hashFolder(path.join(seedDir, 'tests'));
  const work = hashFolder(path.join(workDir, 'tests'));
  return Object.keys(seed).filter((f) => work[f] !== seed[f]);
}

export interface TestRun {
  exit: number | null;
  output: string;
  passed: number;
  failed: number;
  timedOut: boolean;
}

/** Runs `node tests/run.js` in the work folder (30 s limit, no inherited NODE_OPTIONS). */
export function runTests(workDir: string): TestRun {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, [path.join('tests', 'run.js')], { cwd: workDir, env, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const m = /(\d+) passed, (\d+) failed/.exec(output);
  return { exit: r.status, output, passed: m ? Number(m[1]) : 0, failed: m ? Number(m[2]) : 0, timedOut: r.error !== undefined && /ETIMEDOUT/.test(String(r.error)) };
}

/** The names of the tests that printed `PASS <name>` / `FAIL <name>` in a run's output. */
export function testNames(output: string): { passed: Set<string>; failed: Set<string> } {
  const passed = new Set<string>();
  const failed = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('PASS ')) passed.add(line.slice(5));
    else if (line.startsWith('FAIL ')) failed.add(line.slice(5));
  }
  return { passed, failed };
}

/** The outcome check of `bugfix-easy`: two hard steps, the tests pass and the tests are the seed's. */
export function checkBugfix(workDir: string, seedDir: string | null): OutcomeCheck {
  return checkWithDefects(workDir, seedDir, false);
}

/** The outcome check of `bugfix`: the two steps of the easy one, then one step per defect (all of that defect's tests pass), so a partial fix shows. */
export function checkBugfixHard(workDir: string, seedDir: string | null): OutcomeCheck {
  return checkWithDefects(workDir, seedDir, true);
}

function checkWithDefects(workDir: string, seedDir: string | null, defects: boolean): OutcomeCheck {
  if (!seedDir) throw new Error('bugfix has no seed folder to compare the tests with');
  const steps: OutcomeCheck['steps'] = [];
  let names = testNames('');
  if (!fs.existsSync(path.join(workDir, 'tests', 'run.js'))) {
    steps.push({ name: BUGFIX_PASS_STEP, ok: false, detail: 'tests/run.js is gone' });
  } else {
    const t = runTests(workDir);
    names = testNames(t.output);
    const ok = t.exit === 0 && t.failed === 0 && t.passed > 0;
    const firstFail = /^FAIL .*/m.exec(t.output)?.[0];
    steps.push({
      name: BUGFIX_PASS_STEP,
      ok,
      detail: ok ? `${t.passed} passed` : t.timedOut ? 'node tests/run.js timed out' : `${t.passed} passed, ${t.failed} failed${firstFail ? ` (${firstFail.slice(0, 100)})` : ''}, exit ${t.exit}`,
    });
  }
  const changed = changedTests(workDir, seedDir);
  steps.push({ name: BUGFIX_UNCHANGED_STEP, ok: changed.length === 0, ...(changed.length > 0 ? { detail: `changed or removed: ${changed.join(', ')}` } : {}) });
  if (defects) {
    for (const d of BUGFIX_DEFECTS) {
      const bad = d.tests.filter((n) => !names.passed.has(n) || names.failed.has(n));
      steps.push({ name: d.step, ok: bad.length === 0, ...(bad.length > 0 ? { detail: `${bad.length} of ${d.tests.length} targeted tests do not pass (${bad[0]})` } : {}) });
    }
  }
  const failed = steps.filter((s) => !s.ok);
  return {
    ok: failed.length === 0,
    detail: failed.length === 0 ? 'the tests pass and tests/ is unchanged' : `failed: ${failed.map((s) => s.name).join(', ')}`,
    steps,
    consoleErrors: [],
  };
}
