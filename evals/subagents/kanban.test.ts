/** Scenario `kanban` (docs/cycle3-plan.md H1 a): its registration, and the 18-step check against a good, an alternative and a broken reference board in headless Chrome. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { KANBAN_REQUIREMENTS, KANBAN_STEPS } from './kanban.js';
import { evaluateRequirement } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
afterAll(() => host.close());

const scenario = scenarioById('kanban')!;
const run = (fixture: string) => checkApp(host, path.isAbsolute(fixture) ? fixture : path.join(FIXTURES_DIR, fixture), scenario.interact!);
const failed = (o: Awaited<ReturnType<typeof run>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A temp copy of a fixture with one patch per [file, from, to]; throws when a `from` is not in the file. */
function patched(fixture: string, ...patches: [string, string, string][]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-'));
  dirs.push(dir);
  fs.cpSync(path.join(FIXTURES_DIR, fixture), dir, { recursive: true });
  for (const [file, from, to] of patches) {
    const f = path.join(dir, file);
    const text = fs.readFileSync(f, 'utf8');
    if (!text.includes(from)) throw new Error(`${from} is not in ${file}`);
    fs.writeFileSync(f, text.replace(from, to));
  }
  return dir;
}

describe('the kanban scenario', () => {
  it('is registered as a team build with the user away, like team-shared', () => {
    expect(scenario.kind).toBe('app');
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.minSubagents).toBeGreaterThanOrEqual(2);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(KANBAN_REQUIREMENTS);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
    expect(scenario.prompt).toMatch(/Build it with a team/);
    expect(scenario.prompt).toMatch(/Check the result yourself before telling me it is done/);
    expect(scenario.prompt).toMatch(/To do, Doing and Done/);
  });

  it('has at least 14 named steps; every requirement is one of them or a file pattern', () => {
    expect(KANBAN_STEPS.length).toBeGreaterThanOrEqual(14);
    expect(new Set(KANBAN_STEPS).size).toBe(KANBAN_STEPS.length);
    for (const edge of ['an empty title is refused', 'a move keeps the other cards in order', 'search is case-insensitive', 'search survives a reload', 'due-date sort puts undated cards last', 'deleting the last card of a column leaves an empty-state text', 'no console errors']) {
      expect(KANBAN_STEPS).toContain(edge);
    }
    const outcome = { ok: true, detail: '', consoleErrors: [], steps: KANBAN_STEPS.map((name) => ({ name, ok: true })) };
    expect(KANBAN_REQUIREMENTS.filter((r) => r.startsWith('step:')).every((r) => evaluateRequirement(r, outcome, {}) === true)).toBe(true);
  });
});

describe.skipIf(!haveChrome)('kanban in headless Chrome', () => {
  it('a board with arrow buttons, an Edit button and a sort button passes every step', async () => {
    const o = await run('kanban-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(['page loads', ...KANBAN_STEPS]);
    expect(o.ok).toBe(true);
  }, 90_000);

  it('a board with drag and drop, a double-click edit, a sort select and a different empty text passes too', async () => {
    const o = await run('kanban-alt');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.steps.find((s) => s.name === 'move a card right')?.detail).toBe('via drag');
    expect(o.steps.find((s) => s.name === 'edit a card title in place')?.detail).toBe('via double-click');
    expect(o.steps.find((s) => s.name === 'due-date sort puts undated cards last')?.detail).toBe('via select');
  }, 90_000);

  it('a board with a case-sensitive search and no empty-state text fails exactly those two steps', async () => {
    const o = await run('kanban-broken');
    expect(o.ok).toBe(false);
    expect(failed(o)).toEqual(['search is case-insensitive', 'deleting the last card of a column leaves an empty-state text']);
  }, 90_000);

  // Regression fixtures: correct boards built in the multi-N runs of 2026-11-10 that the check used to fail (.tmp/c5/multi-failures.md A2 to A4).
  it('a board whose card titles are always-editable text boxes passes every step', async () => {
    const o = await run('kanban-inputs');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.find((s) => s.name === 'edit a card title in place')?.detail).toBe('via always editable');
    expect(o.ok).toBe(true);
  }, 90_000);

  it('a board whose titles are contenteditable="plaintext-only" passes every step', async () => {
    const o = await run('kanban-plaintext');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.find((s) => s.name === 'edit a card title in place')?.detail).toBe('via always editable');
    expect(o.ok).toBe(true);
  }, 90_000);

  it('a board whose "← Prev" button has the aria-label \'Move "Buy milk" to Doing\' passes every step', async () => {
    const o = await run('kanban-arialabel');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  }, 90_000);

  it('a board with input titles whose cards do not move fails the move steps', async () => {
    const dir = patched(
      'kanban-inputs',
      ['app.js', 'function move(card, delta) {', 'function move(card, delta) { return;'],
      ['app.js', 'if (card && card.status !== box.dataset.status) {', 'if (false) {'],
    );
    const o = await run(dir);
    expect(o.ok).toBe(false);
    expect(failed(o)).toEqual(expect.arrayContaining(['move a card right', 'move a card right again and back left']));
    expect(failed(o)).not.toContain('add a card with a title');
  }, 90_000);

  it('a page that is not a board fails at the first step, not by crashing', async () => {
    const o = await run('todo-good');
    expect(o.ok).toBe(false);
    expect(failed(o)[0]).toBe('three columns To do, Doing and Done');
  }, 90_000);
});
