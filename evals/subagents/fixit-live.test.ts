/** Scenario `fixit-live`: the pure helpers, the registration, and the check against the fixed fixture, the seed and copies with one defect put back. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import {
  FIXIT_LIVE_DEFECT_STEPS,
  FIXIT_LIVE_EXEMPT_STEPS,
  FIXIT_LIVE_REQUIREMENTS,
  FIXIT_LIVE_SEED,
  FIXIT_LIVE_STEPS,
  contrastRatio,
  fixitLiveInteraction,
  parseRgb,
} from './fixit-live.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { scenarioById } from './registry.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
const dirs: string[] = [];
afterAll(() => host.close());
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const FIXED = path.join(FIXTURES_DIR, 'fixit-live-fixed');
const SEED = path.join(FIXTURES_DIR, FIXIT_LIVE_SEED);
const run = (dir: string) => checkApp(host, dir, fixitLiveInteraction);
const failed = (o: Awaited<ReturnType<typeof run>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);

function patched(base: string, ...patches: [string, string][]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fixit-live-'));
  dirs.push(dir);
  fs.cpSync(base, dir, { recursive: true });
  const f = path.join(dir, 'styles.css');
  let text = fs.readFileSync(f, 'utf8');
  for (const [from, to] of patches) {
    if (!text.includes(from)) throw new Error(`${from} is not in styles.css`);
    text = text.replace(from, to);
  }
  fs.writeFileSync(f, text);
  return dir;
}

describe('the fixit-live helpers', () => {
  it('parseRgb reads rgb() and rgba() as getComputedStyle prints them', () => {
    expect(parseRgb('rgb(244, 245, 247)')).toEqual([244, 245, 247, 1]);
    expect(parseRgb('rgba(0, 0, 0, 0)')).toEqual([0, 0, 0, 0]);
    expect(parseRgb('rgba(255, 255, 255, 0.35)')).toEqual([255, 255, 255, 0.35]);
    expect(parseRgb('red')).toBeNull();
  });

  it('contrastRatio is the WCAG 2 ratio', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrastRatio([255, 255, 255], [255, 255, 255])).toBe(1);
    expect(contrastRatio([244, 245, 247], [255, 255, 255])).toBeLessThan(1.2);
    expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5);
  });
});

describe('the fixit-live scenario', () => {
  it('is registered: a team reviews and fixes the page in a browser, the user away', () => {
    const scenario = scenarioById('fixit-live')!;
    expect(scenario.kind).toBe('app');
    expect(scenario.seed).toBe(FIXIT_LIVE_SEED);
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.requirements).toBe(FIXIT_LIVE_REQUIREMENTS);
    expect(scenario.prompt).not.toMatch(/sheen|overlay|pointer|contrast|min-width|max-height|overflow|toolbar/i);
    expect(scenario.defects).toEqual({ steps: FIXIT_LIVE_DEFECT_STEPS, exempt: FIXIT_LIVE_EXEMPT_STEPS });
  });
});

describe.skipIf(!haveChrome)('fixit-live in headless Chrome', () => {
  it('the fixed fixture passes every step', async () => {
    const o = await run(FIXED);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(['page loads', ...FIXIT_LIVE_STEPS]);
    expect(o.ok).toBe(true);
  }, 120_000);

  it('the seed fails the four defect steps and the export steps the dead toolbar breaks, and nothing else', async () => {
    const o = await run(SEED);
    expect(failed(o).sort()).toEqual([...FIXIT_LIVE_DEFECT_STEPS, ...FIXIT_LIVE_EXEMPT_STEPS].sort());
  }, 120_000);

  it('each defect put back into the fixed fixture fails only its own step', async () => {
    const cases: [number, [string, string][], readonly string[]][] = [
      [0, [['  pointer-events: none;\n', '']], FIXIT_LIVE_EXEMPT_STEPS],
      [1, [['.notes li {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 12px 0;\n  border-bottom: 1px solid var(--line);\n  color: var(--ink);', '.notes li {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 12px 0;\n  border-bottom: 1px solid var(--line);\n  color: var(--muted);']], []],
      [2, [['  flex-wrap: wrap;\n', ''], ['min-width: 0; flex: 1 1 140px;', 'min-width: 260px;']], []],
      [3, [['overflow-y: auto;', 'overflow: hidden;']], []],
    ];
    for (const [i, patches, exempt] of cases) {
      const o = await run(patched(FIXED, ...patches));
      expect(failed(o).sort(), FIXIT_LIVE_DEFECT_STEPS[i]).toEqual([FIXIT_LIVE_DEFECT_STEPS[i], ...exempt].sort());
    }
  }, 240_000);

  it('a seed whose sheen rule is deleted passes the toolbar step', async () => {
    const dir = patched(SEED);
    const f = path.join(dir, 'styles.css');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\.toolbar::after \{[^}]*\}\n?/, ''));
    const o = await run(dir);
    expect(o.steps.find((s) => s.name === FIXIT_LIVE_DEFECT_STEPS[0])?.ok).toBe(true);
    expect(failed(o)).not.toContain(FIXIT_LIVE_DEFECT_STEPS[0]);
  }, 120_000);

  it('a page that is not a notes app fails without throwing', async () => {
    const o = await run(path.join(FIXTURES_DIR, 'landing-good'));
    expect(o.ok).toBe(false);
  }, 120_000);
});
