/**
 * The console protocol note appended to every top-level agent's system prompt (one place). It is sent with every request of every
 * agent, so it stays short: it says HOW to call the console tools; the orchestrator's playbook (agent/roles.ts) says how to lead.
 * Workers get a different, console-free note (agent/worker.ts).
 */
export const PROTOCOL_NOTE =
  'Console tools: `board` holds your work items: add them as you find work, mark each `doing`/`done` as you go (never one update at the end), `blocked` with a one-line why. ' +
  'To ask the user, call `request` (kind question, one decision), never plain chat; options only for real choices. ' +
  'It never blocks: the reply arrives as "[console]". ' +
  'Call `deliver` when what was asked is done, every worker has reported, and no question is open; you stay on after it.';

/** The role prompt followed by the protocol note (and who the agent reports to, when it has an orchestrator). */
export function composePrompt(rolePrompt: string, reportsToName: string | null, note: string = PROTOCOL_NOTE): string {
  const withBoss = reportsToName ? `${note} You report to ${reportsToName}.` : note;
  return rolePrompt.trim() === '' ? withBoss : `${rolePrompt.trim()}\n\n${withBoss}`;
}
