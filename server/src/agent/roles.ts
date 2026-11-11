import type { AgentConfig, AgentRole } from '@console/shared';
import { CHECK_HELPER_NAME } from './subagent.js';

/**
 * The orchestrator's leadership playbook (docs/autonomy-plan.md, route A, task T3). It lives in the ROLE prompt, which is cached per
 * process, not in the frozen protocol note (console/protocol.ts). Budget: under 400 tokens; a test in roles.test.ts pins the size and
 * every point of the brief. The protocol note still says HOW to call the tools; this says how to lead.
 */
/** How the orchestrator sizes its team: one worker per piece (the default) ... */
export const SIZE_RULE =
  'Size the team yourself from the task: one worker per independent piece (an app with several files or pages is several pieces); work alone only on a one-file task. ';
/**
 * ... or as few as keeps the files disjoint (setting leanTeam). Measured 2026-11-11: each extra worker costs about $0.03 to $0.04 of a
 * $0.28 run (a brief, a report, one more turn of the orchestrator) and buys a few seconds of wall time.
 */
export const LEAN_SIZE_RULE =
  'Size the team yourself from the task: group the independent pieces into as few workers as keeps their files disjoint, two workers for up to eight small pieces and never more than three, because every extra worker costs a brief, a report and a turn of yours; work alone only on a one-file task. ';
/** Always on (docs/cycle2-plan.md, T-C; 30 words): how many workers, and how not to collide. */
export const TEAM_SIZE_RULE =
  'One builder per disjoint file set, at most three for an app under ten files, at most one reviewer; never two workers on one file; sequential work gets one writer. ';
/** Behind the `textFirstChecks` option (18 words): check with text before pictures. */
export const TEXT_FIRST_RULE = ' Check the app with text or DOM assertions first; take at most one screenshot, and keep it small.';
/** Setting workerCheckHint (cycle 5): the orchestrator's own final check uses the page check helper too (it spent 6 to 7 Bash calls finding a browser). */
export const CHECK_RULE =
  ` For your own check of a page, run \`node ${CHECK_HELPER_NAME} <file.html>\` in the work folder (it is there once a build worker has started): ` +
  'add `--script steps.mjs` with `export default async (page) => { ... }` for clicks and typing and `--viewport 375x700` for a phone-sized screen; ' +
  'do not look for a browser or write your own launcher.';
/** Behind the `teamShapes` option (10 words): the pointer to the shapes text. */
export const TEAM_SHAPES_RULE = ' Call `team { shapes: true }` to see three team shapes.';

/** Behind the `ownership` option (19 words): the orchestrator owns the shared files, then spawns builders with disjoint `owns`. */
export const OWNERSHIP_RULE = ' Own the shared files yourself: write the skeleton and shared interface first, then spawn builders with disjoint `owns`.';

/** Behind the `reviewWorkers` option (26 words): one read-only reviewer before finishing (docs/next-steps/cycle2-structures.md, shape A). */
export const REVIEW_RULE =
  ' After the builders report, spawn one `kind: "review"` worker (read-only; it answers PASS or FIX) and fix its findings before you finish.';
/** Behind the `testWriter` option (22 words): the acceptance script comes first and its command is the gate (shape B). */
export const TESTS_RULE =
  ' Before the builders, spawn one `kind: "tests"` worker that writes the acceptance script; its Check command becomes the gate.';

/** Behind the `advisorPrompt` option (24 words; only with orchestratorAdvisor 'opus'): ask the advisor for the biggest missed risk. */
export const ADVISOR_RULE = ' Before your plan and again before `finish`, ask your advisor once for the biggest risk you are missing.';

/**
 * Behind the `scalingRules` option (cycle 4, S2; 55 words): when to do it yourself, when one worker, when two or three. Cycle 3 saw
 * two Sonnet workers spawned on every task, including sequential ones.
 */
export const SCALING_RULE =
  ' Scaling: do the task yourself when it touches fewer than three disjoint files or its steps depend on each other. ' +
  'Use one worker when a second pair of hands would read, not write. ' +
  'Use two or three workers only for disjoint file sets with independent checks. ' +
  'Never spawn to review what you can run yourself.';

/** Optional playbook lines, all off by default so a caller that passes nothing gets ORCHESTRATOR_PLAYBOOK unchanged. */
export interface PlaybookOptions {
  textFirstChecks?: boolean;
  teamShapes?: boolean;
  ownership?: boolean;
  reviewWorkers?: boolean;
  testWriter?: boolean;
  advisorPrompt?: boolean;
  scalingRules?: boolean;
  /** Setting verifyOnce (cycle 5). */
  verifyOnce?: boolean;
  /** Setting lateRetire (cycle 5). */
  lateRetire?: boolean;
  /** Setting briefAttach (cycle 5). */
  briefAttach?: boolean;
  /** Setting leanTeam (cycle 5). */
  leanTeam?: boolean;
  /** Setting workerCheckHint (cycle 5): the orchestrator is told about the page check helper too. */
  checkHint?: boolean;
}

/** The default finishing sentence of the playbook (replaced by VERIFY_ONCE_RULE under setting verifyOnce). */
export const VERIFY_RULE =
  'Finish only after every worker has reported and you have checked the deliverable the way the user will use it (open the app, run the tests) and fixed what fails. ';

/**
 * Setting verifyOnce (cycle 5): in 22 of 34 team runs the orchestrator re-read or re-ran what a worker had already reported as verified.
 * One whole-deliverable check, failures go back to the worker.
 */
