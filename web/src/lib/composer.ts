import { MAX_ATTACHMENT_BYTES, MAX_IMAGE_BYTES, MODEL_IMAGE_TYPES, type UsageLimit, type WorkState } from '@console/shared';

/** Pure helpers of the chat composer (attachments, the @ file picker, the / command list). */

export const MAX_FILES_PER_MESSAGE = 10;

/**
 * Why a message the server stored (`queued: true`) is held, from the agent's work state after the send and what keeps Claude from
 * being used (UsageSummary.limit); null when it is just queued.
 */
export function heldReason(work: WorkState, limit?: Pick<UsageLimit, 'kind'> | null): string | null {
  if (work === 'paused') return 'held until you resume';
  if (work === 'limit') {
    if (limit?.kind === 'signed_out') return 'held until Claude is signed in again';
    if (limit?.kind === 'offline') return 'held until Claude can be reached';
    return 'held until the usage limit resets';
  }
  return null;
}

export type AttachmentKind = 'image' | 'file';

/** How a picked file travels: PNG/JPEG/GIF/WebP up to 5 MB go to the model as images, everything else is uploaded as a file. */
export function classifyAttachment(file: { name: string; type: string; size: number }): { kind: AttachmentKind } | { error: string } {
  if (file.size === 0) return { error: `"${file.name}" is empty.` };
  if (file.size > MAX_ATTACHMENT_BYTES) return { error: `"${file.name}" is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.` };
  const isModelImage = (MODEL_IMAGE_TYPES as readonly string[]).includes(file.type);
  // A big image is still useful: it is uploaded as a file and the agent reads it from disk.
  return { kind: isModelImage && file.size <= MAX_IMAGE_BYTES ? 'image' : 'file' };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The message text with one `[attached: <path>]` line per uploaded file, so the agent can Read them. */
export function composeMessage(text: string, attachedPaths: readonly string[]): string {
  const body = text.trim();
  const lines = attachedPaths.map((p) => `[attached: ${p}]`).join('\n');
  return body !== '' && lines !== '' ? `${body}\n\n${lines}` : body + lines;
}

// ---- @ file picker ----

export interface Mention {
  /** Index of the `@`. */
  start: number;
  /** Caret position. */
  end: number;
  /** What was typed after the `@` (a leading quote is dropped). */
  query: string;
}

/** The `@word` the caret is at the end of, when the `@` starts the text or follows whitespace. */
export function findMention(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  const typed = m[2] ?? '';
  return { start: before.length - typed.length - 1, end: caret, query: typed.replace(/^"/, '') };
}

/**
 * Puts the chosen path in place of the `@word`: `@src/app.ts ` (quoted when it has spaces). A folder ends with `/` and gets no
 * trailing space, so the picker goes on into it.
 */
export function applyMention(text: string, mention: Mention, rel: string, isDir: boolean): { text: string; caret: number } {
  const shown = isDir ? `${rel}/` : rel;
  const ref = /\s/.test(shown) ? `"${shown}${isDir ? '' : '"'}` : shown;
  const closing = isDir ? '' : /^\s/.test(text.slice(mention.end)) ? '' : ' ';
  const insert = `@${ref}${closing}`;
  const next = text.slice(0, mention.start) + insert + text.slice(mention.end);
  return { text: next, caret: mention.start + insert.length };
}

// ---- / commands ----

export interface SlashCommand {
  name: string;
  description: string;
}

/**
 * Commands that work over stream-json in this app's lean mode. Only `/compact` is offered: it was run against the real CLI
 * (docs/research/mcp-overhead.md 2.4) and the console already understands its result. The others do nothing useful here
 * (`/context` needs a terminal, `/clear` would desync the console's own session bookkeeping, `/model` and `/effort` are the
 * chips under the box).
 */
const SLASH_COMMANDS: readonly SlashCommand[] = [{ name: 'compact', description: 'Summarise the conversation to free up context. Add a focus after it.' }];

/** Commands that match what has been typed, while the text is a single `/word` at the very start. Null otherwise. */
export function slashMatches(text: string): SlashCommand[] | null {
  const m = /^\/([a-z-]*)$/i.exec(text);
  if (!m) return null;
  const q = (m[1] ?? '').toLowerCase();
  const list = SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
  return list.length > 0 ? list : null;
}

export function applySlash(command: SlashCommand): { text: string; caret: number } {
  const text = `/${command.name} `;
  return { text, caret: text.length };
}

// ---- the config chips under the message box ----

export interface ConfigChip {
  key: 'model' | 'effort' | 'mode';
  label: string;
  value: string;
}

/** The chips of the composer footer that have something to show, in order. An empty value (a mode or effort the app has no word for) is left out, so the separators between chips never dangle. */
export function configChips(parts: ReadonlyArray<{ key: ConfigChip['key']; label: string; value: string | null | undefined }>): ConfigChip[] {
  return parts.flatMap((p) => {
    const value = (p.value ?? '').trim();
    return value === '' ? [] : [{ key: p.key, label: p.label, value }];
  });
}
