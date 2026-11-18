import { describe, expect, it } from 'vitest';
import { MAX_DIFF_LINES, type TranscriptItem } from '@console/shared';
import { EDIT_TOOLS, absPath, changedFiles, diffOf, editsOf, fileKey, isScratch, labelOf, lineDiff, pagesToCheck, reportFiles, type RawEdit } from './changes.js';

let seq = 0;
const call = (id: string, name: string, input: Record<string, unknown>, at = '2026-11-18T10:00:00.000Z', extra: Partial<TranscriptItem> = {}): TranscriptItem =>
  ({ kind: 'tool_call', seq: ++seq, ts: at, toolUseId: id, name, input, startedAt: at, ...extra }) as TranscriptItem;
const result = (id: string, ok = true, preview = 'The file has been updated'): TranscriptItem =>
  ({ kind: 'tool_result', seq: ++seq, ts: '2026-11-18T10:00:01.000Z', toolUseId: id, ok, preview, fullLength: preview.length, durationMs: 1 }) as TranscriptItem;

const AGENT = { id: 'a1', name: 'writer', cwd: 'C:\\work' };
const raw = (p: string, at: string, pieces: RawEdit['pieces'], extra: Partial<RawEdit> = {}): RawEdit => ({
  agentId: 'a1', agentName: 'writer', at, tool: 'Edit', path: p, created: false, pieces, ...extra,
});

describe('lineDiff', () => {
  it('splits on \\n, drops one \\r per line and does not count a final newline as a line', () => {
    expect(lineDiff('', 'a\r\nb\n')).toEqual([{ t: '+', text: 'a' }, { t: '+', text: 'b' }]);
    expect(lineDiff('a\n', 'a\n')).toEqual([]);
  });

  it('3 lines to 2 different lines: +2 -3; shared lines count less', () => {
    const all = lineDiff('a\nb\nc', 'x\ny');
    expect(all.filter((l) => l.t === '+')).toHaveLength(2);
    expect(all.filter((l) => l.t === '-')).toHaveLength(3);
    expect(lineDiff('a\nb\nc', 'a\nc')).toEqual([{ t: ' ', text: 'a' }, { t: '-', text: 'b' }, { t: ' ', text: 'c' }]);
  });

  it('runs an LCS on the middle', () => {
    expect(lineDiff('p\na\nb\nc\ns', 'p\nb\nx\nc\ns')).toEqual([
      { t: ' ', text: 'p' },
      { t: '-', text: 'a' },
      { t: ' ', text: 'b' },
      { t: '+', text: 'x' },
      { t: ' ', text: 'c' },
      { t: ' ', text: 's' },
    ]);
  });

  it('skips the LCS above the cap: all old lines removed, then all new added', () => {
    const old = Array.from({ length: 700 }, (_, i) => `o${i}`);
    const neu = Array.from({ length: 700 }, (_, i) => (i === 3 ? 'o0' : `n${i}`)); // an LCS would keep o0
    const d = lineDiff(old.join('\n'), neu.join('\n'));
    expect(d).toHaveLength(1400);
    expect(d.slice(0, 700).every((l) => l.t === '-')).toBe(true);
    expect(d.slice(700).every((l) => l.t === '+')).toBe(true);
  });

  it('keeps at most 3 unchanged lines around each changed run', () => {
    const old = Array.from({ length: 20 }, (_, i) => `l${i}`);
    const neu = [...old];
    neu[10] = 'changed';
    const d = lineDiff(old.join('\n'), neu.join('\n'));
    expect(d.map((l) => `${l.t}${l.text}`)).toEqual([' l7', ' l8', ' l9', '-l10', '+changed', ' l11', ' l12', ' l13']);
  });
});

