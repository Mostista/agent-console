/** Runs the scenario interaction checks against hand-written reference apps in headless Chrome (skipped when Chrome is not installed). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { scenarioById } from './scenarios.js';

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
