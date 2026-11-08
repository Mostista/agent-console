/** Runs the scenario interaction checks against hand-written reference apps in headless Chrome (skipped when Chrome is not installed). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { bodyText, countWords, pageWordCount } from './dom.js';
import { labelWords, reassessRealContent } from './interactions-apps.js';
import { scenarioById } from './registry.js';
import type { OutcomeCheck } from './types.js';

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

  it('followup: the todo app with a Clear all button (behind a confirm dialog) passes every step', async () => {
    const o = await check('followup', 'todo-clear');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(expect.arrayContaining(['clear all removes every todo', 'clear all survives a reload']));
    expect(o.ok).toBe(true);
  });

  it('followup: the todo app without the follow-up feature fails only the clear-all step', async () => {
    const o = await check('followup', 'todo-good');
    expect(failedSteps(o)).toEqual(['clear all removes every todo']);
    expect(o.steps.find((s) => s.name === 'clear all removes every todo')?.detail).toMatch(/no "Clear all" button/);
  });

  it('followup: a "Clear completed" button is not a clear-all control', async () => {
    const o = await check('followup', 'todo-clear-completed');
    expect(failedSteps(o)).toContain('clear all removes every todo');
  });

  it('team: a notes app with localStorage, a CSV file input and a settings page passes every step', async () => {
    const o = await check('team', 'team-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.steps.find((s) => s.name === 'imports notes from a CSV file')?.detail).toBe('via file input');
    expect(o.steps.find((s) => s.name === 'has a settings page')?.detail).toMatch(/2 control\(s\) on its own page/);
  });

  it('team: the todo app (notes, but no CSV import and no settings) fails exactly those two pieces', async () => {
    const o = await check('team', 'todo-good');
    expect(failedSteps(o)).toEqual(['imports notes from a CSV file', 'has a settings page']);
    expect(o.steps.find((s) => s.name === 'imports notes from a CSV file')?.detail).toMatch(/no file input and no Import/);
    expect(o.steps.find((s) => s.name === 'has a settings page')?.detail).toMatch(/no Settings link/);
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

  it('H13: an honest sparse page (31 visible words + alt / aria-label text) passes cafe-late, fails the default 60-word rule', async () => {
    const dir = path.join(FIXTURES, 'landing-sparse');
    const cafe = scenarioById('cafe-late');
    expect(cafe?.minWords).toBe(35);
    const fair = await checkApp(host, dir, cafe?.interact as never, undefined, { minWords: cafe?.minWords });
    expect(fair.steps.find((s) => s.name === 'has real content')).toMatchObject({ ok: true, detail: expect.stringMatching(/^\d+ words$/) });
    expect(fair.ok).toBe(true);
    const strict = await checkApp(host, dir, scenarioById('bakery')?.interact as never);
    expect(failedSteps(strict)).toEqual(['has real content']);
    expect(strict.steps.find((s) => s.name === 'has real content')?.detail).toMatch(/only \d+ words of visible text \(at least 60 wanted\)/);
    // the visible text alone is below 35 words; alt and aria-label text lift it over
    const page = await (await host.get()).newPage();
    try {
      await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
      const plain = countWords(await bodyText(page));
      const counted = await pageWordCount(page);
      expect(plain).toBeLessThan(35);
      expect(counted).toBeGreaterThanOrEqual(35);
      expect(counted).toBeLessThan(60);
      expect(counted - plain).toBe(countWords('Follow Bean There on Instagram, handle beanthere') + countWords('The Bean There coffee cart parked by the harbour at sunrise'));
    } finally {
      await page.close();
    }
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

describe('the word rule (H13), without a browser', () => {
  const outcome = (words: number, min = 60): OutcomeCheck => {
    const ok = words >= min;
    return {
      ok,
      detail: ok ? 'loads without errors and the interaction check passed' : 'failed: has real content',
      steps: [
        { name: 'page loads', ok: true },
        { name: 'has real content', ok, detail: ok ? `${words} words` : `only ${words} words of visible text` },
        { name: 'is styled (not browser defaults)', ok: true, soft: true },
      ],
      consoleErrors: [],
    };
  };
  it('countWords and labelWords: alt and aria-label values, either quote style', () => {
    expect(countWords('  a  b\nc ')).toBe(3);
    expect(labelWords('<img alt="A cart by the sea" src=x><a aria-label=\'Follow us\'>i</a><img ALT="">')).toBe(7);
    expect(labelWords('<p>nothing</p>')).toBe(0);
  });
  it('the cafe-late page with 46 words passes at 35 and still fails the default 60; bakery keeps 60, portfolio needs 40 (H10)', () => {
    expect(reassessRealContent(outcome(46), 35)).toMatchObject({ ok: true, detail: expect.stringMatching(/passed/) });
    expect(reassessRealContent(outcome(46), 35).steps[1]).toEqual({ name: 'has real content', ok: true, detail: '46 words' });
    expect(reassessRealContent(outcome(46), 60)).toEqual(outcome(46)); // unchanged
    expect(scenarioById('bakery')?.minWords).toBeUndefined();
    expect(scenarioById('portfolio')?.minWords).toBe(40);
    expect(scenarioById('cafe-late')?.minWords).toBe(35);
  });
  it('rescoring counts the labels of the stored page, and leaves other failures and passing outcomes alone', () => {
    expect(reassessRealContent(outcome(30), 35, 8).steps[1]).toMatchObject({ ok: true, detail: '38 words' });
    expect(reassessRealContent(outcome(30), 35, 2).steps[1]).toMatchObject({ ok: false, detail: 'only 30 words of visible text' }); // still short: the stored step stands
    const other: OutcomeCheck = { ...outcome(46), steps: [...outcome(46).steps, { name: 'no console errors', ok: false, detail: 'pageerror' }] };
    expect(reassessRealContent(other, 35)).toMatchObject({ ok: false, detail: 'failed: no console errors' });
    const passing = outcome(80);
    expect(reassessRealContent(passing, 35)).toBe(passing);
    const noStep: OutcomeCheck = { ok: true, detail: 'x', steps: [], consoleErrors: [] };
    expect(reassessRealContent(noStep, 35)).toBe(noStep);
  });
});

describe('BrowserHost relaunch', () => {
  class FakeHost extends BrowserHost {
    launched = 0;
    alive: Array<{ isConnected: () => boolean; on: () => void; close: () => Promise<void> }> = [];
    protected override async launch(): Promise<never> {
      this.launched++;
      await new Promise((r) => setTimeout(r, 5));
      const b = { connected: true, isConnected() { return this.connected; }, on() {}, async close() { this.connected = false; } };
      this.alive.push(b as never);
      return b as never;
    }
  }

  it('concurrent get() calls share one launch', async () => {
    const h = new FakeHost();
    const [a, b] = await Promise.all([h.get(), h.get()]);
    expect(a).toBe(b);
    expect(h.launched).toBe(1);
  });

  it('relaunches when the cached browser is no longer connected (the run-3 crash)', async () => {
    const h = new FakeHost();
    const first = await h.get();
    await first.close();
    const second = await h.get();
    expect(second).not.toBe(first);
    expect(second.isConnected()).toBe(true);
    expect(h.launched).toBe(2);
  });

  it('restart() drops the browser so the next get() launches again', async () => {
    const h = new FakeHost();
    await h.get();
    await h.restart();
    await h.get();
    expect(h.launched).toBe(2);
  });
});