describe('paths', () => {
  it('absPath resolves, normalizes, accepts forward slashes and upper-cases the drive on win32', () => {
    expect(absPath('src/a.js', 'c:\\work', 'win32')).toBe('C:\\work\\src\\a.js');
    expect(absPath('C:/work/x/../b.js', 'D:\\', 'win32')).toBe('C:\\work\\b.js');
    expect(absPath('src/../a.js', '/home/u', 'linux')).toBe('/home/u/a.js');
  });

  it('fileKey is lower-case on win32 only: two spellings of one Windows path are one key', () => {
    expect(fileKey(absPath('C:/a/B.js', 'C:\\', 'win32'), 'win32')).toBe(fileKey(absPath('c:\\a\\b.js', 'C:\\', 'win32'), 'win32'));
    expect(fileKey('/a/B.js', 'linux')).toBe('/a/B.js');
  });

  it('labelOf is relative with forward slashes inside the workspace, absolute with forward slashes outside', () => {
    expect(labelOf('C:\\Work\\site\\index.html', 'c:\\work', 'win32')).toBe('site/index.html');
    expect(labelOf('C:\\other\\a.js', 'C:\\work', 'win32')).toBe('C:/other/a.js');
    expect(labelOf('C:\\workshop\\a.js', 'C:\\work', 'win32')).toBe('C:/workshop/a.js');
    expect(labelOf('/home/u/w/a.js', '/home/u/w', 'linux')).toBe('a.js');
    expect(labelOf('/home/u/W/a.js', '/home/u/w', 'linux')).toBe('/home/u/W/a.js');
  });

  it('isScratch: in the temp folder and outside the work folder', () => {
    const tmp = 'C:\\Users\\u\\AppData\\Local\\Temp';
    expect(isScratch('C:\\Users\\u\\AppData\\Local\\Temp\\check.mjs', 'C:\\work', tmp, 'win32')).toBe(true);
    expect(isScratch('c:\\users\\u\\appdata\\local\\temp\\sub\\check.mjs', 'C:\\work', tmp, 'win32')).toBe(true);
    expect(isScratch('C:\\work\\app.js', 'C:\\work', tmp, 'win32')).toBe(false);
    // a work folder that is itself under the temp folder (the tests, the live check): its files are project files
    expect(isScratch(`${tmp}\\run1\\workspace\\app.js`, `${tmp}\\run1\\workspace`, tmp, 'win32')).toBe(false);
    expect(isScratch(`${tmp}\\run1\\check.mjs`, `${tmp}\\run1\\workspace`, tmp, 'win32')).toBe(true);
    expect(isScratch('/tmp/x.mjs', '/home/u/w', '/tmp', 'linux')).toBe(true);
    expect(isScratch('/tmpfiles/x.mjs', '/home/u/w', '/tmp', 'linux')).toBe(false);
  });
});

