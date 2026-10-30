import type { MessagePolicy } from '@console/shared';

/**
 * The console protocol note appended to every agent's system prompt (one place). Keep it under about 80 words:
 * it is sent with every request of every agent.
 */
export const PROTOCOL_NOTE =
  'Console tools (mcp__console__): `milestones` sets your 3-7 milestones, then mark each done as you finish it (indexes start at 0; it drives your progress bar). ' +
  '`request` asks for approval, an answer or a decision; it never blocks, so keep working: the reply arrives later as a "[console]" message. ' +
  '`message` writes to another agent by name; replies arrive as "[message from <name>]".';

/** Who an agent may message, per the global policy (one short sentence; the server enforces it either way). */
export const POLICY_NOTE: Record<MessagePolicy, string> = {
  anyone: 'You may message any agent.',
  team: 'Message only your team: your orchestrator, agents reporting to it, or those reporting to you.',
  orchestrator: 'Message only your orchestrator (an orchestrator: its own workers).',
};

/** The role prompt followed by the protocol note (and who the agent reports to, when it has an orchestrator). */
export function composePrompt(rolePrompt: string, reportsToName: string | null, policy: MessagePolicy = 'anyone'): string {
  const base = `${PROTOCOL_NOTE} ${POLICY_NOTE[policy]}`;
  const note = reportsToName ? `${base} You report to ${reportsToName}.` : base;
  return rolePrompt.trim() === '' ? note : `${rolePrompt.trim()}\n\n${note}`;
}
