/**
 * The text of messages the console puts into an agent's stream, and how the UI recognises them again.
 * One place for both sides, so the server's wording and the chat's "message from" block cannot drift apart.
 */

/** MCP server name; the agent sees its tools as `mcp__console__<tool>`. */
export const CONSOLE_SERVER = 'console';
export const consoleToolName = (tool: string): string => `mcp__${CONSOLE_SERVER}__${tool}`;
/** Tool names (without the mcp__ prefix) that the agent calls by itself. `approve` is only called by the CLI. */
export const CONSOLE_TOOLS = ['milestones', 'request', 'message', 'handoff_note', 'approve'] as const;

const MESSAGE_FROM = /^\[message from (.+?)\] ([\s\S]*)$/;
const CONSOLE_NOTE = /^\[console\] ([\s\S]*)$/;

/** "[message from tester] text": an agent-to-agent message, as the recipient reads it. */
export function formatAgentMessage(fromName: string, text: string): string {
  return `[message from ${fromName}] ${text}`;
}

/** "[console] Your request "<title>" was ACCEPTED. Comment: ...": the user's answer to a request. */
export function formatRequestAnswer(title: string, accepted: boolean, comment: string | null): string {
  const c = comment?.trim();
  return `[console] Your request "${title}" was ${accepted ? 'ACCEPTED' : 'VETOED'}.${c ? ` Comment: ${c}` : ''}`;
}

/** "[request from worker] ...": a worker's request, delivered to its orchestrator. */
export function formatRoutedRequest(fromName: string, kind: string, title: string, detail: string | null): string {
  return `[request from ${fromName}] (${kind}) ${title}${detail ? ` - ${detail}` : ''}`;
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
