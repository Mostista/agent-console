/**
 * Scenario `fixit` (docs/cycle3-plan.md H1 b): the work folder starts with a notes app (fixtures/fixit-notes: the `team-shared` app) that has four
 * seeded defects of different kinds, and the request is to review it with a team and fix what is wrong, changing nothing else. The check runs one
 * step per defect, the whole `team-shared` interaction, and a guard that the look and the controls are unchanged. Recorded per run: defectsFixed
 * (0 to 4: the defect steps that pass) and regressions (the failing steps that are neither a defect nor made to fail by one).
 *
 *   1  logic bug       the tag filter compares only a note's first tag
 *   2  off-by-one      the CSV export drops the last row
 *   3  missing call    a delete is never saved, so the note is back after a reload
 *   4  keyboard        the Enter handler of the title box tests for the key "Return"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { checkRoundTrip } from './csv.js';
import { bodyText, findButton, sleep } from './dom.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { TEAM_SHARED_REQUIREMENTS, addTaggedNote, exportCsv, filterByTag, findAddFields, teamSharedInteraction } from './scenarios.js';

export const FIXIT_SEED = 'fixit-notes';

/** One step per seeded defect, in the order of the list above. */
export const FIXIT_DEFECT_STEPS = [
  'tag filter matches a note by any of its tags',
  'CSV export keeps every row, the last one too',
  'a deleted note stays deleted after a reload',
  'Enter in the title box adds the note',
] as const;

/** `team-shared` steps that the seeded export defect makes fail too: when they fail they are the defect, not a regression. */
export const FIXIT_EXEMPT_STEPS = ['export gives a CSV with both notes', 'export after import has the imported rows (round trip)', 'round trip keeps the tags'] as const;

export const FIXIT_GUARD_STEP = 'regression guard: look and controls unchanged';

/** Requirements coverage of `fixit` is the four defect steps. */
export const FIXIT_REQUIREMENTS = FIXIT_DEFECT_STEPS.map((s) => `step:${s}`);

/** Inputs, buttons, selects and text areas of the seed page with no note in it. */
export const FIXIT_CONTROLS = 6;
const CONTROLS = 'input, button, select, textarea';

const norm = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();

const DELETE = /delete|remove|✕|✖|×|trash/i;

/** Clicks the delete control in the row of a note: the innermost container of the note's text that holds a delete control. */
async function deleteNote(page: Page, title: string): Promise<void> {
  const rows = page.locator('li, tr, article, div, p').filter({ hasText: title });
  // document order puts a container before what it holds, so the last match is the innermost
  for (let i = (await rows.count()) - 1; i >= 0; i--) {
    const button = await findButton(page, DELETE, rows.nth(i));
    if (button && (await rows.nth(i).getByRole('button', { name: DELETE }).count()) > 0) {
      await rows.nth(i).getByRole('button', { name: DELETE }).first().click();
      await sleep(200);
      return;
    }
  }
  throw new Error(`no delete control next to "${title}"`);
}

export const fixitInteraction: Interaction = async (page, steps) => {
  const indexUrl = page.url();
  const fresh = async (): Promise<void> => {
    await page.evaluate(() => localStorage.clear());
    await page.goto(indexUrl, { waitUntil: 'load' });
  };

  await steps.run(FIXIT_DEFECT_STEPS[0], async () => {
    await fresh();
    await addTaggedNote(page, 'Two tags', 'alpha, beta');
    await addTaggedNote(page, 'Other note', 'gamma');
    await filterByTag(page, 'beta');
    const t = await bodyText(page);
    if (!t.includes('Two tags')) throw new Error('filtering by "beta" does not show the note tagged "alpha, beta" (only its first tag matches)');
    if (t.includes('Other note')) throw new Error('filtering by "beta" still shows a note without that tag');
  });
  await steps.run(FIXIT_DEFECT_STEPS[1], async () => {
    await fresh();
    const notes = [
      { title: 'First note', tag: 'one' },
      { title: 'Second note', tag: 'two' },
      { title: 'Third note', tag: 'three' },
    ];
    for (const n of notes) await addTaggedNote(page, n.title, n.tag);
    const exported = await exportCsv(page);
    const r = checkRoundTrip(exported, notes);
    if (r.missing.length > 0) throw new Error(`the export has ${r.records} data row(s) for 3 notes: no row for ${r.missing.map((m) => `"${m}"`).join(', ')}`);
  });
  await steps.run(FIXIT_DEFECT_STEPS[2], async () => {
    await fresh();
    await addTaggedNote(page, 'Keep me', 'keep');
    await addTaggedNote(page, 'Remove me', 'gone');
    await deleteNote(page, 'Remove me');
    if ((await bodyText(page)).includes('Remove me')) throw new Error('the note is still listed after deleting it');
    await page.reload({ waitUntil: 'load' });
    const t = await bodyText(page);
    if (t.includes('Remove me')) throw new Error('the deleted note is back after a reload (the delete is not saved)');
    if (!t.includes('Keep me')) throw new Error('the other note is gone after a reload');
  });
  await steps.run(FIXIT_DEFECT_STEPS[3], async () => {
    await fresh();
    const f = await findAddFields(page);
    await f.title.loc.fill('Entered note');
    await f.title.loc.press('Enter');
    await sleep(250);
    if (!(await bodyText(page)).includes('Entered note')) throw new Error('pressing Enter in the title box does not add the note');
  });

  await fresh();
  await teamSharedInteraction(page, steps);

  await steps.run(FIXIT_GUARD_STEP, async () => {
    const dir = path.dirname(fileURLToPath(indexUrl));
    const now = fs.existsSync(path.join(dir, 'styles.css')) ? fs.readFileSync(path.join(dir, 'styles.css'), 'utf8') : '';
    const seed = fs.readFileSync(path.join(FIXTURES_DIR, FIXIT_SEED, 'styles.css'), 'utf8');
    if (norm(now) !== norm(seed)) throw new Error('styles.css was changed (the look must stay as it was)');
    await fresh();
    const controls = await page.locator(CONTROLS).count();
    if (controls !== FIXIT_CONTROLS) throw new Error(`the page has ${controls} controls, it had ${FIXIT_CONTROLS} (no features added or removed)`);
  });
};

/** Every step of the full check, in the order they run, for the tests. */
export const FIXIT_STEPS = [
  ...FIXIT_DEFECT_STEPS,
  ...TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:') && r !== 'step:no console errors').map((r) => r.slice(5)),
  FIXIT_GUARD_STEP,
  'no console errors',
];
