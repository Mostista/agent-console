/** Cuts a text to `max` characters; a cut text ends in an ellipsis, with no whitespace before it. */
export const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** Collapses every run of whitespace (newlines and tabs too) to one space and trims the ends. */
export const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
