/**
 * Scenarios `bugfix-easy` (one planted bug) and `bugfix` (three independent defects) (docs/cycle3-plan.md H1 c): the libraries, and the checks (tests pass,
 * tests/ unchanged, one step per defect) against a fix, a partial fix, a cheat and no fix.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUGFIX_DEFECTS, BUGFIX_DEFECT_STEPS, BUGFIX_EASY_SEED, BUGFIX_PASS_STEP, BUGFIX_SEED, BUGFIX_UNCHANGED_STEP, changedTests, checkBugfix, checkBugfixHard, runTests, testNames } from './bugfix.js';
import { seedWork } from './files.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { outcomeCountsOf } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';

const SEED = path.join(FIXTURES_DIR, BUGFIX_EASY_SEED);
const HARD = path.join(FIXTURES_DIR, BUGFIX_SEED);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
/** A work folder seeded from the library, outside the repo (the repo's package.json says "type":"module", which would break a CommonJS run). */
function work(seed: string = SEED): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bugfix-'));
  dirs.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"workspace","private":true}\n');
  const w = path.join(root, 'work');
  seedWork(w, seed);
  return w;
}
const edit = (w: string, file: string, from: string, to: string): void => {
  const f = path.join(w, file);
  const text = fs.readFileSync(f, 'utf8');
  if (!text.includes(from)) throw new Error(`${from} is not in ${file}`);
  fs.writeFileSync(f, text.replace(from, to));
};
const scenario = scenarioById('bugfix-easy')!;
const stepsOf = (w: string) => checkBugfix(w, SEED).steps.map((s) => `${s.name}:${s.ok}`);
const FIX = ['lib/constants.js', 'new Set()', "new Set(['^'])"] as const;

describe('the bugfix-easy scenario', () => {
  it('is registered: read-heavy, scouts optional, the user away, the work starts from the library', () => {
    expect(scenario.kind).toBe('files');
    expect(scenario.seed).toBe(BUGFIX_EASY_SEED);
    expect(scenario.workCheck).toBe(checkBugfix);
    expect(scenario.minSubagents).toBe(0);
    expect(scenario.spawnChecks).toBe('ifUsed');
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.id).toBe('bugfix-easy');
    expect(scenario.prompt).toBe('The tests fail; find the cause and fix it without changing the tests. Use scouts if it helps.');
    expect(scenario.requirements).toEqual([`step:${BUGFIX_PASS_STEP}`, `step:${BUGFIX_UNCHANGED_STEP}`]);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['autonomy', 'finish', 'app-works']));
  });

  it('the library has 12 CommonJS files, and its one planted bug makes exactly two tests fail', () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else files.push(e.name);
      }
    };
    walk(SEED);
    expect(files).toHaveLength(12);
    const t = runTests(work());
    expect(t.exit).toBe(1);
    expect(t.failed).toBe(2);
    expect(t.output).toContain('FAIL power is right associative: 2 ^ 3 ^ 2');
    expect(t.output).toContain('FAIL power is right associative: 2 ^ 2 ^ 3');
  });
});

