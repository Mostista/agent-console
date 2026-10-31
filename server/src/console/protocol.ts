import fs from 'node:fs';

/**
 * The console protocol note appended to every top-level agent's system prompt (one place). Keep it at 110 words or fewer (it was 90 before
 * subagents and questions with options). Round 3 showed which sentences do work: dropping "call `finish` when ... fully done"
 * and "update as each step finishes" cost finishes and live milestone ticks, so they stay. The current wording is the round 4 winner
 * (evals/variants/r4-sonnet.txt, 3/3 progressive milestones vs 0/5 for the old note) with only the spawn sentence changed for persistent
 * workers (docs/workers-spec.md; the full-brief and follow-up hints live in the `spawn` tool's `task` description, which keeps the note at 110 words). It is sent with every request of every agent. Subagents get a different, console-free note (agent/subagent.ts).
 *
 * The wording of the spawn guidance lives in this ONE constant so the eval agent can try variants without a code change:
 * set CONSOLE_PROTOCOL_VARIANT_FILE to a text file and the server uses that file's text instead (see activeProtocolNote).
 */
export const PROTOCOL_NOTE =
  'Console tools: `milestones` sets 3-5 milestones for the work itself (never asking, reviewing or finishing); `completed: n` = how many are finished, counting from the first. ' +
  'After each step, call it with the new count before the next; never one call at the end. ' +
  'To ask the user, call `request` (kind question, one decision), never plain chat; options only for real choices. ' +
  'Ask rather than invent a missing name, colour or content; at most three questions, then decide. ' +
  'It never blocks: apply the reply as "[console]". ' +
  '`spawn` starts a worker: end your turn; its report arrives as "[result from <name>]". ' +
  'Call `finish` when fully done, never with a question open.';

/** Environment variable for eval runs ONLY: path of a text file whose content replaces PROTOCOL_NOTE. Read once, when an agent first launches. */
export const PROTOCOL_VARIANT_ENV = 'CONSOLE_PROTOCOL_VARIANT_FILE';

let variantCache: { file: string; text: string } | null = null;

/**
 * The note in force: PROTOCOL_NOTE, or the text of the file named by CONSOLE_PROTOCOL_VARIANT_FILE (eval runs only; the user's
 * normal server never sets it). The file is read once per server process and the text is trimmed. A variant is not held to the
 * 110 word limit that the default note's test enforces. An unreadable or empty file throws, so a typo cannot silently run the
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
