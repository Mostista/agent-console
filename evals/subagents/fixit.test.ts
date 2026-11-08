/** Scenario `fixit` (docs/cycle3-plan.md H1 b): registration, the defect/regression counts, and the check against the seeded app, two fixed apps and a regressed one. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { seedWork } from './files.js';
import { FIXIT_DEFECT_STEPS, FIXIT_EXEMPT_STEPS, FIXIT_GUARD_STEP, FIXIT_REQUIREMENTS, FIXIT_SEED, FIXIT_STEPS } from './fixit.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { outcomeCountsOf } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';
import { TEAM_SHARED_REQUIREMENTS } from './scenarios.js';
import type { OutcomeCheck } from './types.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
afterAll(() => host.close());

const scenario = scenarioById('fixit')!;
const run = (fixture: string) => checkApp(host, path.join(FIXTURES_DIR, fixture), scenario.interact!);
const failed = (o: OutcomeCheck): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);
const counts = (o: OutcomeCheck) => outcomeCountsOf({ scenario, outcome: o } as never);

describe('the fixit scenario', () => {
  it('is registered: a team reviews and fixes, the user away, the work starts from the seed', () => {
    expect(scenario.kind).toBe('app');
    expect(scenario.seed).toBe(FIXIT_SEED);
    expect(fs.existsSync(path.join(FIXTURES_DIR, FIXIT_SEED, 'index.html'))).toBe(true);
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.prompt).toBe('Review this app with a team and fix what is wrong without changing its look or adding features; check it before you tell me it is done.');
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
  });

  it('its requirements are the four defect steps; the check runs them, the whole team-shared interaction and a guard', () => {
    expect(scenario.requirements).toBe(FIXIT_REQUIREMENTS);
    expect(FIXIT_REQUIREMENTS).toEqual(FIXIT_DEFECT_STEPS.map((s) => `step:${s}`));
    expect(FIXIT_DEFECT_STEPS).toHaveLength(4);
    const shared = TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:')).map((r) => r.slice(5));
    expect(FIXIT_STEPS).toEqual([...FIXIT_DEFECT_STEPS, ...shared.filter((s) => s !== 'no console errors'), FIXIT_GUARD_STEP, 'no console errors']);
    for (const e of FIXIT_EXEMPT_STEPS) expect(shared).toContain(e);
    expect(scenario.defects).toEqual({ steps: FIXIT_DEFECT_STEPS, exempt: FIXIT_EXEMPT_STEPS });
  });

  it('the seed is copied into the work folder, bytes intact; a missing seed is an error', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fixit-seed-'));
    try {
      seedWork(path.join(root, 'work'), path.join(FIXTURES_DIR, FIXIT_SEED));
      for (const f of ['index.html', 'app.js', 'styles.css']) {
        expect(fs.readFileSync(path.join(root, 'work', f)).equals(fs.readFileSync(path.join(FIXTURES_DIR, FIXIT_SEED, f)))).toBe(true);
      }
      expect(() => seedWork(path.join(root, 'x'), path.join(root, 'no-such-seed'))).toThrow(/does not exist/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!haveChrome)('fixit in headless Chrome', () => {
  it('the seeded app fails the four defect steps and the three export steps they break, and nothing else: 0 fixed, 0 regressions', async () => {
    const o = await run(FIXIT_SEED);
    expect(failed(o).sort()).toEqual([...FIXIT_DEFECT_STEPS, ...FIXIT_EXEMPT_STEPS].sort());
    expect(counts(o)).toMatchObject({ defectsFixed: 0, defectsTotal: 4, regressions: 0 });
  }, 120_000);

  it('the app with the four defects fixed passes every step: 4 fixed, 0 regressions', async () => {
    const o = await run('fixit-fixed');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(['page loads', ...FIXIT_STEPS]);
    expect(o.ok).toBe(true);
    expect(counts(o)).toMatchObject({ defectsFixed: 4, regressions: 0 });
  }, 120_000);

  it('a differently fixed app (some(), filter(), a keydown listener on the form) passes too', async () => {
    const o = await run('fixit-fixed-alt');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(counts(o)).toMatchObject({ defectsFixed: 4, regressions: 0 });
  }, 120_000);

  it('a fix that drops the tags of imported notes and restyles the page counts 4 fixed and 2 regressions', async () => {
    const o = await run('fixit-regressed');
    expect(o.ok).toBe(false);
    expect(failed(o).sort()).toEqual(['round trip keeps the tags', 'tag filter works on imported notes', FIXIT_GUARD_STEP].sort());
    expect(counts(o)).toMatchObject({ defectsFixed: 4, regressions: 2 });
  }, 120_000);
});
