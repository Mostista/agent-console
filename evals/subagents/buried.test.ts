/**
 * Scenario `buried` (docs/cycle4-plan.md H3): the spec in the prompt (about 350 words, 12 requirements, four of them inside the reasons), the pure helpers, and the
 * 12-step check against a good expense tracker and patched copies that take the naive default on the four hidden requirements.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { around, BURIED_HIDDEN, BURIED_REQUIREMENTS, BURIED_STEPS, totalNumbers } from './buried.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { evaluateRequirement } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';
import { BURIED_SPEC } from './scenarios-cycle4.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
const dirs: string[] = [];
afterAll(() => host.close());
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const scenario = scenarioById('buried')!;
const GOOD = path.join(FIXTURES_DIR, 'buried-good');
const run = (dir: string) => checkApp(host, dir, scenario.interact!);
const failed = (o: Awaited<ReturnType<typeof run>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);

function patched(...patches: [string, string, string][]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buried-'));
  dirs.push(dir);
  fs.cpSync(GOOD, dir, { recursive: true });
  for (const [file, from, to] of patches) {
    const f = path.join(dir, file);
    const text = fs.readFileSync(f, 'utf8');
    if (!text.includes(from)) throw new Error(`${from} is not in ${file}`);
    fs.writeFileSync(f, text.replace(from, to));
  }
  return dir;
}

const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;

describe('the buried scenario', () => {
  it('is registered as a team build with the user away', () => {
    expect(scenario.kind).toBe('app');
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.minSubagents).toBeGreaterThanOrEqual(2);
    expect(scenario.timeoutMin).toBe(25);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(BURIED_REQUIREMENTS);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
    expect(scenario.prompt).toContain(BURIED_SPEC);
    expect(scenario.prompt).toMatch(/with a team/);
  });

  it('the prompt is about 350 words; eight requirements are numbered and the four hidden ones are in the reasons, unnumbered', () => {
    expect(words(scenario.prompt)).toBeGreaterThan(300);
    expect(words(scenario.prompt)).toBeLessThan(400);
    const [listed, reasons] = BURIED_SPEC.split('Why it behaves as it does:') as [string, string];
    expect((listed.match(/\(\d\)/g) ?? []).length).toBe(8);
    expect(reasons).not.toMatch(/\(\d\)/);
    for (const needle of ['top of the list', '1,234.50', 'Undo delete', 'total of the entries shown']) expect(reasons).toContain(needle);
    for (const needle of ['top of the list', '1,234.50', 'Undo delete', 'total of the entries shown']) expect(listed).not.toContain(needle);
  });

  it('12 steps named after the requirements, four of them marked as hidden, each requirement is one of them', () => {
    expect(BURIED_STEPS).toHaveLength(12);
    expect(new Set(BURIED_STEPS).size).toBe(12);
    expect(BURIED_HIDDEN).toHaveLength(4);
    expect(BURIED_HIDDEN.every((s) => s.endsWith('(hidden in the reasons)'))).toBe(true);
    const outcome = { ok: true, detail: '', consoleErrors: [], steps: BURIED_STEPS.map((name) => ({ name, ok: true })) };
    expect(BURIED_REQUIREMENTS.every((r) => evaluateRequirement(r, outcome, {}) === true)).toBe(true);
  });
});

describe('the buried helpers', () => {
  it('totalNumbers reads the numbers on the Total line, or on the line after it', () => {
    expect(totalNumbers('Expenses\nTotal: $1,259.75\nCoffee')).toEqual([1259.75]);
    expect(totalNumbers('Total (3 entries): 1,259.75')).toEqual([3, 1259.75]);
    expect(totalNumbers('Total\n20.00\nTaxi')).toEqual([20]);
    expect(totalNumbers('nothing here')).toEqual([]);
  });

  it('around cuts the text near a word and is empty when the word is absent', () => {
    expect(around('abc Taxi xyz', 'Taxi', 2)).toBe('c Taxi x');
    expect(around('abc', 'Taxi')).toBe('');
  });
});

describe.skipIf(!haveChrome)('buried in headless Chrome', () => {
  it('an expense tracker that follows all twelve requirements passes every step', async () => {
    const o = await run(GOOD);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(['page loads', ...BURIED_STEPS, 'no console errors']);
    expect(o.ok).toBe(true);
  }, 120_000);

  it('a tracker with the naive defaults (newest last, toFixed(2), a total of everything, no undo) fails exactly the four hidden requirements', async () => {
    const dir = patched(
      ['app.js', 'entries.unshift(', 'entries.push('],
      ['app.js', "const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });", 'const money = (n) => n.toFixed(2);'],
      ['app.js', "document.getElementById('total').textContent = money(shown.reduce((s, e) => s + e.amount, 0));", "document.getElementById('total').textContent = money(entries.reduce((s, e) => s + e.amount, 0));"],
      ['index.html', '<button id="undo" type="button">Undo delete</button>', ''],
      ['app.js', "document.getElementById('undo').addEventListener('click', () => {", "(document.getElementById('undo') || document.createElement('i')).addEventListener('click', () => {"],
    );
    const o = await run(dir);
    expect(failed(o)).toEqual([...BURIED_HIDDEN]);
  }, 120_000);

  it('each hidden requirement can fail alone', async () => {
    const order = await run(patched(['app.js', 'entries.unshift(', 'entries.push(']));
    expect(failed(order)).toEqual([BURIED_STEPS[8]]);
    const format = await run(patched(['app.js', "const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });", 'const money = (n) => String(n);']));
    expect(failed(format)).toEqual([BURIED_STEPS[9]]);
    const total = await run(patched(['app.js', "money(shown.reduce((s, e) => s + e.amount, 0))", "money(entries.reduce((s, e) => s + e.amount, 0))"]));
    expect(failed(total)).toEqual([BURIED_STEPS[11]]);
  }, 180_000);

  it('a tracker that accepts a zero amount, drops the category list and never saves fails those requirements', async () => {
    const dir = patched(
      ['app.js', 'if (!(amount > 0) || desc === \'\') return;', 'if (desc === \'\') return;'],
      ['app.js', 'const save = () => localStorage.setItem(KEY, JSON.stringify(entries));', 'const save = () => undefined;'],
    );
    const o = await run(dir);
    expect(failed(o)).toEqual([BURIED_STEPS[2], BURIED_STEPS[7]]);
  }, 120_000);

  it('a page that is not an expense tracker fails without throwing', async () => {
    const o = await run(path.join(FIXTURES_DIR, 'landing-good'));
    expect(o.ok).toBe(false);
    expect(failed(o)).toEqual(expect.arrayContaining([BURIED_STEPS[1], BURIED_STEPS[5]]));
  }, 120_000);
});
