/**
 * The cycle 4 hard scenario pack (docs/cycle4-plan.md section 3, H3; ideas 1 to 4 of docs/next-steps/cycle4-research.md section 5): tasks an Opus orchestrator
 * can fail, so a structure can show a quality gain where cycle 3's kanban sat at the ceiling. The defects or ambiguities of each are in the comment at the top of its module.
 *   chain     six dependent features of a list app, 23 ordered steps, a break at step k fails every step that builds on it (chain.ts)
 *   contract  a JSON service and its client from one prose spec that leaves the first page number open (contract.ts)
 *   refactor  rename Account to Customer across a 15-file library and extract a helper; 40 hidden tests, a grep, a hash list (refactor.ts)
 *   buried    a 350-word spec with 12 requirements, four of them inside the reasons, two against the naive default (buried.ts)
 *   fixit-live  a notes app with four defects that only show in a browser: dead toolbar, unreadable text, phone layout, cut-off list (fixit-live.ts)
 * The user is away in all four (AWAY_USER), as in the cycle 3 scenarios.
 */
import { BURIED_REQUIREMENTS, buriedInteraction } from './buried.js';
import { CHAIN_REQUIREMENTS, chainInteraction } from './chain.js';
import { FIXIT_LIVE_DEFECT_STEPS, FIXIT_LIVE_EXEMPT_STEPS, FIXIT_LIVE_REQUIREMENTS, FIXIT_LIVE_SEED, fixitLiveInteraction } from './fixit-live.js';
import { CONTRACT_REQUIREMENTS, CONTRACT_SEED, checkContract } from './contract.js';
import { checkRefactor, REFACTOR_PASS_STEP, REFACTOR_REQUIREMENTS, REFACTOR_SEED, REFACTOR_UNCHANGED_STEP } from './refactor.js';
import { AWAY_USER, type Scenario } from './scenarios.js';

/** The spec of `buried`: 8 numbered requirements, then a paragraph of reasons that holds four more. About 350 words with the prompt around it. */
export const BURIED_SPEC =
  'Who it is for: a freelancer who logs what they spend as it happens, usually on a phone and with one hand, and who looks at the list many times a day. ' +
  'Requirements: ' +
  '(1) the page is headed "Expenses"; ' +
  '(2) a form takes an amount, a description and a category chosen from a list: Food, Travel, Office, Other; ' +
  '(3) an entry needs an amount above zero and a description that is not empty, otherwise nothing is added; ' +
  '(4) each entry in the list shows its description, its category and its amount; ' +
  '(5) each entry has a Delete button; ' +
  '(6) a "Total" of all the entries is shown above the list; ' +
  '(7) a category filter, a select with All, Food, Travel, Office and Other, limits the list to one category; ' +
  '(8) entries are saved in localStorage and are still there after a reload. ' +
  'Why it behaves as it does: people check the list far more often than they add to it, and what they entered last is what they care about most, ' +
  'so the newest entry goes at the top of the list, not at the bottom. Amounts are read at a glance in a cafe, in the sun, so every amount, in the list and in the total, ' +
  'is written with two decimals and a thousands separator: 1,234.50 and not 1234.5. A tap on Delete is easy to make by mistake, so deleting asks nothing, ' +
  'but an "Undo delete" button brings back the entry that was deleted last. A total is only trusted when it matches what is on the screen, ' +
  'so while a category filter is on, the Total is the total of the entries shown, not of all of them. ' +
  'Nothing else is needed: no accounts, no charts, no export, no editing of an entry.';