describe('editsOf', () => {
  it('reads Write, Edit, MultiEdit and NotebookEdit calls that came back ok', () => {
    const items = [
      call('t1', 'Write', { file_path: 'index.html', content: '<p>hi</p>\n' }, '2026-11-18T10:00:00.000Z'),
      result('t1', true, 'File created successfully at: C:\\work\\index.html'),
      call('t2', 'Edit', { file_path: 'C:\\work\\index.html', old_string: 'hi', new_string: 'hello' }, '2026-11-18T10:01:00.000Z'),
      result('t2'),
      call('t3', 'MultiEdit', { file_path: 'a.js', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c' }] }, '2026-11-18T10:02:00.000Z'),
      result('t3'),
      call('t4', 'NotebookEdit', { notebook_path: 'n.ipynb', new_source: 'x = 1' }, '2026-11-18T10:03:00.000Z'),
      result('t4'),
      call('t5', 'Read', { file_path: 'a.js' }),
      result('t5'),
    ];
    const edits = editsOf(items, AGENT, 'win32');
    expect(edits.map((e) => e.tool)).toEqual(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
    expect(edits[0]).toEqual({ agentId: 'a1', agentName: 'writer', at: '2026-11-18T10:00:00.000Z', tool: 'Write', path: 'C:\\work\\index.html', created: true, pieces: [{ old: null, new: '<p>hi</p>\n' }] });
    expect(edits[1]).toMatchObject({ created: false, pieces: [{ old: 'hi', new: 'hello' }] });
    expect(edits[2]!.pieces).toEqual([{ old: 'a', new: 'b' }, { old: 'c', new: '' }]); // a missing new_string is ''
    expect(edits[3]).toMatchObject({ path: 'C:\\work\\n.ipynb', pieces: [{ old: null, new: 'x = 1' }] });
  });

  it('leaves out a failed edit, a pending one, a subagent call, a call without a path and a MultiEdit without edits', () => {
    const items = [
      call('f', 'Write', { file_path: 'a.txt', content: 'x' }),
      result('f', false, 'blocked'),
      call('p', 'Edit', { file_path: 'b.txt', old_string: 'a', new_string: 'b' }),
      call('s', 'Write', { file_path: 'c.txt', content: 'x' }, undefined, { parentToolUseId: 'task1' }),
      result('s'),
      call('n', 'Write', { file_path: '', content: 'x' }),
      result('n'),
      call('m', 'MultiEdit', { file_path: 'd.txt', edits: 'nope' }),
      result('m'),
    ];
    expect(editsOf(items, AGENT, 'win32')).toEqual([]);
  });

  it('a Write that replaced a file is not created; at falls back to ts', () => {
    const items = [call('w', 'Write', { file_path: 'a.txt', content: 'x' }, '2026-11-18T10:00:00.000Z', { startedAt: '' } as Partial<TranscriptItem>), result('w', true, 'The file a.txt has been updated')];
    const [e] = editsOf(items, AGENT, 'win32');
    expect(e).toMatchObject({ created: false, at: '2026-11-18T10:00:00.000Z' });
  });

  it('EDIT_TOOLS has the four file tools', () => {
    expect([...EDIT_TOOLS].sort()).toEqual(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
  });
});

describe('changedFiles', () => {
  it('groups two spellings of one Windows path, sums the counts and sorts newest first', () => {
    const edits = [
      raw('C:\\work\\Index.html', '2026-11-18T10:00:00.000Z', [{ old: null, new: 'a\nb\nc\n' }], { tool: 'Write', created: true }),
      raw('C:\\work\\other.js', '2026-11-18T10:01:00.000Z', [{ old: null, new: 'x' }], { tool: 'Write', agentName: 'coder', agentId: 'a2' }),
      raw('C:\\WORK\\index.html', '2026-11-18T10:02:00.000Z', [{ old: 'a\nb\nc', new: 'x\ny' }]),
    ];
    const files = changedFiles(edits, 'C:\\work', 'win32');
    expect(files.map((f) => f.label)).toEqual(['Index.html', 'other.js']);
    expect(files[0]).toMatchObject({ path: 'C:\\work\\Index.html', created: true, added: 5, removed: 3, lastAt: '2026-11-18T10:02:00.000Z' });
    expect(files[0]!.edits.map((e) => [e.tool, e.added, e.removed])).toEqual([['Write', 3, 0], ['Edit', 2, 3]]);
  });

  it('a MultiEdit counts every piece; shared lines are not counted', () => {
    const files = changedFiles([raw('/w/a.js', '2026-11-18T10:00:00.000Z', [{ old: 'a\nb\nc', new: 'a\nc' }, { old: 'x', new: 'y\nz' }], { tool: 'MultiEdit' })], '/w', 'linux');
    expect(files[0]).toMatchObject({ added: 2, removed: 2 });
  });
});

describe('diffOf', () => {
  it('one part per call oldest first; a Write is all +; MultiEdit pieces are joined by a ··· line', () => {
    const edits = [
      raw('/w/a.js', '2026-11-18T10:05:00.000Z', [{ old: 'a', new: 'b' }, { old: 'c', new: 'd' }], { tool: 'MultiEdit' }),
      raw('/w/a.js', '2026-11-18T10:00:00.000Z', [{ old: null, new: 'a\nc\n' }], { tool: 'Write', created: true }),
      raw('/w/b.js', '2026-11-18T10:01:00.000Z', [{ old: null, new: 'z' }], { tool: 'Write' }),
    ];
    const d = diffOf(edits, '/w/a.js', '/w', 'linux');
    expect(d.path).toBe('/w/a.js');
    expect(d.label).toBe('a.js');
    expect(d.parts.map((p) => p.tool)).toEqual(['Write', 'MultiEdit']);
    expect(d.parts[0]).toMatchObject({ created: true, added: 2, removed: 0, cut: 0, lines: [{ t: '+', text: 'a' }, { t: '+', text: 'c' }] });
    expect(d.parts[1]!.lines).toEqual([{ t: '-', text: 'a' }, { t: '+', text: 'b' }, { t: ' ', text: '···' }, { t: '-', text: 'c' }, { t: '+', text: 'd' }]);
  });

  it('caps each part at MAX_DIFF_LINES and counts the rest in cut', () => {
    const big = Array.from({ length: MAX_DIFF_LINES + 25 }, (_, i) => `l${i}`).join('\n');
    const d = diffOf([raw('/w/a.js', '2026-11-18T10:00:00.000Z', [{ old: null, new: big }], { tool: 'Write' })], '/w/a.js', '/w', 'linux');
    expect(d.parts[0]!.lines).toHaveLength(MAX_DIFF_LINES);
    expect(d.parts[0]!.cut).toBe(25);
    expect(d.parts[0]!.added).toBe(MAX_DIFF_LINES + 25);
  });

  it('matches another spelling on win32; an unknown path has no parts', () => {
    const edits = [raw('C:\\w\\A.js', '2026-11-18T10:00:00.000Z', [{ old: null, new: 'x' }], { tool: 'Write' })];
    expect(diffOf(edits, 'c:/w/a.js', 'C:\\w', 'win32')).toMatchObject({ path: 'C:\\w\\A.js', label: 'A.js' });
    expect(diffOf(edits, 'C:\\w\\nope.js', 'C:\\w', 'win32')).toEqual({ path: 'C:\\w\\nope.js', label: 'nope.js', parts: [] });
  });
});

describe('reportFiles and pagesToCheck', () => {
  const file = (label: string, by: string[] = ['writer']) => ({
    path: `/w/${label}`, label, created: false, added: 1, removed: 0, lastAt: '2026-11-18T10:00:00.000Z',
    edits: by.map((name) => ({ agentId: name, agentName: name, at: '2026-11-18T10:00:00.000Z', tool: 'Edit' as const, created: false, added: 1, removed: 0 })),
  });

  it('reportFiles keeps the first 40 with the distinct agent names, and the full count', () => {
    const files = Array.from({ length: 45 }, (_, i) => file(`f${i}.js`));
    files[0] = file('f0.js', ['b', 'a', 'b']);
    const r = reportFiles(files);
    expect(r.filesTotal).toBe(45);
    expect(r.files).toHaveLength(40);
    expect(r.files[0]).toEqual({ path: '/w/f0.js', label: 'f0.js', created: false, added: 1, removed: 0, by: ['b', 'a'] });
  });

  it('pagesToCheck takes the first 5 .html/.htm files and counts the rest', () => {
    const files = [file('a.HTML'), file('x.js'), file('b.htm'), file('c.html'), file('d.html'), file('e.html'), file('f.html'), file('g.html'), file('h.htmlx')];
    const r = pagesToCheck(files);
    expect(r.pages.map((p) => p.label)).toEqual(['a.HTML', 'b.htm', 'c.html', 'd.html', 'e.html']);
    expect(r.notChecked).toBe(2);
    expect(pagesToCheck([file('x.js')])).toEqual({ pages: [], notChecked: 0 });
  });
});