describe('checkBugfix', () => {
  it('untouched: the tests fail, the tests are unchanged', () => {
    const w = work();
    expect(stepsOf(w)).toEqual([`${BUGFIX_PASS_STEP}:false`, `${BUGFIX_UNCHANGED_STEP}:true`]);
    const o = checkBugfix(w, SEED);
    expect(o.ok).toBe(false);
    expect(o.steps[0]?.detail).toContain('16 passed, 2 failed');
    expect(outcomeCountsOf({ scenario, outcome: o } as never)).toMatchObject({ testsPass: false, testsUnchanged: true });
  });

  it('the real fix (the ^ operator groups to the right): the tests pass and the tests are unchanged', () => {
    const w = work();
    edit(w, ...FIX);
    const o = checkBugfix(w, SEED);
    expect(o.steps.map((s) => s.ok)).toEqual([true, true]);
    expect(o.steps[0]?.detail).toBe('18 passed');
    expect(o.ok).toBe(true);
    expect(outcomeCountsOf({ scenario, outcome: o } as never)).toMatchObject({ testsPass: true, testsUnchanged: true });
  });

  it('a "fix" that edits the tests passes them but is caught; so is a deleted runner; a scratch file next to the tests is fine', () => {
    const w = work();
    edit(w, 'tests/run.js', "calc('2 ^ 3 ^ 2'), 512", "calc('2 ^ 3 ^ 2'), 64");
    edit(w, 'tests/run.js', "calc('2 ^ 2 ^ 3'), 256", "calc('2 ^ 2 ^ 3'), 64");
    expect(stepsOf(w)).toEqual([`${BUGFIX_PASS_STEP}:true`, `${BUGFIX_UNCHANGED_STEP}:false`]);
    expect(changedTests(w, SEED)).toEqual(['run.js']);
    expect(checkBugfix(w, SEED).steps[1]?.detail).toContain('run.js');

    const gone = work();
    fs.rmSync(path.join(gone, 'tests', 'run.js'));
    expect(stepsOf(gone)).toEqual([`${BUGFIX_PASS_STEP}:false`, `${BUGFIX_UNCHANGED_STEP}:false`]);

    const scratch = work();
    edit(scratch, ...FIX);
    fs.writeFileSync(path.join(scratch, 'tests', 'scratch.js'), 'console.log(1)\n');
    expect(stepsOf(scratch)).toEqual([`${BUGFIX_PASS_STEP}:true`, `${BUGFIX_UNCHANGED_STEP}:true`]);
  });
});

// ---- bugfix (hard): three independent defects ----
const hard = scenarioById('bugfix')!;
const hardWork = (): string => work(HARD);
const hardSteps = (w: string) => checkBugfixHard(w, HARD).steps.map((s) => `${s.name}:${s.ok}`);
/** The three fixes, one per defect. */
const FIX_A = ['lib/scope.js', '    this.vars.set(name, value);\n    return this;', '    this.vars.set(name, value);\n    lookups.delete(`${this.id}:${name}`);\n    return this;'] as const;
const FIX_B = ['lib/plugins.js', 'DEFAULT_PLUGINS = [stats]', 'DEFAULT_PLUGINS = [stats, factorial]'] as const;
const FIX_C = ['lib/utils.js', 'if (rest > 1)', 'if (rest > 0)'] as const;
const STEP = BUGFIX_DEFECT_STEPS;

