/** Transcript helpers shared by the scoring modules. Pure. */
import type { ToolCallItem, ToolResultItem, TranscriptItem } from '@console/shared';

export function toolCalls(items: readonly TranscriptItem[]): ToolCallItem[] {
  return items.filter((i): i is ToolCallItem => i.kind === 'tool_call');
}

/** Console tools are named `mcp__console__<tool>`; matches the tool by its last segment. */
export function isTool(call: { name: string }, tool: string): boolean {
  return call.name === tool || call.name.endsWith(`__${tool}`);
}

export function resultOf(items: readonly TranscriptItem[], toolUseId: string): ToolResultItem | undefined {
  return items.find((i): i is ToolResultItem => i.kind === 'tool_result' && i.toolUseId === toolUseId);
}

/** The final text of an agent's last turn: the last non-empty turn_end.resultText, else the last assistant text. */
export function finalText(items: readonly TranscriptItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'turn_end' && it.resultText.trim() !== '') return it.resultText.trim();
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'assistant_text' && it.text.trim() !== '') return it.text.trim();
  }
  return '';
}

/** A refused call: the tool result is an error, or does not look like the tool's success reply. */
export function isRefused(result: ToolResultItem | undefined, accepted: RegExp): boolean {
  if (!result) return false; // no result recorded (the process was cut off): not counted as a refusal
  if (!result.ok) return true;
  return !accepted.test(result.preview.trim());
}

/** Lower-case, whitespace collapsed: for comparing titles and texts. */
export const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
