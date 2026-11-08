/** Scenario `team-shared` (docs/cycle2-plan.md T-F): the CSV helpers, the scenario's registration, and the browser check against reference apps in headless Chrome. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserHost, checkApp } from './app-check.js';
import { checkRoundTrip, parseCsv, recordFor, tagsIn, toCsv } from './csv.js';
import { scenarioById, scenarioCategories } from './registry.js';
import { SHARED_IMPORT_CSV, SHARED_IMPORT_ROWS, SHARED_NOTES, TEAM_SHARED_REQUIREMENTS } from './scenarios.js';
import { evaluateRequirement } from './metrics.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
afterAll(() => host.close());

const scenario = scenarioById('team-shared')!;
const run = (fixture: string) => checkApp(host, path.join(FIXTURES, fixture), scenario.interact!);
const failed = (o: Awaited<ReturnType<typeof run>>): string[] => o.steps.filter((s) => !s.ok && !s.soft).map((s) => s.name);

describe('CSV helpers', () => {
  it('parses quoted cells, doubled quotes, embedded newlines, CRLF, a BOM and blank lines', () => {
    const text = '﻿title,body,tags\r\n"Say ""hi"", ok","line 1\nline 2",a;b\r\n\r\nplain,,c\r\n';
    expect(parseCsv(text)).toEqual([
      ['title', 'body', 'tags'],
      ['Say "hi", ok', 'line 1\nline 2', 'a;b'],
      ['plain', '', 'c'],
    ]);
  });

  it('keeps a last row that has no trailing newline and an empty last cell', () => {
    expect(parseCsv('a,b\nc,')).toEqual([
      ['a', 'b'],
      ['c', ''],
    ]);
    expect(parseCsv('')).toEqual([]);
  });

  it('toCsv quotes only where needed and parseCsv reads it back (the round trip of the fixture file)', () => {
    const rows = [['title', 'body'], ['a, b', 'say "x"'], ['plain', 'two\nlines']];
    const text = toCsv(rows);
    expect(text).toContain('"a, b","say ""x"""');
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv(SHARED_IMPORT_CSV)).toHaveLength(4);
    expect(parseCsv(SHARED_IMPORT_CSV)[0]).toEqual(['title', 'body', 'tags']);
  });

  it('tagsIn splits on ; , and |, lower-cases and drops a leading #', () => {
    expect(tagsIn('Home; #Work |  Fun,x')).toEqual(['home', 'work', 'fun', 'x']);
    expect(tagsIn('')).toEqual([]);
  });

  it('recordFor finds the data row by title, never the header, whatever the column order', () => {
    const rows = parseCsv('tags,title\nhome,Call the plumber\n');
    expect(recordFor(rows, 'call the plumber')).toEqual(['home', 'Call the plumber']);
    expect(recordFor(rows, 'title')).toBeUndefined();
    expect(recordFor(rows, 'nobody')).toBeUndefined();
  });

  it('checkRoundTrip reports missing rows and rows whose tag was lost', () => {
    const all = [...SHARED_NOTES, ...SHARED_IMPORT_ROWS];
    const good = toCsv([['title', 'body', 'tags'], ...all.map((n) => [n.title, '', n.tag])]);
    expect(checkRoundTrip(good, all)).toEqual({ missing: [], untagged: [], records: 5 });
    const lossy = toCsv([['title', 'body', 'tags'], ...all.map((n, i) => [n.title, '', i === 2 ? '' : n.tag]), ]).replace('Book dentist,,health\n', '');
    const r = checkRoundTrip(lossy, all);
    expect(r.missing).toEqual(['Book dentist']);
    expect(r.untagged).toEqual(['Renew passport']);
    // tags in another column order or in a quoted multi-tag cell are still found
    expect(checkRoundTrip('tags,title\n"x;home",Call the plumber\n', [{ title: 'Call the plumber', tag: 'home' }])).toEqual({ missing: [], untagged: [], records: 1 });
  });
});

describe('the team-shared scenario', () => {
  it('is registered like team: a team build, the user away, the autonomy criteria', () => {
    expect(scenario.kind).toBe('app');
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(TEAM_SHARED_REQUIREMENTS);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
    expect(scenario.prompt).toMatch(/Build it with a team/);
    expect(scenario.prompt).toMatch(/Check the result yourself before telling me it is done/);
    expect(scenario.prompt).toMatch(/ONE shared notes store/);
  });

  it('every requirement is a step the interaction runs or a file pattern', () => {
    const steps = TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:')).map((r) => r.slice(5));
    expect(steps).toHaveLength(9);
    expect(steps).toContain('no console errors');
    expect(TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('re:'))).toEqual(['re:localStorage']);
    // a requirement is met when its step passed
    const outcome = { ok: true, detail: '', consoleErrors: [], steps: steps.map((name) => ({ name, ok: true })) };
    expect(TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:')).every((r) => evaluateRequirement(r, outcome, {}) === true)).toBe(true);
  });
});

describe.skipIf(!haveChrome)('team-shared in headless Chrome', () => {
  it('a working app (text-box filter, blob export, file input) passes every step', async () => {
    const o = await run('team-shared-good');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual(expect.arrayContaining(TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:')).map((r) => r.slice(5))));
    expect(o.ok).toBe(true);
  }, 60_000);

  it('a differently built app (select filter, data-URL export, Import button with a file chooser) passes too', async () => {
    const o = await run('team-shared-alt');
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.steps.find((s) => s.name === 'tag filter shows only the matching note')?.detail).toBe('via select');
  }, 60_000);

  it('an export that only holds the filtered notes and drops the tags fails the export and round-trip steps', async () => {
    const o = await run('team-shared-broken');
    expect(o.ok).toBe(false);
    expect(failed(o)).toEqual(expect.arrayContaining(['export gives a CSV with both notes', 'export after import has the imported rows (round trip)']));
    // the tag filter and the import themselves work in that app
    expect(failed(o)).not.toContain('tag filter shows only the matching note');
    expect(failed(o)).not.toContain('imports a 3-row CSV file');
  }, 60_000);

  it('an app that is not there fails at the first step, not by crashing', async () => {
    const o = await run('todo-good');
    expect(o.ok).toBe(false);
    expect(failed(o)[0]).toBe('add two notes with different tags');
  }, 60_000);
});
