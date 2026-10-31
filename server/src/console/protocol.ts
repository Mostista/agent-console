import fs from 'node:fs';

/**
 * The console protocol note appended to every top-level agent's system prompt (one place). Keep it at 110 words or fewer (it was 90 before
 * subagents and questions with options): it is sent with every request of every agent. Subagents get a different, console-free note (agent/subagent.ts).
 *
 * The wording of the spawn guidance lives in this ONE constant so the eval agent can try variants without a code change:
 * set CONSOLE_PROTOCOL_VARIANT_FILE to a text file and the server uses that file's text instead (see activeProtocolNote).
 */
export const PROTOCOL_NOTE =
  'Console tools: `milestones` sets 3-5 milestones for the work itself; `completed: n` = how many are finished, counting from the first. ' +
  'To ask the user anything, call `request` (kind question, one decision per request, 2-5 options), never a plain chat message; if a name, colour or content is missing and you would invent it, ask. ' +
  'It never blocks: keep working and apply the reply when it arrives as "[console]". Never `finish` with a question open. ' +
  '`spawn` starts a subagent for an independent part of a bigger task: end your turn and wait; each result arrives as "[result from <name>]". Do not answer until you have them all, then `finish`.';

/** Environment variable for eval runs ONLY: path of a text file whose content replaces PROTOCOL_NOTE. Read once, when an agent first launches. */
export const PROTOCOL_VARIANT_ENV = 'CONSOLE_PROTOCOL_VARIANT_FILE';

let variantCache: { file: string; text: string } | null = null;

/**
 * The note in force: PROTOCOL_NOTE, or the text of the file named by CONSOLE_PROTOCOL_VARIANT_FILE (eval runs only; the user's
 * normal server never sets it). The file is read once per server process and the text is trimmed. A variant is not held to the
 * 90 word limit that the default note's test enforces. An unreadable or empty file throws, so a typo cannot silently run the
 * default wording and spoil an eval.
 */
export function activeProtocolNote(env: NodeJS.ProcessEnv = process.env): string {
  const file = env[PROTOCOL_VARIANT_ENV];
  if (!file) return PROTOCOL_NOTE;
  if (variantCache?.file === file) return variantCache.text;
  const text = fs.readFileSync(file, 'utf8').trim();
  if (text === '') throw new Error(`${PROTOCOL_VARIANT_ENV} points at an empty file: ${file}`);
  variantCache = { file, text };
  return text;
}

/** The role prompt followed by the protocol note (and who the agent reports to, when it has an orchestrator). */
export function composePrompt(rolePrompt: string, reportsToName: string | null, note: string = activeProtocolNote()): string {
  const withBoss = reportsToName ? `${note} You report to ${reportsToName}.` : note;
  return rolePrompt.trim() === '' ? withBoss : `${rolePrompt.trim()}\n\n${withBoss}`;
}