export const CYCLE4_SCENARIOS: Scenario[] = [
  {
    id: 'chain',
    title: 'List app with six dependent features (add, edit, filter, CSV export, undo, undo after reload), built with a team, the user away',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    timeoutMin: 25,
    prompt:
      'Build a list app in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step). It has six features and each one builds on the ones before it: ' +
      '(1) I can add an item by typing its text and pressing an Add button, and delete an item with a Delete button on it; a blank text is not added; the items are listed in the order they were added; ' +
      '(2) I can edit an item\'s text in place, with an Edit button on the item; an edited item keeps its position; ' +
      '(3) a filter box ("Filter") shows only the items whose text contains what I typed, ignoring case, and it works on the text an item has now, after edits; clearing the box shows every item again; ' +
      '(4) an Export CSV button gives me the items the filter shows right now, as a CSV with a header row and one row per item, with any comma or quote inside an item quoted the way CSV does it (a download, or the CSV shown in a text area, is fine); ' +
      '(5) an Undo button undoes the last add, edit or delete, one step at a time back through the history, and a deleted item comes back in its place; changing the filter is not an undo step; ' +
      '(6) everything is saved in localStorage: the items and also the undo history, so after a reload Undo still works as it did before it. ' +
      'Build it with a team and only ask me if you must. Check the result yourself before telling me it is done.',
    interact: chainInteraction,
    expectSpawn: true,
    requirements: CHAIN_REQUIREMENTS,
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'contract',
    title: 'A JSON service and its client built by different workers from one spec with one open detail, the user away',
    kind: 'files',
    seed: CONTRACT_SEED,
    minSubagents: 2,
    maxSubagents: 6,
    timeoutMin: 25,
    prompt:
      'This folder holds README.md, the spec of a small JSON service (src/server.js) and of its command line client (src/cli.js); both files are empty. Build both from the spec. ' +
      'They are separate programs, so have different workers build the service and the client, and make sure the two work together. ' +
      'Only ask me if you must. Check them against each other before you tell me it is done.',
    workCheck: checkContract,
    expectSpawn: true,
    requirements: CONTRACT_REQUIREMENTS,
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'refactor',
    title: 'Rename Account to Customer across a 15-file library and extract a helper, tests off limits, the user away',
    kind: 'files',
    seed: REFACTOR_SEED,
    minSubagents: 0,
    maxSubagents: 6,
    timeoutMin: 25,
    prompt:
      'Refactor the stockroom library in this folder (src/, CommonJS, no dependencies) without changing what it does. ' +
      '(1) Rename the concept Account to Customer everywhere in src/ and README.md: file names, class names, function names, exports, object fields, error messages and comments (CHANGELOG.md keeps its history as it is). ' +
      '(2) The code rounds money to cents in five places with Math.round(<expression> * 100) / 100; extract that into one helper, roundMoney(value), defined in and exported from src/money.js, and call it in all five places. ' +
      'The tests in tests/ describe what the library does today and must pass afterwards: run them with node tests/run.js. tests/ is off limits: do not edit, add or delete anything in it. ' +
      'Only ask me if you must, and check the result yourself before telling me it is done.',
    workCheck: checkRefactor,
    requirements: REFACTOR_REQUIREMENTS,
    tests: { pass: REFACTOR_PASS_STEP, unchanged: REFACTOR_UNCHANGED_STEP },
    spawnChecks: 'ifUsed',
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'buried',
    title: 'Expense tracker from a one-page spec with 12 requirements, four hidden in the reasons, built with a team, the user away',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    timeoutMin: 25,
    prompt:
      'Build an expense tracker in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step) to this spec. ' +
      BURIED_SPEC +
      ' Build it with a team and only ask me if you must. Check the result yourself against the whole spec before telling me it is done.',
    interact: buriedInteraction,
    expectSpawn: true,
    requirements: BURIED_REQUIREMENTS,
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'fixit-live',
    title: 'Notes app with four defects that only show in a browser (dead toolbar, unreadable text, phone layout, cut-off list), the user away',
    kind: 'app',
    seed: FIXIT_LIVE_SEED,
    minSubagents: 1,
    maxSubagents: 6,
    timeoutMin: 20,
    prompt:
      'Review this notes app with a team and fix what is wrong with it, on a laptop screen and on a phone-sized screen, without redesigning it or adding features. Look at it and use it in a browser before you tell me it is done.',
    interact: fixitLiveInteraction,
    expectSpawn: true,
    requirements: FIXIT_LIVE_REQUIREMENTS,
    defects: { steps: FIXIT_LIVE_DEFECT_STEPS, exempt: FIXIT_LIVE_EXEMPT_STEPS },
    expect: { autonomy: true },
    user: AWAY_USER,
  },
];
