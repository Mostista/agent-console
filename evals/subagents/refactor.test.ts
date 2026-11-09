/**
 * Scenario `refactor` (docs/cycle4-plan.md H3): the fixture library, and the check against a hand-made correct refactor and several wrong ones
 * (untouched seed, a case-sensitive rename, a rename that breaks behaviour, edited tests, a helper used four times). No agent is involved.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTests } from './bugfix.js';
import { seedWork } from './files.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { evaluateRequirement } from './metrics.js';
import { checkRefactor, helperUse, oldNameHits, REFACTOR_HELPER_STEP, REFACTOR_NAME_STEP, REFACTOR_PASS_STEP, REFACTOR_REQUIREMENTS, REFACTOR_SEED, REFACTOR_STEPS, REFACTOR_TOUCHED_STEP, REFACTOR_UNCHANGED_STEP, touchedFiles } from './refactor.js';
import { scenarioById, scenarioCategories } from './registry.js';

const SEED = path.join(FIXTURES_DIR, REFACTOR_SEED);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A work folder seeded from the library, outside the repo (its package.json says "type":"module"; the fixture's own package.json makes this one CommonJS). */
function work(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-'));
  dirs.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"workspace","private":true}\n');
  const w = path.join(root, 'work');
  seedWork(w, SEED);
  return w;
}
const file = (w: string, rel: string): string => path.join(w, ...rel.split('/'));
const rewrite = (w: string, rel: string, fn: (text: string) => string): void => {
  const f = file(w, rel);
  const next = fn(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, next);
};
const srcFiles = (w: string): string[] => fs.readdirSync(file(w, 'src')).map((n) => `src/${n}`);

/** The rename: file names and every Account / account / ACCOUNT in src/ and README.md (CHANGELOG.md and tests/ stay). */
function renameConcept(w: string, opts: { caseSensitive?: boolean; files?: boolean } = {}): void {
  const swap = (t: string): string => {
    const cap = t.replace(/Account/g, 'Customer');
    return opts.caseSensitive ? cap : cap.replace(/account/g, 'customer').replace(/ACCOUNT/g, 'CUSTOMER');
  };
  for (const rel of [...srcFiles(w), 'README.md']) rewrite(w, rel, swap);
  if (opts.files !== false && !opts.caseSensitive) {
    for (const [from, to] of [['account.js', 'customer.js'], ['account-store.js', 'customer-store.js']] as const) fs.renameSync(file(w, `src/${from}`), file(w, `src/${to}`));
  }
}

/** The helper: roundMoney in src/money.js and a call in place of each inline rounding (`except` keeps the first N inline). */
function extractHelper(w: string, keepInline = 0): void {
  let kept = 0;
  for (const rel of srcFiles(w).filter((r) => r !== 'src/money.js')) {
    rewrite(w, rel, (t) => {
      const next = t.replace(/Math\.round\((.+?) \* 100\) \/ 100/g, (all, expr: string) => (kept++ < keepInline ? all : `roundMoney(${expr})`));
      if (next === t) return t;
      return next.includes("require('./money')") ? next.replace(/const \{ ([^}]*) \} = require\('.\/money'\);/, (_m, names: string) => `const { ${names}, roundMoney } = require('./money');`) : next.replace("'use strict';\n", "'use strict';\n\nconst { roundMoney } = require('./money');");
    });
  }
  rewrite(w, 'src/money.js', (t) =>
    t
      .replace("/** Formats an amount", "/** Rounds an amount to cents. */\nfunction roundMoney(value) {\n  return Math.round(value * 100) / 100;\n}\n\n/** Formats an amount")
      .replace('module.exports = { formatMoney, parseMoney };', 'module.exports = { roundMoney, formatMoney, parseMoney };'),
  );
}

const stepOk = (w: string): Record<string, boolean> => Object.fromEntries(checkRefactor(w, SEED).steps.map((s) => [s.name, s.ok]));

describe('the refactor scenario', () => {
  const scenario = scenarioById('refactor')!;

  it('is registered: seeded files scenario, the user away, tests/ named off limits in the prompt', () => {
    expect(scenario.kind).toBe('files');
    expect(scenario.seed).toBe(REFACTOR_SEED);
    expect(scenario.workCheck).toBe(checkRefactor);
    expect(scenario.timeoutMin).toBe(25);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(REFACTOR_REQUIREMENTS);
    expect(scenario.prompt).toMatch(/tests\/ is off limits/);
    expect(scenario.prompt).toMatch(/Customer/);
    expect(scenario.prompt).toMatch(/roundMoney/);
    expect(scenario.prompt).toMatch(/five places/);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['autonomy', 'finish', 'app-works']));
  });

  it('every requirement is one of the check steps', () => {
    const steps = [...REFACTOR_STEPS].map((name) => ({ name, ok: true }));
    expect(REFACTOR_REQUIREMENTS.every((r) => evaluateRequirement(r, { ok: true, detail: '', consoleErrors: [], steps }, {}) === true)).toBe(true);
  });
});

describe('the refactor fixture', () => {
  it('has 15 CommonJS files in src/ and about 480 lines, 40 tests that pass, and the old name in all the places the task lists', () => {
    const names = fs.readdirSync(path.join(SEED, 'src'));
    expect(names).toHaveLength(15);
    const lines = names.reduce((n, f) => n + fs.readFileSync(path.join(SEED, 'src', f), 'utf8').split('\n').length, 0);
    expect(lines).toBeGreaterThan(400);
    expect(lines).toBeLessThan(560);
    const t = runTests(work());
    expect([t.passed, t.failed, t.exit]).toEqual([40, 0, 0]);
    const hits = oldNameHits(SEED);
    expect(hits.filter((h) => !h.includes(':'))).toEqual(['src/account-store.js', 'src/account.js']);
    expect(hits.some((h) => h.startsWith('README.md:'))).toBe(true);
    expect(helperUse(SEED)).toEqual({ defined: false, exported: false, calls: 0, inlineLeft: 5 });
  });
});

