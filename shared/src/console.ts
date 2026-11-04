/**
 * The text of messages the console puts into an agent's stream, and how the UI recognises them again.
 * One place for both sides, so the server's wording and the chat's "message from" block cannot drift apart.
 */

/** MCP server name; the agent sees its tools as `mcp__console__<tool>`. */
export const CONSOLE_SERVER = 'console';
export const consoleToolName = (tool: string): string => `mcp__${CONSOLE_SERVER}__${tool}`;
/** Tool names (without the mcp__ prefix) that the agent calls by itself. `approve` is only called by the CLI. */
export const CONSOLE_TOOLS = ['board', 'milestones', 'request', 'message', 'handoff_note', 'approve'] as const;

const MESSAGE_FROM = /^\[message from (.+?)\] ([\s\S]*)$/;
const CONSOLE_NOTE = /^\[console\] ([\s\S]*)$/;

/** Zero-width and bidi control characters: invisible, so they could hide a forged prefix from a reader. */
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE = /[​-‏‪-‮⁠-⁤﻿]/g;
/** A line that starts (after optional spaces) like something only the console writes. */
const FORGEABLE = /^([ \t]*)\[(console\]|message from|request from)/gim;

/**
 * Makes text written by an agent safe to place in another agent's stream: at the start of ANY line the console's
 * own prefixes ("[console]", "[message from", "[request from") get a visible backslash ("\[console]"), so an agent
 * cannot pose as the console or as another agent. Invisible characters are removed first so they cannot be used to
 * split a prefix. The text is otherwise unchanged.
 */
export function neutralizeAgentText(text: string): string {
  return text.replace(INVISIBLE, '').replace(FORGEABLE, (_m, indent: string, rest: string) => `${indent}\\[${rest}`);
}

/** A name or title that goes inside the console's own brackets or quotes: one line, no forged prefixes. */
function oneLine(text: string): string {
  return neutralizeAgentText(text.replace(/\s+/g, ' ').trim());
}

/** A name that sits inside "[message from <name>]": one line and without brackets so it cannot close the bracket early. */
function nameInBrackets(name: string): string {
  return oneLine(name).replace(/[[\]]/g, '');
}

/** "[message from tester] text": an agent-to-agent message, as the recipient reads it. The text is agent-written and neutralised. */
export function formatAgentMessage(fromName: string, text: string): string {
  return `[message from ${nameInBrackets(fromName)}] ${neutralizeAgentText(text)}`;
}

/** "[console] Your request "<title>" was ACCEPTED. Comment: ...": the user's answer to a request. The title came from an agent. */
export function formatRequestAnswer(title: string, accepted: boolean, comment: string | null): string {
  const c = comment?.trim();
  return `[console] Your request "${oneLine(title)}" was ${accepted ? 'ACCEPTED' : 'VETOED'}.${c ? ` Comment: ${c}` : ''}`;
}

/** "[request from worker] ...": a worker's request, delivered to its orchestrator. Title and detail are agent-written and neutralised. */
export function formatRoutedRequest(fromName: string, kind: string, title: string, detail: string | null): string {
  return `[request from ${nameInBrackets(fromName)}] (${oneLine(kind)}) ${oneLine(title)}${detail ? ` - ${neutralizeAgentText(detail)}` : ''}`;
}

export type ParsedUserText =
  | { kind: 'agent'; from: string; body: string }
  | { kind: 'console'; body: string }
  | null;

/** Recognises messages written by the console: another agent's message (including routed requests) or a console note. */
export function parseConsoleText(text: string): ParsedUserText {
  const m = MESSAGE_FROM.exec(text);
  if (m) return { kind: 'agent', from: m[1]!, body: m[2]! };
  const r = /^\[request from (.+?)\] ([\s\S]*)$/.exec(text);
  if (r) return { kind: 'agent', from: r[1]!, body: `Request ${r[2]!}` };
  const c = CONSOLE_NOTE.exec(text);
  if (c) return { kind: 'console', body: c[1]! };
  return null;
}
