/**
 * Scenario `chain` (docs/cycle4-plan.md H3): its registration, the dependency table, and the 23-step check against a good list app and patched copies of it
 * that break one feature each (a stale filter, an export that ignores the filter, an unquoted CSV, an undo history kept in memory, no edit at all).
 * A failure at step k must fail every step that builds on it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { CHAIN_DEFS, CHAIN_IDS, CHAIN_REQUIREMENTS, CHAIN_STEPS, chainDependents, chainStepName, type ChainId } from './chain.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { evaluateRequirement } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
const dirs: string[] = [];
afterAll(() => host.close());
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const scenario = scenarioById('chain')!;
const GOOD = path.join(FIXTURES_DIR, 'chain-good');
const run = (dir: string) => checkApp(host, dir, scenario.interact!);
const failed = (o: Awaited<ReturnType<typeof run>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);
const names = (ids: readonly ChainId[]): string[] => ids.map(chainStepName);

/** A copy of the good app with one patch per [file, from, to]; throws when a `from` is not in the file. */
function patched(...patches: [string, string, string][]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-'));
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

describe('the chain scenario', () => {
  it('is registered as a team build of a seedless app with the user away', () => {
    expect(scenario.kind).toBe('app');
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.minSubagents).toBeGreaterThanOrEqual(2);
    expect(scenario.timeoutMin).toBe(25);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(CHAIN_REQUIREMENTS);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
    expect(scenario.prompt).toMatch(/with a team/);
    for (const word of ['edit', 'filter', 'CSV', 'Undo', 'reload', 'localStorage', 'Delete']) expect(scenario.prompt).toContain(word);
  });

  it('has about 20 uniquely named steps; each says what it needs, and every need is an earlier step', () => {
    expect(CHAIN_STEPS.length).toBeGreaterThanOrEqual(20);
    expect(CHAIN_STEPS.length).toBeLessThanOrEqual(25);
    expect(new Set(CHAIN_STEPS).size).toBe(CHAIN_STEPS.length);
    CHAIN_IDS.forEach((id, i) => {
      const needs = (CHAIN_DEFS[id].needs as readonly string[]);
      for (const n of needs) expect(CHAIN_IDS.indexOf(n as ChainId)).toBeLessThan(i);
      if (needs.length > 0) expect(chainStepName(id)).toContain('(needs: ');
      else expect(chainStepName(id)).not.toContain('needs');
    });
    const outcome = { ok: true, detail: '', consoleErrors: [], steps: CHAIN_STEPS.map((name) => ({ name, ok: true })) };
    expect(CHAIN_REQUIREMENTS.filter((r) => r.startsWith('step:')).every((r) => evaluateRequirement(r, outcome, {}) === true)).toBe(true);
  });

  it('dependents are transitive: a break at edit reaches the reload and undo-history steps', () => {
    expect(chainDependents('edit')).toEqual(expect.arrayContaining(['pos', 'fnew', 'fold', 'expe', 'ued', 'umany', 'ufl', 'rl', 'url1', 'url2']));
    expect(chainDependents('add')).toHaveLength(CHAIN_IDS.length - 1);
    expect(chainDependents('url2')).toEqual([]);
  });
});

describe.skipIf(!haveChrome)('chain in headless Chrome', () => {
  it('a list app that gets all six features right passes every step', async () => {
    const o = await run(GOOD);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(['page loads', ...CHAIN_STEPS, 'no console errors']);
    expect(o.ok).toBe(true);
  }, 240_000);

  it('a filter that looks at the text an item was added with fails the two filter-on-edit steps only', async () => {
    const dir = patched(
      ['app.js', 'state.items.push({ id: state.next++, text: t });', 'state.items.push({ id: state.next++, text: t, orig: t });'],
      ['app.js', 'if (!it.text.toLowerCase().includes(filter.toLowerCase())) return;', 'if (!(it.orig || it.text).toLowerCase().includes(filter.toLowerCase())) return;'],
    );
    const o = await run(dir);
    expect(failed(o)).toEqual(names(['fnew', 'fold']));
    expect(o.steps.find((s) => s.name === chainStepName('fold'))?.detail).toMatch(/^blocked: /);
  }, 240_000);

  it('an export that ignores the filter fails the filtered-export steps; the edited-export step is blocked by it', async () => {
    const dir = patched(['app.js', 'const shown = state.items.filter((it) => it.text.toLowerCase().includes(filter.toLowerCase()));', 'const shown = state.items;']);
    const o = await run(dir);
    expect(failed(o)).toEqual(names(['expf', 'expe']));
    expect(o.steps.find((s) => s.name === chainStepName('expe'))?.detail).toMatch(/^blocked: "export of the filtered view has only/);
  }, 240_000);

  it('a CSV that does not quote a comma or a quote fails the quoting step and what builds on the filtered export', async () => {
    const dir = patched(['app.js', "(/[\",\\n]/.test(s) ? '\"' + s.replace(/\"/g, '\"\"') + '\"' : s)", 's']);
    const o = await run(dir);
    expect(failed(o)).toEqual(names(['csvq', 'expf', 'expe']));
  }, 240_000);

  it('an undo history kept in memory fails the two after-reload undo steps only', async () => {
    const dir = patched(['app.js', "const save = () => localStorage.setItem(KEY, JSON.stringify(state));", "const save = () => localStorage.setItem(KEY, JSON.stringify({ items: state.items, next: state.next }));"]);
    const o = await run(dir);
    expect(failed(o)).toEqual(names(['url1', 'url2']));
  }, 240_000);

  it('a page with no way to edit fails the edit step and every step that builds on it, the rest still pass', async () => {
    const dir = patched(['app.js', "li.append(span, ' ', ed, ' ', del);", "li.append(span, ' ', del);"]);
    const o = await run(dir);
    const down = ['edit' as ChainId, ...chainDependents('edit')];
    expect(failed(o)).toEqual(names(CHAIN_IDS.filter((id) => down.includes(id))));
    expect(o.steps.find((s) => s.name === chainStepName('add'))?.ok).toBe(true);
    expect(o.steps.find((s) => s.name === chainStepName('umany'))?.detail).toMatch(/^blocked: /);
  }, 240_000);

  it('an undo that only covers adds fails the delete and edit undo steps and what builds on them', async () => {
    const dir = patched(
      ['app.js', "del.addEventListener('click', () => { record(); ", "del.addEventListener('click', () => { "],
      ['app.js', 'if (t) { record(); state.items', 'if (t) { state.items'],
    );
    const o = await run(dir);
    const down = new Set<ChainId>(['udel', 'ued', ...chainDependents('udel'), ...chainDependents('ued')]);
    expect(failed(o)).toEqual(names(CHAIN_IDS.filter((id) => down.has(id))));
  }, 240_000);

  // Regression fixture (.tmp/c5/multi-failures.md A1): a list app from a multi-4 run that shows its export as a one-column CSV in a text area
  // (header `text`, no comma in the edited, filtered view); the check used to reject it for having no comma.
  it('a list app that shows a one-column CSV in a text area passes every step', async () => {
    const o = await run(path.join(FIXTURES_DIR, 'chain-onecol'));
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  }, 240_000);

  it('a page that is not a list fails at the first step without throwing', async () => {
    const o = await run(path.join(FIXTURES_DIR, 'landing-good'));
    expect(o.ok).toBe(false);
    expect(failed(o)[0]).toBe(chainStepName('add'));
  }, 240_000);
});
