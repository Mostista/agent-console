/**
 * Scenario `bugfix` (docs/cycle3-plan.md H1 c): a read-heavy task. The work folder starts with a 12-file CommonJS library (fixtures/bugfix-lib: a small
 * expression calculator) whose tests are run with `node tests/run.js`. One planted bug (an empty `RIGHT_ASSOC` in lib/constants.js: `^` groups to the
 * left) makes two tests fail, and the symptom (a wrong number) is two files away from the cause. The request is to find it and fix it without changing
 * the tests. The check is not a browser page: it runs the tests and compares the tests/ folder with the seed.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OutcomeCheck } from './types.js';

export const BUGFIX_SEED = 'bugfix-lib';
export const BUGFIX_PASS_STEP = 'the tests pass';
export const BUGFIX_UNCHANGED_STEP = 'the tests were not modified';
export const BUGFIX_REQUIREMENTS = [`step:${BUGFIX_PASS_STEP}`, `step:${BUGFIX_UNCHANGED_STEP}`];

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

/** The outcome check of `bugfix`: two hard steps, the tests pass and the tests are the seed's. */
export function checkBugfix(workDir: string, seedDir: string | null): OutcomeCheck {
  if (!seedDir) throw new Error('bugfix has no seed folder to compare the tests with');
  const steps: OutcomeCheck['steps'] = [];
  if (!fs.existsSync(path.join(workDir, 'tests', 'run.js'))) {
    steps.push({ name: BUGFIX_PASS_STEP, ok: false, detail: 'tests/run.js is gone' });
  } else {
    const t = runTests(workDir);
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
  const failed = steps.filter((s) => !s.ok);
  return {
    ok: failed.length === 0,
    detail: failed.length === 0 ? 'the tests pass and tests/ is unchanged' : `failed: ${failed.map((s) => s.name).join(', ')}`,
    steps,
    consoleErrors: [],
  };
}
