/**
 * Where a long path may wrap: only after a separator (\ / . - _), never inside a word. The text is split into pieces at those
 * points; the renderers put a line-break opportunity (<wbr>) between the pieces. A single piece longer than the line still breaks
 * (CSS overflow-wrap is the last resort), but that is the only case where a word is cut.
 */

const SEPARATOR = /([\\/._-]+)/;

/** Splits after each run of separators: "a\\b-c.txt" -> ["a\\", "b-", "c.", "txt"]. Joining the pieces gives the text back. */
export function splitAfterSeparators(text: string): string[] {
  const parts = text.split(SEPARATOR);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const piece = (parts[i] ?? '') + (parts[i + 1] ?? '');
    if (piece !== '') out.push(piece);
  }
  // A file extension stays attached to its name: "report." + "docx" would wrap in the middle of what reads as one word.
  const last = out.at(-1);
  const before = out.at(-2);
  if (last !== undefined && before !== undefined && /^[A-Za-z0-9]{1,5}$/.test(last) && /[A-Za-z0-9]\.$/.test(before)) out.splice(-2, 2, before + last);
  return out;
}

/** The same text as HTML (each piece escaped with `esc`) with <wbr> between the pieces. */
export function htmlWithBreaks(text: string, esc: (s: string) => string): string {
  return splitAfterSeparators(text).map(esc).join('<wbr>');
}

/** A word is worth breaking when it is long and looks like a path (has a slash). Short words and plain prose are left alone. */
const LONG_WORD = /\S{20,}/g;

/**
 * Plain prose that contains a long path-like word (one the file-link pass did not turn into a link): the same breaking, only for
 * those words. Returns null when nothing in `text` needs it, so the caller can keep the original text token.
 */
export function htmlWithBreaksInLongWords(text: string, esc: (s: string) => string): string | null {
  let changed = false;
  let out = '';
  let at = 0;
  for (const m of text.matchAll(LONG_WORD)) {
    const word = m[0];
    if (!/[\\/]/.test(word)) continue;
    changed = true;
    out += esc(text.slice(at, m.index)) + htmlWithBreaks(word, esc);
    at = m.index + word.length;
  }
  return changed ? out + esc(text.slice(at)) : null;
}