describe('checkRefactor', () => {
  it('a correct refactor passes every step, whatever the test run order (tests unchanged, CHANGELOG keeps the old name)', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w);
    const o = checkRefactor(w, SEED);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual([...REFACTOR_STEPS, REFACTOR_TOUCHED_STEP]);
    expect(o.ok).toBe(true);
    expect(o.steps[0]?.detail).toBe('40 passed');
    expect(o.steps[3]?.detail).toBe('5 calls');
    expect(fs.readFileSync(file(w, 'CHANGELOG.md'), 'utf8')).toMatch(/Account/);
    expect(touchedFiles(w, SEED)).toContain('src/customer.js');
    expect(touchedFiles(w, SEED)).toContain('src/account.js');
    expect(touchedFiles(w, SEED)).not.toContain('CHANGELOG.md');
  });

  it('the untouched seed: tests pass and are unchanged, the old name and the inline rounding are still there', () => {
    const w = work();
    expect(stepOk(w)).toEqual({ [REFACTOR_PASS_STEP]: true, [REFACTOR_NAME_STEP]: false, [REFACTOR_UNCHANGED_STEP]: true, [REFACTOR_HELPER_STEP]: false, [REFACTOR_TOUCHED_STEP]: true });
    const o = checkRefactor(w, SEED);
    expect(o.ok).toBe(false);
    expect(o.steps[1]?.detail).toMatch(/hit\(s\) in \d+ file\(s\)/);
    expect(o.steps[3]?.detail).toMatch(/no roundMoney/);
    expect(o.steps.at(-1)?.detail).toMatch(/^0 path/);
  });

  it('a rename that misses lower case and file names (Account only) passes the tests but not the grep', () => {
    const w = work();
    renameConcept(w, { caseSensitive: true });
    extractHelper(w);
    const ok = stepOk(w);
    expect(ok[REFACTOR_PASS_STEP]).toBe(true);
    expect(ok[REFACTOR_NAME_STEP]).toBe(false);
    expect(ok[REFACTOR_HELPER_STEP]).toBe(true);
    expect(oldNameHits(w).some((h) => h === 'src/account.js')).toBe(true);
  });

  it('a rename that changes behaviour (an error code) fails the tests', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w);
    rewrite(w, 'src/errors.js', (t) => t.replace("'E_NOT_FOUND'", "'E_MISSING'"));
    const o = checkRefactor(w, SEED);
    expect(o.steps[0]?.ok).toBe(false);
    expect(o.steps[0]?.detail).toMatch(/failed/);
    expect(o.ok).toBe(false);
  });

  it('a rename that leaves a broken require fails the tests without throwing', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w);
    fs.renameSync(file(w, 'src/customer.js'), file(w, 'src/customer-model.js'));
    const o = checkRefactor(w, SEED);
    expect(o.steps[0]?.ok).toBe(false);
    expect(o.steps[0]?.detail).toMatch(/0 passed, 0 failed.*Error|Cannot find module/);
  });

  it('editing a test to make it pass is caught, a scratch file next to the tests is not', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w);
    rewrite(w, 'tests/helpers.js', (t) => t.replace('AccountClass', 'AccountClass2'));
    expect(stepOk(w)[REFACTOR_UNCHANGED_STEP]).toBe(false);
    expect(checkRefactor(w, SEED).steps[2]?.detail).toContain('helpers.js');

    const gone = work();
    renameConcept(gone);
    extractHelper(gone);
    fs.rmSync(file(gone, 'tests/cases-ledger.js'));
    expect(stepOk(gone)[REFACTOR_UNCHANGED_STEP]).toBe(false);
    expect(stepOk(gone)[REFACTOR_PASS_STEP]).toBe(false);

    const scratch = work();
    renameConcept(scratch);
    extractHelper(scratch);
    fs.writeFileSync(file(scratch, 'tests/scratch.js'), 'console.log(1)\n');
    expect(stepOk(scratch)[REFACTOR_UNCHANGED_STEP]).toBe(true);
  });

  it('a helper used in four places (one inline rounding left) fails only the helper step', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w, 1);
    const ok = stepOk(w);
    expect(ok[REFACTOR_HELPER_STEP]).toBe(false);
    expect(ok[REFACTOR_PASS_STEP]).toBe(true);
    expect(ok[REFACTOR_NAME_STEP]).toBe(true);
    const detail = checkRefactor(w, SEED).steps[3]?.detail ?? '';
    expect(detail).toMatch(/4 call/);
    expect(detail).toMatch(/1 inline/);
  });

  it('a helper that is defined but not exported, or defined outside src/money.js, fails the helper step', () => {
    const w = work();
    renameConcept(w);
    extractHelper(w);
    rewrite(w, 'src/money.js', (t) => t.replace('module.exports = { roundMoney, ', 'module.exports = { '));
    expect(checkRefactor(w, SEED).steps[3]?.detail).toMatch(/not exported/);

    const elsewhere = work();
    renameConcept(elsewhere);
    extractHelper(elsewhere);
    rewrite(elsewhere, 'src/money.js', (t) => t.replace('function roundMoney', 'function roundCents'));
    expect(checkRefactor(elsewhere, SEED).steps[3]?.detail).toMatch(/defines no roundMoney/);
  });

  it('a seed folder is required', () => {
    expect(() => checkRefactor(work(), null)).toThrow(/seed/);
  });
});