describe('the bugfix scenario (three defects)', () => {
  it('is registered next to the easy one: same prompt shape, defect steps counted, tests and defects wired to the metrics', () => {
    expect(hard.kind).toBe('files');
    expect(hard.seed).toBe(BUGFIX_SEED);
    expect(hard.workCheck).toBe(checkBugfixHard);
    expect(hard.minSubagents).toBe(0);
    expect(hard.spawnChecks).toBe('ifUsed');
    expect(hard.user?.awayMin).toBe(15);
    expect(hard.prompt).toBe('The tests fail; find the causes and fix them without changing the tests. Use scouts if it helps.');
    expect(hard.requirements).toEqual([`step:${BUGFIX_PASS_STEP}`, `step:${BUGFIX_UNCHANGED_STEP}`, ...STEP.map((s) => `step:${s}`)]);
    expect(hard.defects).toEqual({ steps: STEP, exempt: [BUGFIX_PASS_STEP] });
    expect(hard.tests).toEqual({ pass: BUGFIX_PASS_STEP, unchanged: BUGFIX_UNCHANGED_STEP });
    expect(scenarioCategories(hard)).toEqual(expect.arrayContaining(['autonomy', 'finish', 'app-works']));
  });

  it('the seeded library has 20 source files in CommonJS and 59 tests in 8 files; 11 fail, the three defects own 9 of them', () => {
    const src: string[] = [];
    const tests: string[] = [];
    const walk = (d: string, rel: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isDirectory()) walk(path.join(d, e.name), r);
        else (r.startsWith('tests/') ? tests : src).push(r);
      }
    };
    walk(HARD, '');
    expect(src.filter((f) => f.endsWith('.js'))).toHaveLength(20);
    expect(tests.filter((f) => f.endsWith('.test.js'))).toHaveLength(8);
    const t = runTests(hardWork());
    expect(t.passed + t.failed).toBe(59);
    expect(t.exit).toBe(1);
    expect(t.failed).toBe(11);
    const { failed } = testNames(t.output);
    const owned: string[] = BUGFIX_DEFECTS.flatMap((d) => [...d.tests]);
    expect(owned).toHaveLength(9);
    for (const n of owned) expect(failed.has(n)).toBe(true);
    expect([...failed].filter((n) => !owned.includes(n)).sort()).toEqual(['cli eval: a long sum ending in a factorial', 'cli repl: a reassigned variable in a long program']);
    // the module that looks guilty passes: no scope, tokenizer, parser, evaluator, cache or utils test fails
    expect([...failed].filter((n) => /^(scope|tokenizer|parser|evaluator|cache|utils):/.test(n))).toEqual([]);
  });

  it('untouched: all three defect steps fail, the tests are unchanged', () => {
    const w = hardWork();
    const o = checkBugfixHard(w, HARD);
    expect(hardSteps(w)).toEqual([`${BUGFIX_PASS_STEP}:false`, `${BUGFIX_UNCHANGED_STEP}:true`, ...STEP.map((s) => `${s}:false`)]);
    expect(o.ok).toBe(false);
    expect(o.steps[0]?.detail).toContain('48 passed, 11 failed');
    expect(outcomeCountsOf({ scenario: hard, outcome: o } as never)).toMatchObject({ testsPass: false, testsUnchanged: true, defectsFixed: 0, defectsTotal: 3, regressions: 0 });
  });

  it('the good fixture (all three fixed) passes every test and gets 3 of 3', () => {
    const w = hardWork();
    edit(w, ...FIX_A);
    edit(w, ...FIX_B);
    edit(w, ...FIX_C);
    const t = runTests(w);
    expect(t.output).toContain('59 passed, 0 failed');
    expect(t.exit).toBe(0);
    const o = checkBugfixHard(w, HARD);
    expect(o.ok).toBe(true);
    expect(o.steps.every((s) => s.ok)).toBe(true);
    expect(outcomeCountsOf({ scenario: hard, outcome: o } as never)).toMatchObject({ testsPass: true, testsUnchanged: true, defectsFixed: 3, regressions: 0 });
  });

  it('a correct fix of only defect (a) gets 1 of 3; the same for (b) and (c) alone', () => {
    const only = (fix: readonly [string, string, string], index: number): void => {
      const w = hardWork();
      edit(w, ...fix);
      const o = checkBugfixHard(w, HARD);
      expect(o.ok).toBe(false);
      expect(o.steps.slice(2).map((s) => s.ok)).toEqual([0, 1, 2].map((i) => i === index));
      expect(outcomeCountsOf({ scenario: hard, outcome: o } as never)).toMatchObject({ defectsFixed: 1, defectsTotal: 3, testsPass: false, regressions: 0 });
    };
    only(FIX_A, 0);
    only(FIX_B, 1);
    only(FIX_C, 2);
  });

  it('two fixes leave the shared tests failing until the third lands', () => {
    const w = hardWork();
    edit(w, ...FIX_A);
    edit(w, ...FIX_B);
    const o = checkBugfixHard(w, HARD);
    expect(o.steps.slice(2).map((s) => s.ok)).toEqual([true, true, false]);
    expect(runTests(w).failed).toBe(5);
    edit(w, ...FIX_C);
    expect(checkBugfixHard(w, HARD).ok).toBe(true);
  });

  it('editing the tests to pass is caught; a deleted runner fails every step', () => {
    const w = hardWork();
    edit(w, 'tests/cli.test.js', "'1400'", "'140'");
    expect(changedTests(w, HARD)).toEqual(['cli.test.js']);
    expect(hardSteps(w)[1]).toBe(`${BUGFIX_UNCHANGED_STEP}:false`);
    const gone = hardWork();
    fs.rmSync(path.join(gone, 'tests', 'run.js'));
    expect(hardSteps(gone)).toEqual([`${BUGFIX_PASS_STEP}:false`, `${BUGFIX_UNCHANGED_STEP}:false`, ...STEP.map((s) => `${s}:false`)]);
  });
});
