import { describe, expect, it } from 'vitest';
import { applyMention, applySlash, classifyAttachment, composeMessage, configChips, findMention, formatSize, heldReason, slashMatches } from './composer';

describe('heldReason', () => {
  it('names what a stored message waits for while the agent is paused or a limit is in force', () => {
    expect(heldReason('paused')).toBe('held until you resume');
    expect(heldReason('limit')).toBe('held until the usage limit resets');
    for (const w of ['working', 'ready', 'queued', 'finished', 'idle'] as const) expect(heldReason(w)).toBeNull();
  });
  it('names a sign-out or a lost connection instead of a usage limit', () => {
    expect(heldReason('limit', { kind: 'signed_out' })).toBe('held until Claude is signed in again');
    expect(heldReason('limit', { kind: 'offline' })).toBe('held until Claude can be reached');
    expect(heldReason('limit', { kind: 'five_hour' })).toBe('held until the usage limit resets');
    expect(heldReason('limit', null)).toBe('held until the usage limit resets');
  });
});

describe('classifyAttachment', () => {
  it('sends png/jpeg/gif/webp up to 5 MB as images', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(classifyAttachment({ name: 'a', type, size: 1000 })).toEqual({ kind: 'image' });
    }
    expect(classifyAttachment({ name: 'a.png', type: 'image/png', size: 5 * 1024 * 1024 })).toEqual({ kind: 'image' });
  });

  it('uploads other types, svg/bmp and oversized images as files', () => {
    expect(classifyAttachment({ name: 'a.pdf', type: 'application/pdf', size: 1000 })).toEqual({ kind: 'file' });
    expect(classifyAttachment({ name: 'a.svg', type: 'image/svg+xml', size: 1000 })).toEqual({ kind: 'file' });
    expect(classifyAttachment({ name: 'a.bmp', type: 'image/bmp', size: 1000 })).toEqual({ kind: 'file' });
    expect(classifyAttachment({ name: 'big.png', type: 'image/png', size: 6 * 1024 * 1024 })).toEqual({ kind: 'file' });
    expect(classifyAttachment({ name: 'x', type: '', size: 10 })).toEqual({ kind: 'file' });
  });

  it('rejects empty and too-large files with a message naming the file', () => {
    expect(classifyAttachment({ name: 'e.txt', type: 'text/plain', size: 0 })).toEqual({ error: '"e.txt" is empty.' });
    expect(classifyAttachment({ name: 'huge.zip', type: 'application/zip', size: 26 * 1024 * 1024 })).toEqual({ error: '"huge.zip" is larger than 25 MB.' });
  });
});

describe('formatSize', () => {
  it('uses B, KB and MB', () => {
    expect(formatSize(12)).toBe('12 B');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('composeMessage', () => {
  it('adds an [attached: path] line per file', () => {
    expect(composeMessage('  look at this ', ['C:\\w\\attachments\\a.pdf', 'C:\\w\\attachments\\b.txt'])).toBe('look at this\n\n[attached: C:\\w\\attachments\\a.pdf]\n[attached: C:\\w\\attachments\\b.txt]');
  });
  it('is just the lines when there is no text, and just the text when there are no files', () => {
    expect(composeMessage('  ', ['C:\\a.pdf'])).toBe('[attached: C:\\a.pdf]');
    expect(composeMessage(' hi ', [])).toBe('hi');
  });
});

describe('findMention', () => {
  it('finds the @word at the caret', () => {
    expect(findMention('look at @src/ap', 15)).toEqual({ start: 8, end: 15, query: 'src/ap' });
    expect(findMention('@', 1)).toEqual({ start: 0, end: 1, query: '' });
    expect(findMention('first line\n@re', 14)).toEqual({ start: 11, end: 14, query: 're' });
  });
  it('needs the @ at a word start and the caret at the end of the word', () => {
    expect(findMention('mail me@example.com', 19)).toBeNull();
    expect(findMention('see @a b', 8)).toBeNull();
    expect(findMention('no mention', 10)).toBeNull();
  });
  it('only looks before the caret', () => {
    expect(findMention('fix @abc later', 7)).toEqual({ start: 4, end: 7, query: 'ab' });
  });
  it('drops an opening quote', () => {
    expect(findMention('@"my', 4)?.query).toBe('my');
  });
});

describe('applyMention', () => {
  it('replaces the @word with the path and a trailing space', () => {
    const m = findMention('look at @ap later', 11);
    if (!m) throw new Error('no mention');
    expect(applyMention('look at @ap later', m, 'src/app.ts', false)).toEqual({ text: 'look at @src/app.ts later', caret: 19 });
  });
  it('adds a space only when the text does not already continue with whitespace', () => {
    const m = findMention('@a', 2);
    if (!m) throw new Error('no mention');
    expect(applyMention('@a', m, 'a.ts', false)).toEqual({ text: '@a.ts ', caret: 6 });
  });
  it('quotes paths with spaces', () => {
    const m = findMention('@my', 3);
    if (!m) throw new Error('no mention');
    expect(applyMention('@my', m, 'my notes.txt', false).text).toBe('@"my notes.txt" ');
  });
  it('ends a folder with a slash and no space so the picker goes on', () => {
    const m = findMention('@sr', 3);
    if (!m) throw new Error('no mention');
    expect(applyMention('@sr', m, 'src', true)).toEqual({ text: '@src/', caret: 5 });
  });
});

describe('slash commands', () => {
  it('offers /compact for a lone slash word at the start', () => {
    expect(slashMatches('/')?.map((c) => c.name)).toEqual(['compact']);
    expect(slashMatches('/com')?.map((c) => c.name)).toEqual(['compact']);
    expect(slashMatches('/COMPACT')?.map((c) => c.name)).toEqual(['compact']);
  });
  it('offers nothing otherwise', () => {
    expect(slashMatches('/xyz')).toBeNull();
    expect(slashMatches('/compact keep the api')).toBeNull();
    expect(slashMatches('hello /compact')).toBeNull();
    expect(slashMatches('')).toBeNull();
    expect(slashMatches('/usr/bin')).toBeNull();
  });
  it('completes to the command plus a space for an optional focus', () => {
    expect(applySlash({ name: 'compact', description: '' })).toEqual({ text: '/compact ', caret: 9 });
  });
});

describe('configChips', () => {
  it('keeps the chips that have a value, in order', () => {
    const chips = configChips([
      { key: 'model', label: 'Model', value: 'haiku-5.5' },
      { key: 'effort', label: 'Effort', value: 'medium' },
      { key: 'mode', label: 'Token mode', value: 'lean' },
    ]);
    expect(chips.map((c) => c.value)).toEqual(['haiku-5.5', 'medium', 'lean']);
  });
  it('drops empty, blank and missing values so no separator is left dangling', () => {
    const chips = configChips([
      { key: 'model', label: 'Model', value: 'haiku-5.5' },
      { key: 'effort', label: 'Effort', value: 'medium' },
      { key: 'mode', label: 'Token mode', value: undefined },
    ]);
    expect(chips.map((c) => c.key)).toEqual(['model', 'effort']);
    expect(configChips([{ key: 'model', label: 'Model', value: '  ' }])).toEqual([]);
  });
});
