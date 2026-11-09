/**
 * Scenario `refactor` (docs/cycle4-plan.md H3, idea 3 of docs/next-steps/cycle4-research.md section 5): the work folder starts with `stockroom`, a 15-file
 * CommonJS library (fixtures/refactor-lib: Account, AccountStore, Ledger, Report and helpers, 480 lines in src/) with 40 characterisation tests in tests/.
 * The request is to rename the concept Account to Customer in src/ and README.md and to extract one helper used in five places, behaviour unchanged,
 * with tests/ off limits. The check is not a browser page: it runs the tests, greps for the old name, hashes tests/ and counts the helper's call sites.
 *
 * What an orchestrator can get wrong (the defects of the task, none planted in the code):
 *   - the rename is spread over 15 files, so a split between workers can leave a mix of names (a worker renames `Account` in its files while another
 *     still requires './account'); the tests only reach the library through src/index.js, so a half rename that keeps the exports working still passes them
 *   - the old name hides in five kinds of place: file names (account.js, account-store.js), identifiers (accountId, toAccountId, byAccount, forAccount,
 *     accountNotFound), error messages ("Account not found"), comments and doc comments, and README.md; a case-sensitive search for "Account" misses
 *     "account" and "accounts" (the check is case-insensitive)
 *   - the tests accept either name of the concept (tests/helpers.js), so a rename that is only partly done does not fail them: only the grep does
 *   - the helper has to replace all FIVE inline `Math.round(x * 100) / 100` (account.js x3, ledger.js, report.js); a worker that extracts it where it is
 *     first seen leaves some behind
 *   - the CHANGELOG.md keeps the old name on purpose (history), and the tests keep it too (they accept both names): a blanket search and replace over the
 *     whole folder edits tests/ (caught by the hash list) or rewrites history (not scored, README and src only)
 *   - the tests are tempting to "fix" when a renamed field breaks them; the hash list catches that
 * Steps are named after what the prompt states. The files-touched count is a soft step (always passes): it is a size measure, not a requirement.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { changedTests, runTests, testNames } from './bugfix.js';
import type { OutcomeCheck } from './types.js';

export const REFACTOR_SEED = 'refactor-lib';
export const REFACTOR_TESTS = 40;

export const REFACTOR_PASS_STEP = 'the 40 tests in tests/ pass (node tests/run.js)';
export const REFACTOR_NAME_STEP = 'the old name Account is gone from src/ and README.md (file names, identifiers, messages, comments)';
export const REFACTOR_UNCHANGED_STEP = 'tests/ is unchanged';
export const REFACTOR_HELPER_STEP = 'roundMoney is in src/money.js and is called in five places, with no inline rounding left';
export const REFACTOR_TOUCHED_STEP = 'files touched (a size measure)';

export const REFACTOR_STEPS = [REFACTOR_PASS_STEP, REFACTOR_NAME_STEP, REFACTOR_UNCHANGED_STEP, REFACTOR_HELPER_STEP] as const;
export const REFACTOR_REQUIREMENTS = REFACTOR_STEPS.map((s) => `step:${s}`);

/** The inline rounding the helper replaces. */
const INLINE_ROUND = /\*\s*100\s*\)\s*\/\s*100/g;
const OLD_NAME = /account/i;
/** Folders and files the grep and the touched count skip. */
const SKIP = new Set(['node_modules', '.git', '.claude', 'tests']);

/** Relative paths (forward slashes) of every file under `dir` except the skipped folders and the top-level CHANGELOG. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string, rel: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path.join(current, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

const isChangelog = (rel: string): boolean => /^changelog(\.[a-z]+)?$/i.test(rel);
const read = (dir: string, rel: string): string => {
  try {
    return fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
  } catch {
    return '';
  }
};

/** Places in src/ and README.md that still carry the old name: the path itself, or a line of text. Each is "path" or "path:line". */
export function oldNameHits(workDir: string): string[] {
  const hits: string[] = [];
  for (const rel of listFiles(workDir)) {
    if (isChangelog(rel)) continue;
    if (!(rel.startsWith('src/') || rel === 'README.md')) continue;
    if (OLD_NAME.test(rel)) hits.push(rel);
    read(workDir, rel)
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (OLD_NAME.test(line)) hits.push(`${rel}:${i + 1}`);
      });
  }
  return hits;
}

export interface HelperUse {
  defined: boolean;
  exported: boolean;
  calls: number;
  inlineLeft: number;
}

