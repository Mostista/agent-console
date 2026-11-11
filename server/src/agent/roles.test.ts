import { describe, expect, it } from 'vitest';
import { CHECK_HELPER_NAME } from './subagent.js';
import { ADVISOR_RULE, BRIEF_ATTACH_RULE, CHECK_RULE,LATE_RETIRE_RULE, LEAN_SIZE_RULE, SIZE_RULE,ORCHESTRATOR_PLAYBOOK, OWNERSHIP_RULE, RETIRE_RULE, REVIEW_RULE, ROLE_PROMPTS, SCALING_RULE, TESTS_RULE, VERIFY_ONCE_RULE, VERIFY_RULE, TEAM_SHAPES_RULE, TEAM_SIZE_RULE, TEXT_FIRST_RULE, effectiveRolePrompt, orchestratorPlaybook } from './roles.js';

/**
 * The orchestrator's playbook (docs/autonomy-plan.md, T3). The brief lists the points it must make and a budget of 400 tokens; the
 * protocol note (console/protocol.ts) is frozen, so everything about leading lives here.
 */
describe('orchestrator playbook', () => {
  it('is the orchestrator role prompt, used when the agent has no prompt of its own', () => {
    expect(ROLE_PROMPTS.orchestrator).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: '' })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: 'Mine.' })).toBe('Mine.');
    expect(ROLE_PROMPTS.worker).not.toContain('lead a team');
  });

  it('covers every point of the T3 brief', () => {
    const p = ORCHESTRATOR_PLAYBOOK;
    expect(p).toMatch(/You lead a team/);
    expect(p).toMatch(/Size the team yourself from the task: one worker per independent piece/);
    expect(p).toMatch(/If the user asks for a team, spawn at least two workers before you write any file yourself/);
    expect(p).not.toMatch(/tightly coupled/); // the escape hatch Sonnet used to build a three-piece app alone (docs/evals/autonomy.md)
    expect(p).toMatch(/Finish only after every worker has reported and you have checked the deliverable the way the user will use it \(open the app, run the tests\) and fixed what fails/);
    expect(p).toMatch(/Spawn directly and tell the user what you did; team changes under three workers need no permission/);
    expect(p).toMatch(/Decide every default yourself \(names, layout, library choices, formats\) and record each one in the decisions of `finish`/);
    expect(p).toMatch(/Ask the user with `request` only when the answer is irreversible, expensive, or changes the goal/);
    expect(p).toMatch(/never keep more than two questions open at a time/);
    expect(p).toMatch(/While a question is open, keep working on everything that does not depend on it/);
    expect(p).toMatch(/When a worker is silent, check `team` and send it a follow-up before replacing it/);
    expect(p).toMatch(/A refused or failed message is never a reason to stop: carry on and retry later/);
    expect(p).toMatch(/Answer a worker's "\[request from <name>\]" with `message`/);
    expect(p).toMatch(/Retire a worker with `team` when its piece is done and you have no more work for it; a retired worker comes back when you message it, so prefer that to spawning a new one for the same files/);
    expect(p).not.toMatch(/Retire workers by finishing/);
    expect(p).toMatch(/Report progress to the user in one short message per step, not per worker result/);
    expect(p).not.toMatch(/per milestone/);
  });

  it('stays under 400 tokens (docs/autonomy-plan.md T3) and does not repeat the protocol note', () => {
    // Two estimates, both from docs/evals/tokens-d1.md: the Haiku 5.5 measurement of the note (0.32 tokens per character, the dearest
    // tokenizer seen) and the evals' rule of thumb of 4 characters per token (evals/subagents/tokens.ts). Both must stay under 400.
    // v2 (docs/efficiency-plan.md, decision 5) grew from 1250 to 1450 characters: the dearest-tokenizer estimate is now under 470.
    // v3 (docs/cycle2-plan.md, T-C) added the 30-word team-size rule: limits 1450 -> 1650 characters, 280 -> 310 words, 470 -> 540 tokens.
    expect(Math.ceil(ORCHESTRATOR_PLAYBOOK.length * 0.32)).toBeLessThan(540);
    expect(Math.ceil(ORCHESTRATOR_PLAYBOOK.length / 4)).toBeLessThan(420);
    expect(ORCHESTRATOR_PLAYBOOK.length).toBeLessThanOrEqual(1650); // 540 / 0.32
    expect(ORCHESTRATOR_PLAYBOOK.split(/\s+/).length).toBeLessThanOrEqual(310);
    expect(ORCHESTRATOR_PLAYBOOK).not.toContain('\n');
    // How to call the tools is the note's job: no milestone or finish mechanics here.
    expect(ORCHESTRATOR_PLAYBOOK).not.toMatch(/milestones`|completed: n|Call `finish`/);
  });
});

describe('cycle 2 playbook lines (docs/cycle2-plan.md, T-C)', () => {
  const words = (t: string): number => t.trim().split(/\s+/).length;

  it('always carries the team-size rule in 30 words or fewer', () => {
    expect(words(TEAM_SIZE_RULE)).toBeLessThanOrEqual(30);
    expect(ORCHESTRATOR_PLAYBOOK).toContain(TEAM_SIZE_RULE);
    for (const part of ['one builder per disjoint file set', 'at most three', 'under ten files', 'at most one reviewer', 'never two workers on one file', 'sequential work gets one writer']) {
      expect(TEAM_SIZE_RULE.toLowerCase()).toContain(part);
    }
  });

  it('adds the optional lines only when asked, with their word budgets', () => {
    expect(orchestratorPlaybook()).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(orchestratorPlaybook({ textFirstChecks: false, teamShapes: false })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(words(TEXT_FIRST_RULE)).toBeLessThanOrEqual(25);
    expect(words(TEAM_SHAPES_RULE)).toBeLessThanOrEqual(15);
    expect(orchestratorPlaybook({ textFirstChecks: true })).toBe(ORCHESTRATOR_PLAYBOOK + TEXT_FIRST_RULE);
    expect(orchestratorPlaybook({ teamShapes: true })).toBe(ORCHESTRATOR_PLAYBOOK + TEAM_SHAPES_RULE);
    const both = orchestratorPlaybook({ textFirstChecks: true, teamShapes: true });
    expect(both).toContain('text or DOM assertions first');
    expect(both).toContain('team { shapes: true }');
    expect(both).not.toContain(String.fromCharCode(10));
  });

  it('ownership adds the 25-word line about owning shared files', () => {
    expect(words(OWNERSHIP_RULE)).toBeLessThanOrEqual(25);
    expect(orchestratorPlaybook({ ownership: true })).toBe(ORCHESTRATOR_PLAYBOOK + OWNERSHIP_RULE);
    expect(orchestratorPlaybook({ ownership: false })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(OWNERSHIP_RULE).toContain('Own the shared files yourself: write the skeleton and shared interface first, then spawn builders with disjoint `owns`.');
  });

  it('review and test-writer rules (cycle 2 block D): behind reviewWorkers and testWriter, tests first, review last', () => {
    expect(words(REVIEW_RULE)).toBeLessThanOrEqual(30);
    expect(words(TESTS_RULE)).toBeLessThanOrEqual(25);
    expect(orchestratorPlaybook({ reviewWorkers: true })).toBe(ORCHESTRATOR_PLAYBOOK + REVIEW_RULE);
    expect(orchestratorPlaybook({ testWriter: true })).toBe(ORCHESTRATOR_PLAYBOOK + TESTS_RULE);
    expect(orchestratorPlaybook({ testWriter: true, reviewWorkers: true })).toBe(ORCHESTRATOR_PLAYBOOK + TESTS_RULE + REVIEW_RULE);
    expect(REVIEW_RULE).toContain('kind: "review"');
    expect(TESTS_RULE).toContain('kind: "tests"');
  });

  it('applies options to the default orchestrator prompt only', () => {
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: '' }, { teamShapes: true })).toContain('shapes: true');
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: 'Mine.' }, { teamShapes: true, textFirstChecks: true })).toBe('Mine.');
    expect(effectiveRolePrompt({ role: 'worker', systemPrompt: '' }, { teamShapes: true })).toBe(ROLE_PROMPTS.worker);
  });
});

describe('advisor rule (cycle 3, A1)', () => {
  const words = (t: string): number => t.trim().split(/\s+/).length;
  it('is 25 words or fewer, added only with advisorPrompt', () => {
    expect(words(ADVISOR_RULE)).toBeLessThanOrEqual(25);
    expect(orchestratorPlaybook({ advisorPrompt: true })).toBe(ORCHESTRATOR_PLAYBOOK + ADVISOR_RULE);
    expect(orchestratorPlaybook({ advisorPrompt: false })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(ADVISOR_RULE).toContain('ask your advisor once for the biggest risk you are missing');
  });
});

describe('cycle 5 playbook switches (verifyOnce, lateRetire, briefAttach)', () => {
  it('leaves the default text unchanged with all three off', () => {
    const text = orchestratorPlaybook({ verifyOnce: false, lateRetire: false, briefAttach: false });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(orchestratorPlaybook()).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(text).toContain(VERIFY_RULE);
    expect(text).toContain(RETIRE_RULE);
    expect(text).not.toContain(BRIEF_ATTACH_RULE);
    expect(ROLE_PROMPTS.orchestrator).toBe(ORCHESTRATOR_PLAYBOOK);
  });

  it('verifyOnce replaces exactly the verify sentence', () => {
    const text = orchestratorPlaybook({ verifyOnce: true });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK.replace(VERIFY_RULE, VERIFY_ONCE_RULE));
    expect(text).not.toContain(VERIFY_RULE);
    expect(text).toContain(VERIFY_ONCE_RULE);
    expect(text).toContain(RETIRE_RULE);
    expect(text).not.toContain(BRIEF_ATTACH_RULE);
    expect(VERIFY_ONCE_RULE).toContain("do not re-read or re-run what a worker's report already lists under Verified");
  });

  it('lateRetire replaces exactly the retire sentence', () => {
    const text = orchestratorPlaybook({ lateRetire: true });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK.replace(RETIRE_RULE, LATE_RETIRE_RULE));
    expect(text).not.toContain(RETIRE_RULE);
    expect(text).toContain(LATE_RETIRE_RULE);
    expect(text).toContain(VERIFY_RULE);
    expect(LATE_RETIRE_RULE).toContain('Retire nobody before `finish` unless you need the worker slot.');
  });

  it('briefAttach appends exactly its rule', () => {
    expect(orchestratorPlaybook({ briefAttach: true })).toBe(ORCHESTRATOR_PLAYBOOK + BRIEF_ATTACH_RULE);
    expect(BRIEF_ATTACH_RULE.startsWith(' ')).toBe(true);
    expect(BRIEF_ATTACH_RULE.endsWith(' ')).toBe(false);
  });

  it('all three together', () => {
    const text = orchestratorPlaybook({ verifyOnce: true, lateRetire: true, briefAttach: true });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK.replace(VERIFY_RULE, VERIFY_ONCE_RULE).replace(RETIRE_RULE, LATE_RETIRE_RULE) + BRIEF_ATTACH_RULE);
    expect(text).not.toContain(VERIFY_RULE);
    expect(text).not.toContain(RETIRE_RULE);
  });

  it('keeps the older optional lines after the brief rule', () => {
    const text = orchestratorPlaybook({ briefAttach: true, textFirstChecks: true, scalingRules: true });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK + BRIEF_ATTACH_RULE + TEXT_FIRST_RULE + SCALING_RULE);
  });

  it('leanTeam swaps only the sizing sentence', () => {
    expect(ORCHESTRATOR_PLAYBOOK).toContain(SIZE_RULE);
    const text = orchestratorPlaybook({ leanTeam: true });
    expect(text).toBe(ORCHESTRATOR_PLAYBOOK.replace(SIZE_RULE, LEAN_SIZE_RULE));
    expect(text).not.toContain('one worker per independent piece');
    expect(text).toContain(TEAM_SIZE_RULE);
    expect(orchestratorPlaybook({ leanTeam: false })).toBe(ORCHESTRATOR_PLAYBOOK);
  });

  it('a user-typed system prompt ignores all three', () => {
    const all = { verifyOnce: true, lateRetire: true, briefAttach: true };
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: 'Mine.' }, all)).toBe('Mine.');
    expect(effectiveRolePrompt({ role: 'worker', systemPrompt: '' }, all)).toBe(ROLE_PROMPTS.worker);
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: '' }, all)).toBe(orchestratorPlaybook(all));
  });
});

describe('check rule (setting workerCheckHint, cycle 5)', () => {
  it('is off by default: the playbook is unchanged', () => {
    expect(orchestratorPlaybook()).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(orchestratorPlaybook({ checkHint: false })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(ORCHESTRATOR_PLAYBOOK).not.toContain(CHECK_RULE);
  });

  it('names the helper the server installs, with its two options; leading space, no trailing space', () => {
    expect(CHECK_RULE).toBe(
      ' For your own check of a page, run `node console-check.mjs <file.html>` in the work folder (it is there once a build worker has started): ' +
        'add `--script steps.mjs` with `export default async (page) => { ... }` for clicks and typing and `--viewport 375x700` for a phone-sized screen; ' +
        'do not look for a browser or write your own launcher.',
    );
    expect(CHECK_RULE).toContain(`node ${CHECK_HELPER_NAME} `);
    expect(CHECK_RULE.startsWith(' ')).toBe(true);
    expect(CHECK_RULE.endsWith(' ')).toBe(false);
  });

  it('on: appended after the brief rule and the text-first rule, before the rest', () => {
    expect(orchestratorPlaybook({ checkHint: true })).toBe(ORCHESTRATOR_PLAYBOOK + CHECK_RULE);
    expect(orchestratorPlaybook({ checkHint: true, textFirstChecks: true })).toBe(ORCHESTRATOR_PLAYBOOK + TEXT_FIRST_RULE + CHECK_RULE);
    expect(orchestratorPlaybook({ checkHint: true, briefAttach: true, teamShapes: true, scalingRules: true })).toBe(
      ORCHESTRATOR_PLAYBOOK + BRIEF_ATTACH_RULE + CHECK_RULE + TEAM_SHAPES_RULE + SCALING_RULE,
    );
    expect(orchestratorPlaybook({ checkHint: true, briefAttach: true, textFirstChecks: true, teamShapes: true, scalingRules: true })).toBe(
      ORCHESTRATOR_PLAYBOOK + BRIEF_ATTACH_RULE + TEXT_FIRST_RULE + CHECK_RULE + TEAM_SHAPES_RULE + SCALING_RULE,
    );
  });
});
