import type { AgentConfig, AgentRole } from '@console/shared';

/**
 * Default role prompts, in ONE place. Used when an agent's own system prompt is left empty; a prompt the user
 * typed always wins. Phases 3 and 5 extend these with the console protocol.
 */
export const ROLE_PROMPTS: Partial<Record<AgentRole, string>> = {
  orchestrator:
    'You are an orchestrator. You coordinate the work: split goals into tasks, hand them to other agents, and keep your answers short.',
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
