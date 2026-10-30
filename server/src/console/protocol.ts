/**
 * The console protocol note appended to every agent's system prompt (one place). Keep it under about 90 words:
 * it is sent with every request of every agent.
 */
export const PROTOCOL_NOTE =
  'Console tools (mcp__console__): `milestones` sets your 3-7 milestones, then mark each done as you finish it (indexes start at 0; it drives your progress bar). ' +
  '`request` asks for approval, an answer or a decision; it never blocks, so keep working: the reply arrives later as a "[console]" message. ' +
  '`message` writes to another agent by name; replies arrive as "[message from <name>]". ' +
  'Who you may message is set by the user; a refusal says why. ' +
  'Call `finish` with a short outcome once your assigned task is fully done.';

/** The role prompt followed by the protocol note (and who the agent reports to, when it has an orchestrator). */
export function composePrompt(rolePrompt: string, reportsToName: string | null): string {
  const note = reportsToName ? `${PROTOCOL_NOTE} You report to ${reportsToName}.` : PROTOCOL_NOTE;
  return rolePrompt.trim() === '' ? note : `${rolePrompt.trim()}\n\n${note}`;
}
