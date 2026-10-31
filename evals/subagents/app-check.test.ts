/** Runs the scenario interaction checks against hand-written reference apps in headless Chrome (skipped when Chrome is not installed). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { scenarioById } from './registry.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
afterAll(() => host.close());

function check(scenarioId: string, fixture: string) {
  const scenario = scenarioById(scenarioId);
  if (!scenario?.interact) throw new Error(`no interaction for ${scenarioId}`);
  return checkApp(host, path.join(FIXTURES, fixture), scenario.interact);
}

const failedSteps = (o: Awaited<ReturnType<typeof check>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);

describe.skipIf(!haveChrome)('app checks in headless Chrome', () => {
  it('todo: a working app passes every step', async () => {
    const o = await check('todo', 'todo-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.files).toEqual({ index: true, styles: true, app: true });
  });

  it('todo: a broken app fails persistence, deletion and the console-error check', async () => {
    const o = await check('todo', 'todo-broken');
    expect(o.ok).toBe(false);
    expect(failedSteps(o)).toEqual(expect.arrayContaining(['todos survive a reload (localStorage)', 'delete a todo', 'no console errors']));
    expect(o.consoleErrors.join(' ')).toMatch(/pageerror|missing/i);
  });

  it('todo: a differently built app (div rows, click-to-toggle, + and × buttons, inline script) passes too', async () => {
    const o = await check('todo', 'todo-alt');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.files?.styles).toBe(false);
  });

  it('tip: a working calculator shows 57.50 and 22.00', async () => {
    const o = await check('tip', 'tip-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('tip: a calculator with a dropdown tip and a Calculate button passes too', async () => {
    const o = await check('tip', 'tip-alt');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('pomodoro: counts down within 2 s, pauses, resets', async () => {
    const o = await check('pomodoro', 'pomodoro-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('palette: 5 codes, a new palette each time, click copies the hex', async () => {
    const o = await check('palette', 'palette-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('palette: 3 swatches and no copying fails', async () => {
    const o = await check('palette', 'palette-broken');
    expect(o.ok).toBe(false);
    expect(failedSteps(o)).toEqual(expect.arrayContaining(['generate shows 5 hex codes', 'clicking a swatch copies its hex code']));
  });

  it('counter: + - Reset work and rounded buttons are seen', async () => {
    const o = await check('counter-rounded', 'counter-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.steps.find((s) => s.name === 'all buttons are rounded')?.ok).toBe(true);
  });

  it('counter: square buttons fail only the rounded step', async () => {
    const o = await check('counter-rounded', 'counter-square');
    expect(failedSteps(o)).toEqual(['all buttons are rounded']);
    expect(o.steps.find((s) => s.name === 'all buttons are rounded')?.detail).toMatch(/square button/);
  });

  it('dice: 1-6 each roll, a history of five, orange button', async () => {
    const o = await check('dice', 'dice-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('quote: New quote cycles through different quotes', async () => {
    const o = await check('perm-default', 'quote-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  });

  it('landing page: a real page passes, an empty one with a script error fails', async () => {
    const good = await check('bakery', 'landing-good');
    expect(good.steps.filter((s) => !s.ok)).toEqual([]);
    expect(good.ok).toBe(true);
    const bad = await check('bakery', 'landing-bad');
    expect(bad.ok).toBe(false);
    expect(failedSteps(bad)).toEqual(expect.arrayContaining(['has a main heading', 'has several sections', 'has real content', 'no console errors']));
  });

  it('an empty folder fails with a clear reason', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-empty-'));
    try {
      const scenario = scenarioById('todo');
      const o = await checkApp(host, dir, scenario?.interact as never);
      expect(o.ok).toBe(false);
      expect(o.detail).toMatch(/index\.html was not created/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
