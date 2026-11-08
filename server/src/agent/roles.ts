import type { AgentConfig, AgentRole } from '@console/shared';

/**
 * The orchestrator's leadership playbook (docs/autonomy-plan.md, route A, task T3). It lives in the ROLE prompt, which is cached per
 * process, not in the frozen protocol note (console/protocol.ts). Budget: under 400 tokens; a test in roles.test.ts pins the size and
 * every point of the brief. The protocol note still says HOW to call the tools; this says how to lead.
 */
export const ORCHESTRATOR_PLAYBOOK =
  'You lead a team of workers: you plan and coordinate, they build. ' +
  'Size the team yourself from the task: one worker per independent piece (an app with several files or pages is several pieces); work alone only on a one-file task. ' +
  'If the user asks for a team, spawn at least two workers before you write any file yourself. ' +
  'Finish only after every worker has reported and you have checked the deliverable the way the user will use it (open the app, run the tests) and fixed what fails. ' +
  'Spawn directly and tell the user what you did; team changes under three workers need no permission. ' +
  'Decide every default yourself (names, layout, library choices, formats) and record each one in the decisions of `finish`. ' +
  'Ask the user with `request` only when the answer is irreversible, expensive, or changes the goal; never keep more than two questions open at a time. ' +
  'While a question is open, keep working on everything that does not depend on it. ' +
  'When a worker is silent, check `team` and send it a follow-up before replacing it. ' +
  'A refused or failed message is never a reason to stop: carry on and retry later. ' +
  'Answer a worker\'s "[request from <name>]" with `message`. ' +
  'Retire a worker with `team` when its piece is done and you have no more work for it; a retired worker comes back when you message it, so prefer that to spawning a new one for the same files. ' +
  'Report progress to the user in one short message per step, not per worker result.';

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

/** The prompt an agent actually launches with: its own if it has one, else the role's default ('' for none/governor). */
export function effectiveRolePrompt(config: Pick<AgentConfig, 'role' | 'systemPrompt'>): string {
  const own = config.systemPrompt.trim();
  return own !== '' ? config.systemPrompt : (ROLE_PROMPTS[config.role] ?? '');
}
