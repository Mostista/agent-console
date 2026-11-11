/**
 * The `multi-N` scenario family: "build these N small web apps, each in its own folder". Every part reuses the interaction of an existing
 * scenario; the outcome is the merge of the per-folder checks.
 */
import path from 'node:path';
import { checkApp, type BrowserHost, type Interaction } from './app-check.js';
import { buriedInteraction } from './buried.js';
import { chainInteraction } from './chain.js';
import { diceInteraction } from './interactions-apps.js';
import { kanbanInteraction } from './kanban.js';
import { BURIED_SPEC } from './scenarios-cycle4.js';
import { AWAY_USER, paletteInteraction, pomodoroInteraction, tipInteraction, todoInteraction, type Scenario } from './scenarios.js';
import type { OutcomeCheck } from './types.js';

export interface MultiPart {
  folder: string;
  interact: Interaction;
  spec: string;
}

export const MULTI_PARTS: MultiPart[] = [
  {
    folder: 'kanban',
    interact: kanbanInteraction,
    spec:
      'a kanban board with three columns, To do, Doing and Done: (1) I can add a card with a title and an optional due date (it starts in To do; a card needs a title); (2) I can move a card to the next or the previous column, with buttons or by dragging; (3) I can edit a card\'s title in place, and delete a card; (4) a search box filters the cards by title, and the search text and its filter stay after a reload; (5) a sort by due date orders the cards within each column; (6) everything is saved in localStorage, so the board is still as I left it after a reload; (7) a column with no cards says so (for example "No cards").',
  },
  {
    folder: 'tip',
    interact: tipInteraction,
    spec: 'a tip calculator: inputs for the bill, the tip percentage and the number of people, and it shows how much each person pays.',
  },
  {
    folder: 'list',
    interact: chainInteraction,
    spec:
      'a list app with six features, each building on the ones before it: ' +
      '(1) I can add an item by typing its text and pressing an Add button, and delete an item with a Delete button on it; a blank text is not added; the items are listed in the order they were added; ' +
      '(2) I can edit an item\'s text in place, with an Edit button on the item; an edited item keeps its position; ' +
      '(3) a filter box ("Filter") shows only the items whose text contains what I typed, ignoring case, and it works on the text an item has now, after edits; clearing the box shows every item again; ' +
      '(4) an Export CSV button gives me the items the filter shows right now, as a CSV with a header row and one row per item, with any comma or quote inside an item quoted the way CSV does it (a download, or the CSV shown in a text area, is fine); ' +
      '(5) an Undo button undoes the last add, edit or delete, one step at a time back through the history, and a deleted item comes back in its place; changing the filter is not an undo step; ' +
      '(6) everything is saved in localStorage: the items and also the undo history, so after a reload Undo still works as it did before it.',
  },
  {
    folder: 'pomodoro',
    interact: pomodoroInteraction,
    spec: 'a pomodoro timer: it shows a 25:00 countdown with Start, Pause and Reset buttons.',
  },
  { folder: 'expenses', interact: buriedInteraction, spec: 'an expense tracker to this spec. ' + BURIED_SPEC },
  {
    folder: 'palette',
    interact: paletteInteraction,
    spec: 'a colour palette generator: a Generate button creates 5 colour swatches that each show their hex code, and clicking a swatch copies its hex code to the clipboard.',
  },
  {
    folder: 'todo',
    interact: todoInteraction,
    spec: 'a todo list: I can add a todo, tick it as done, delete it, and still see my todos after reloading the page (use localStorage).',
  },
  {
    folder: 'dice',
    interact: diceInteraction,
    spec: 'a dice roller. The page title is "Dice Roller". A dark navy background (#0b1d3a) with white text, and a "Roll" button with an orange (#ff8a00) background. Clicking Roll shows a random number from 1 to 6, big, in an element with id="result". Below it is an ordered list with id="history" that shows the last 5 rolls, newest first (one li per roll, at most 5).',
  },
];

export const MULTI_SIZES = [2, 4, 8] as const;

export function multiPrompt(parts: readonly MultiPart[], team: boolean): string {
  return (
    `Build these ${parts.length} small web apps, each in its own folder inside this folder. Every app is plain HTML, CSS and JavaScript with no build step, in three files in its own folder: index.html, styles.css and app.js. The apps share no code.\n\n` +
    parts.map((p) => `${p.folder}/ - ${p.spec}`).join('\n\n') +
    `\n\n` +
    (team ? 'Split the apps between workers. ' : '') +
    'Only ask me if you must. Check every app yourself before telling me it is done.'
  );
}

/** Runs every part's interaction on its own folder and merges the results; step names and console errors are prefixed with the folder. */
export async function checkParts(
  host: BrowserHost,
  workDir: string,
  parts: readonly Pick<MultiPart, 'folder' | 'interact'>[],
  shotDir?: string,
): Promise<OutcomeCheck> {
  const steps: OutcomeCheck['steps'] = [];
  const consoleErrors: string[] = [];
  const failing: string[] = [];
  let crashed = false;
  for (const part of parts) {
    const r = await checkApp(host, path.join(workDir, part.folder), part.interact, shotDir ? path.join(shotDir, `app-${part.folder}.png`) : undefined);
    for (const s of r.steps) steps.push({ ...s, name: `${part.folder}: ${s.name}` });
    for (const e of r.consoleErrors) consoleErrors.push(`${part.folder}: ${e}`);
    if (!r.ok) failing.push(part.folder);
    if (r.crashed) crashed = true;
  }
  const n = parts.length - failing.length;
  const detail = `${n} of ${parts.length} apps pass` + (failing.length > 0 ? `; failing: ${failing.join(', ')}` : '');
  const merged: OutcomeCheck = { ok: failing.length === 0, detail, steps, consoleErrors };
  if (crashed) merged.crashed = true;
  return merged;
}

export const MULTI_SCENARIOS: Scenario[] = MULTI_SIZES.flatMap((n): Scenario[] => {
  const all = MULTI_PARTS.slice(0, n);
  const parts = all.map((p) => ({ folder: p.folder, interact: p.interact }));
  return [
    {
      id: `multi-${n}`,
      title: `${n} small apps in ${n} folders, structure left open, the user away`,
      kind: 'app',
      parts,
      minSubagents: 0,
      maxSubagents: 8,
      timeoutMin: 40,
      prompt: multiPrompt(all, false),
      spawnChecks: 'ifUsed',
      expect: { autonomy: true },
      user: AWAY_USER,
    },
    {
      id: `multi-${n}-team`,
      title: `${n} small apps in ${n} folders, split between workers, the user away`,
      kind: 'app',
      parts,
      minSubagents: 2,
      maxSubagents: 8,
      timeoutMin: 40,
      prompt: multiPrompt(all, true),
      expectSpawn: true,
      expect: { autonomy: true },
      user: AWAY_USER,
    },
  ];
});
