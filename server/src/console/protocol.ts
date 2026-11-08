import fs from 'node:fs';

/**
 * The console protocol note appended to every top-level agent's system prompt (one place). Keep it at 110 words or fewer; it is sent with
 * every request of every agent. Version 2 (docs/efficiency-plan.md, decision 5; evals/variants/r6-board.txt) is written around the
 * `board` (the `milestones` tool is gone), `team` (which also retires workers) and `finish` (only when every worker has reported). The
 * asking rules are the round 4 ones (evals/variants/r4-sonnet.txt) and stay word for word. Workers get a different, console-free note
 * (agent/subagent.ts).
 *
 * The wording lives in this ONE constant so the eval agent can try variants without a code change:
 * set CONSOLE_PROTOCOL_VARIANT_FILE to a text file and the server uses that file's text instead (see activeProtocolNote).
 */
export const PROTOCOL_NOTE =
  'Console tools: `board` holds your work items: add them as you find work, mark each `doing`/`done` as you go (never one update at the end), `blocked` with a one-line why. ' +
  'To ask the user, call `request` (kind question, one decision), never plain chat; options only for real choices. ' +
  'Ask rather than invent a missing name, colour or content; at most three questions, then decide. ' +
  'It never blocks: apply the reply as "[console]". ' +
  '`spawn` starts a worker: end your turn; its report arrives as "[result from <name>]". ' +
  '`team` shows your workers and retires them. ' +
  'Call `finish` when the request is fully done, every worker has reported, and no question is open.';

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