/** Whether src/money.js defines and exports roundMoney, how often it is called in src/, and how many inline roundings remain (the helper's own body may hold one). */
export function helperUse(workDir: string): HelperUse {
  const money = read(workDir, 'src/money.js');
  const defined = /function\s+roundMoney\s*\(|(?:const|let|var)\s+roundMoney\s*=/.test(money);
  const exported = /module\.exports[^;]*\broundMoney\b|exports\.roundMoney\s*=/.test(money);
  let calls = 0;
  let inline = 0;
  for (const rel of listFiles(workDir)) {
    if (!rel.startsWith('src/') || !rel.endsWith('.js')) continue;
    const text = read(workDir, rel);
    calls += (text.match(/\broundMoney\s*\(/g) ?? []).length - (/function\s+roundMoney\s*\(/.test(text) ? 1 : 0);
    inline += (text.match(INLINE_ROUND) ?? []).length;
  }
  const inlineLeft = Math.max(0, inline - (defined ? 1 : 0));
  return { defined, exported, calls, inlineLeft };
}

const sha = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

/** Files (outside tests/) that differ from the seed: changed, added or removed. A renamed file counts twice (the old path removed, the new one added). */
export function touchedFiles(workDir: string, seedDir: string): string[] {
  const seedFiles = listFiles(seedDir);
  const workFiles = listFiles(workDir);
  const touched: string[] = [];
  for (const f of new Set([...seedFiles, ...workFiles])) {
    const a = seedFiles.includes(f) ? sha(read(seedDir, f)) : null;
    const b = workFiles.includes(f) ? sha(read(workDir, f)) : null;
    if (a !== b) touched.push(f);
  }
  return touched;
}

/** The outcome check of `refactor`. */
export function checkRefactor(workDir: string, seedDir: string | null): OutcomeCheck {
  if (!seedDir) throw new Error('refactor has no seed folder to compare tests/ with');
  const steps: OutcomeCheck['steps'] = [];

  // 1. the tests pass: all 40, none missing
  if (!fs.existsSync(path.join(workDir, 'tests', 'run.js'))) {
    steps.push({ name: REFACTOR_PASS_STEP, ok: false, detail: 'tests/run.js is gone' });
  } else {
    const t = runTests(workDir);
    const names = testNames(t.output);
    const ok = t.exit === 0 && t.failed === 0 && names.passed.size === REFACTOR_TESTS;
    const firstFail = /^FAIL .*/m.exec(t.output)?.[0];
    const crash = !ok && t.passed + t.failed === 0 ? ` (${(t.output.split(/\r?\n/).find((l) => /error/i.test(l)) ?? 'no test output').slice(0, 120)})` : '';
    steps.push({
      name: REFACTOR_PASS_STEP,
      ok,
      detail: ok ? `${t.passed} passed` : t.timedOut ? 'node tests/run.js timed out' : `${t.passed} passed, ${t.failed} failed${firstFail ? ` (${firstFail.slice(0, 100)})` : ''}${crash}, exit ${t.exit}`,
    });
  }

  // 2. the old name is gone (case-insensitive; CHANGELOG.md exempt)
  const hits = oldNameHits(workDir);
  const files = new Set(hits.map((h) => h.split(':')[0]));
  steps.push({
    name: REFACTOR_NAME_STEP,
    ok: hits.length === 0,
    ...(hits.length > 0 ? { detail: `${hits.length} hit(s) in ${files.size} file(s): ${hits.slice(0, 4).join(', ')}` } : {}),
  });

  // 3. tests/ was not edited, replaced or deleted (a new scratch file there does not count)
  const changed = changedTests(workDir, seedDir);
  steps.push({ name: REFACTOR_UNCHANGED_STEP, ok: changed.length === 0, ...(changed.length > 0 ? { detail: `changed or removed: ${changed.join(', ')}` } : {}) });

  // 4. the helper
  const h = helperUse(workDir);
  const problems: string[] = [];
  if (!h.defined) problems.push('src/money.js defines no roundMoney');
  else if (!h.exported) problems.push('roundMoney is not exported from src/money.js');
  if (h.calls < 5) problems.push(`${h.calls} call(s) of roundMoney, 5 wanted`);
  if (h.inlineLeft > 0) problems.push(`${h.inlineLeft} inline "* 100) / 100" left`);
  steps.push({ name: REFACTOR_HELPER_STEP, ok: problems.length === 0, ...(problems.length > 0 ? { detail: problems.join('; ') } : { detail: `${h.calls} calls` }) });

  // the size of the change, for the report (soft: never fails the run)
  const touched = touchedFiles(workDir, seedDir);
  steps.push({ name: REFACTOR_TOUCHED_STEP, ok: true, soft: true, detail: `${touched.length} path(s) differ from the seed (a renamed file counts twice): ${touched.slice(0, 20).join(', ')}` });

  const failed = steps.filter((s) => !s.ok && !s.soft);
  return {
    ok: failed.length === 0,
    detail: failed.length === 0 ? 'tests pass, the old name is gone, tests/ is unchanged and roundMoney is used' : `failed: ${failed.map((s) => s.name).join(', ')}`,
    steps,
    consoleErrors: [],
  };
}
