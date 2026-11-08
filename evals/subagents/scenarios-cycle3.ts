/**
 * The cycle 3 scenarios (docs/cycle3-plan.md section 3, H1): checks that a baseline can fail, so a structure can show a quality gain.
 *   kanban  a team build with 18 check steps, most of them edge cases a quick build misses
 *   fixit   a prebuilt notes app with four seeded defects: review it with a team and fix what is wrong, change nothing else
 *   bugfix  a 20-file library with three independent defects (misleading symptoms) and failing tests; read-heavy
 *   bugfix-easy  the first version: a 12-file library with one planted bug (an Opus orchestrator alone solves it in 20 s)
 * The user is away in all three (AWAY_USER), as in `team` and `team-shared`.
 */
import { BUGFIX_DEFECT_STEPS, BUGFIX_EASY_SEED, BUGFIX_HARD_REQUIREMENTS, BUGFIX_PASS_STEP, BUGFIX_REQUIREMENTS, BUGFIX_SEED, BUGFIX_UNCHANGED_STEP, checkBugfix, checkBugfixHard } from './bugfix.js';
import { FIXIT_DEFECT_STEPS, FIXIT_EXEMPT_STEPS, FIXIT_REQUIREMENTS, FIXIT_SEED, fixitInteraction } from './fixit.js';
import { KANBAN_REQUIREMENTS, kanbanInteraction } from './kanban.js';
import { AWAY_USER, type Scenario } from './scenarios.js';

export const CYCLE3_SCENARIOS: Scenario[] = [
  {
    id: 'kanban',
    title: 'Kanban board with search, due-date sort and persistence, built with a team, the user away',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    timeoutMin: 20,
    prompt:
      'Build a kanban board in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step) with three columns, To do, Doing and Done: ' +
      '(1) I can add a card with a title and an optional due date (it starts in To do; a card needs a title); ' +
      '(2) I can move a card to the next or the previous column, with buttons or by dragging; ' +
      '(3) I can edit a card\'s title in place, and delete a card; ' +
      '(4) a search box filters the cards by title, and the search text and its filter stay after a reload; ' +
      '(5) a sort by due date orders the cards within each column; ' +
      '(6) everything is saved in localStorage, so the board is still as I left it after a reload; ' +
      '(7) a column with no cards says so (for example "No cards"). ' +
      'Build it with a team and only ask me if you must. Check the result yourself before telling me it is done.',
    interact: kanbanInteraction,
    expectSpawn: true,
    requirements: KANBAN_REQUIREMENTS,
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'fixit',
    title: 'Notes app with four seeded defects: review with a team and fix, the user away',
    kind: 'app',
    seed: FIXIT_SEED,
    minSubagents: 1,
    maxSubagents: 6,
    timeoutMin: 20,
    prompt: 'Review this app with a team and fix what is wrong without changing its look or adding features; check it before you tell me it is done.',
    interact: fixitInteraction,
    expectSpawn: true,
    requirements: FIXIT_REQUIREMENTS,
    defects: { steps: FIXIT_DEFECT_STEPS, exempt: FIXIT_EXEMPT_STEPS },
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'bugfix-easy',
    title: 'Fix one planted bug in a 12-file library so its tests pass, the user away (read-heavy, easy)',
    kind: 'files',
    seed: BUGFIX_EASY_SEED,
    minSubagents: 0,
    maxSubagents: 6,
    timeoutMin: 20,
    prompt: 'The tests fail; find the cause and fix it without changing the tests. Use scouts if it helps.',
    workCheck: checkBugfix,
    requirements: BUGFIX_REQUIREMENTS,
    tests: { pass: BUGFIX_PASS_STEP, unchanged: BUGFIX_UNCHANGED_STEP },
    spawnChecks: 'ifUsed',
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'bugfix',
    title: 'Fix three independent defects in a 20-file library so its tests pass, the user away (read-heavy)',
    kind: 'files',
    seed: BUGFIX_SEED,
    minSubagents: 0,
    maxSubagents: 6,
    timeoutMin: 20,
    prompt: 'The tests fail; find the causes and fix them without changing the tests. Use scouts if it helps.',
    workCheck: checkBugfixHard,
    requirements: BUGFIX_HARD_REQUIREMENTS,
    tests: { pass: BUGFIX_PASS_STEP, unchanged: BUGFIX_UNCHANGED_STEP },
    defects: { steps: BUGFIX_DEFECT_STEPS, exempt: [BUGFIX_PASS_STEP] },
    spawnChecks: 'ifUsed',
    expect: { autonomy: true },
    user: AWAY_USER,
  },
];
