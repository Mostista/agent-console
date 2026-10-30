import { describe, expect, it } from 'vitest';
import { htmlWithBreaks, htmlWithBreaksInLongWords, splitAfterSeparators } from './pathBreaks';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

describe('splitAfterSeparators', () => {
  it('splits after \\ / . - _ and joins back to the same text', () => {
    const p = 'C:\\Users\\moham\\annotated-notes_v2.final.docx';
    const parts = splitAfterSeparators(p);
    expect(parts).toEqual(['C:\\', 'Users\\', 'moham\\', 'annotated-', 'notes_', 'v2.', 'final.docx']);
    expect(parts.join('')).toBe(p);
  });

  it('never cuts inside a word', () => {
    for (const part of splitAfterSeparators('src/components/annotated/Bibliography.tsx')) expect(part).toMatch(/^[A-Za-z]+(\/|\.tsx)?$/);
  });

  it('keeps a file extension attached to its name', () => {
    expect(splitAfterSeparators('hello.docx')).toEqual(['hello.docx']);
    expect(splitAfterSeparators('a\\b\\notes.md')).toEqual(['a\\', 'b\\', 'notes.md']);
    expect(splitAfterSeparators('archive.tar.gz')).toEqual(['archive.', 'tar.gz']);
    // a long last piece is not an extension
    expect(splitAfterSeparators('notes.reallylongword')).toEqual(['notes.', 'reallylongword']);
  });

  it('keeps runs of separators together and handles edges', () => {
    expect(splitAfterSeparators('a\\\\b')).toEqual(['a\\\\', 'b']);
    expect(splitAfterSeparators('\\\\server\\share')).toEqual(['\\\\', 'server\\', 'share']);
    expect(splitAfterSeparators('plain')).toEqual(['plain']);
    expect(splitAfterSeparators('')).toEqual([]);
  });
});

describe('htmlWithBreaks', () => {
  it('puts a wbr between the pieces and escapes each', () => {
    expect(htmlWithBreaks('a/<b>/c.txt', esc)).toBe('a/<wbr>&lt;b>/<wbr>c.txt');
  });
});

describe('htmlWithBreaksInLongWords', () => {
  it('only touches long path-like words', () => {
    expect(htmlWithBreaksInLongWords('see C:\\Users\\moham\\Documents\\notes.txt now', esc)).toBe('see C:\\<wbr>Users\\<wbr>moham\\<wbr>Documents\\<wbr>notes.txt now');
    expect(htmlWithBreaksInLongWords('just some ordinary words here', esc)).toBeNull();
    expect(htmlWithBreaksInLongWords('a/b is short', esc)).toBeNull();
    expect(htmlWithBreaksInLongWords('averyveryverylongwordwithoutanyslash', esc)).toBeNull();
  });
});