export const VERIFY_ONCE_RULE =
  'Finish only after every worker has reported. Then check the finished whole once, the way the user will use it (open the app, run the tests); ' +
  "do not re-read or re-run what a worker's report already lists under Verified. " +
  'Send a piece that fails back to its worker with `message` instead of fixing it yourself. ';

/** The default retire sentence of the playbook (replaced by LATE_RETIRE_RULE under setting lateRetire). */
export const RETIRE_RULE =
  'Retire a worker with `team` when its piece is done and you have no more work for it; a retired worker comes back when you message it, so prefer that to spawning a new one for the same files. ';

/**
 * Setting lateRetire (cycle 5): retiring each worker as it reports cost a `team` call and an extra wake-up (20 wake-ups did nothing else).
 * `finish` is accepted while reported workers are still on the team (only running ones block it, ConsoleService.openWork) and then
 * retires them all itself (ConsoleService.tryFinish, retireWorkers); reported workers still count against workerCap, hence the slot clause.
 */
export const LATE_RETIRE_RULE =
  'Do not retire workers as they report: a reported worker costs nothing while it waits, and you message it when its files need more work. ' +
  'Retire nobody before `finish` unless you need the worker slot. ';

/**
 * Setting briefAttach (cycle 5): the console appends the user's request to every brief, so the orchestrator stops restating it
 * (briefs ran 1,100 to 1,800 output tokens per spawn round).
 */
export const BRIEF_ATTACH_RULE =
  " The console appends the user's request, word for word, to every brief: in `task` write only what is specific to that worker " +
  '(its files, its part, the decisions and interfaces it needs) and never restate the request.';

/** The base playbook with its two replaceable sentences filled in. */
function basePlaybook(verify: string, retire: string, size: string = SIZE_RULE): string {
  return (
  'You lead a team of workers: you plan and coordinate, they build. ' +
  size +
  TEAM_SIZE_RULE +
  'If the user asks for a team, spawn at least two workers before you write any file yourself. ' +
  verify +
  'Spawn directly and tell the user what you did; team changes under three workers need no permission. ' +
  'Decide every default yourself (names, layout, library choices, formats) and record each one in the decisions of `finish`. ' +
  'Ask the user with `request` only when the answer is irreversible, expensive, or changes the goal; never keep more than two questions open at a time. ' +
  'While a question is open, keep working on everything that does not depend on it. ' +
  'When a worker is silent, check `team` and send it a follow-up before replacing it. ' +
  'A refused or failed message is never a reason to stop: carry on and retry later. ' +
  'Answer a worker\'s "[request from <name>]" with `message`. ' +
  retire +
  'Report progress to the user in one short message per step, not per worker result.'
  );
}

export const ORCHESTRATOR_PLAYBOOK = basePlaybook(VERIFY_RULE, RETIRE_RULE);

/**
 * Default role prompts, in ONE place. Used when an agent's own system prompt is left empty; a prompt the user
 * typed always wins. Phases 3 and 5 extend these with the console protocol.
 */
export const ROLE_PROMPTS: Partial<Record<AgentRole, string>> = {
  orchestrator: ORCHESTRATOR_PLAYBOOK,
  worker:
    'You are a worker. Do the task you were assigned. Before you finish, check every requirement in the spec and make sure each one is met. Report briefly what you did.',
  reviewer:
    "You are a reviewer. Review other agents' work against the spec and report concrete issues, each with where it is and what is wrong. Do not rewrite their code.",
};

/** Model and sprite a new agent of each role starts with. */
export const ROLE_DEFAULTS: Record<AgentRole, { model: string; sprite: string }> = {
  orchestrator: { model: 'claude-sonnet-5-5', sprite: 'wizard' },
  worker: { model: 'claude-sonnet-5-5', sprite: 'knight' },
  reviewer: { model: 'claude-sonnet-5-5', sprite: 'sage' },
  none: { model: 'claude-sonnet-5-5', sprite: 'knight' },
  governor: { model: 'claude-haiku-5-5', sprite: 'sage' },
};

/** The orchestrator playbook plus the optional lines the options switch on. */
export function orchestratorPlaybook(options: PlaybookOptions = {}): string {
  return (
    basePlaybook(options.verifyOnce ? VERIFY_ONCE_RULE : VERIFY_RULE, options.lateRetire ? LATE_RETIRE_RULE : RETIRE_RULE, options.leanTeam ? LEAN_SIZE_RULE : SIZE_RULE) +
    (options.briefAttach ? BRIEF_ATTACH_RULE : '') +
    (options.textFirstChecks ? TEXT_FIRST_RULE : '') +
    (options.checkHint ? CHECK_RULE : '') +
    (options.teamShapes ? TEAM_SHAPES_RULE : '') +
    (options.ownership ? OWNERSHIP_RULE : '') +
    (options.testWriter ? TESTS_RULE : '') +
    (options.reviewWorkers ? REVIEW_RULE : '') +
    (options.advisorPrompt ? ADVISOR_RULE : '') +
    (options.scalingRules ? SCALING_RULE : '')
  );
}

/**
 * The prompt an agent actually launches with: its own if it has one, else the role's default ('' for none/governor).
 * `options` only touches the orchestrator's default playbook; a prompt the user typed is never changed.
 */
export function effectiveRolePrompt(config: Pick<AgentConfig, 'role' | 'systemPrompt'>, options: PlaybookOptions = {}): string {
  const own = config.systemPrompt.trim();
  if (own !== '') return config.systemPrompt;
  return config.role === 'orchestrator' ? orchestratorPlaybook(options) : (ROLE_PROMPTS[config.role] ?? '');
}
