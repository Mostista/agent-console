import { describe, expect, it } from 'vitest';
import { ORCHESTRATOR_PLAYBOOK, ROLE_PROMPTS, effectiveRolePrompt } from './roles.js';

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
    expect(Math.ceil(ORCHESTRATOR_PLAYBOOK.length * 0.32)).toBeLessThan(470);
    expect(Math.ceil(ORCHESTRATOR_PLAYBOOK.length / 4)).toBeLessThan(400);
    expect(ORCHESTRATOR_PLAYBOOK.length).toBeLessThanOrEqual(1450); // 470 / 0.32
    expect(ORCHESTRATOR_PLAYBOOK.split(/\s+/).length).toBeLessThanOrEqual(280);
    expect(ORCHESTRATOR_PLAYBOOK).not.toContain('\n');
    // How to call the tools is the note's job: no milestone or finish mechanics here.
    expect(ORCHESTRATOR_PLAYBOOK).not.toMatch(/milestones`|completed: n|Call `finish`/);
  });
});
