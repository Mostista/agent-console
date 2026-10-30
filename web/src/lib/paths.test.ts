import { describe, expect, it } from 'vitest';
import {
  fileUrlToPath,
  findPathsInText,
  isImagePath,
  looksLikeDir,
  matchAbsoluteAt,
  normalizePath,
  pathFromCode,
  pathFromHref,
  pathToFileUrl,
  resolveRelative,
} from './paths';

const CWD = 'C:\\agent-console\\data\\workspace';
const found = (text: string, base: string | null = CWD) => findPathsInText(text, base).map((f) => f.raw);

describe('fileUrlToPath', () => {
  it('turns the user example into a Windows path', () => {
    expect(fileUrlToPath('file:///C:/agent-console/data/workspace/hello.docx')).toBe('C:\\agent-console\\data\\workspace\\hello.docx');
  });
  it('decodes percent escapes and keeps spaces', () => {
    expect(fileUrlToPath('file:///C:/My%20Docs/a%26b.txt')).toBe('C:\\My Docs\\a&b.txt');
  });
  it('maps a host to a UNC path and keeps posix paths', () => {
    expect(fileUrlToPath('file://server/share/x/y.txt')).toBe('\\\\server\\share\\x\\y.txt');
    expect(fileUrlToPath('file://localhost/C:/x.txt')).toBe('C:\\x.txt');
    expect(fileUrlToPath('file:///home/me/x.txt')).toBe('/home/me/x.txt');
  });
  it('refuses other schemes, empty paths and bad escapes', () => {
    expect(fileUrlToPath('https://example.com/a')).toBeNull();
    expect(fileUrlToPath('file:///')).toBeNull();
    expect(fileUrlToPath('file:///C:/%E0%A4%A')).toBeNull();
  });
  it('round-trips through pathToFileUrl', () => {
    const p = 'C:\\My Docs\\a b.txt';
    expect(fileUrlToPath(pathToFileUrl(p))).toBe(p);
  });
});

describe('normalizePath and resolveRelative', () => {
  it('uses backslashes, drops dot segments and upper-cases the drive', () => {
    expect(normalizePath('c:/a/./b/../c//d.txt')).toBe('C:\\a\\c\\d.txt');
  });
  it('keeps a trailing separator on folders', () => {
    expect(normalizePath('C:/a/b/')).toBe('C:\\a\\b\\');
  });
  it('resolves against a base folder', () => {
    expect(resolveRelative('docs/a.md', CWD)).toBe('C:\\agent-console\\data\\workspace\\docs\\a.md');
    expect(resolveRelative('./a.md', CWD)).toBe('C:\\agent-console\\data\\workspace\\a.md');
    expect(resolveRelative('..\\b.md', CWD)).toBe('C:\\agent-console\\data\\b.md');
    expect(resolveRelative('x/y.txt', '/home/me')).toBe('/home/me/x/y.txt');
  });
  it('needs an absolute base', () => {
    expect(resolveRelative('a.md', null)).toBeNull();
    expect(resolveRelative('a.md', 'relative/base')).toBeNull();
  });
  it('tells folders from files', () => {
    expect(looksLikeDir('C:\\a\\b\\')).toBe(true);
    expect(looksLikeDir('C:\\a\\b')).toBe(true);
    expect(looksLikeDir('C:\\Users\\moham\\.claude')).toBe(true);
    expect(looksLikeDir('C:\\a\\b.docx')).toBe(false);
  });
  it('knows image files', () => {
    expect(isImagePath('C:\\a\\Shot.PNG')).toBe(true);
    expect(isImagePath('a/b.webp')).toBe(true);
    expect(isImagePath('a/b.pdf')).toBe(false);
  });
});

describe('findPathsInText: what links', () => {
  it('finds absolute Windows paths with either slash', () => {
    expect(found('Saved to C:\\agent-console\\data\\workspace\\hello.docx now')).toEqual(['C:\\agent-console\\data\\workspace\\hello.docx']);
    expect(found('see C:/agent-console/data/workspace/hello.docx')).toEqual(['C:/agent-console/data/workspace/hello.docx']);
  });
  it('trims sentence punctuation but keeps the path', () => {
    expect(found('Open C:\\a\\b.txt.')).toEqual(['C:\\a\\b.txt']);
    expect(found('(see C:\\a\\b.txt)')).toEqual(['C:\\a\\b.txt']);
    expect(found('files: C:\\a\\b.txt, C:\\a\\c.txt; done')).toEqual(['C:\\a\\b.txt', 'C:\\a\\c.txt']);
    expect(found('Is it C:\\a\\b.txt?')).toEqual(['C:\\a\\b.txt']);
  });
  it('finds a folder path and marks it as a folder', () => {
    const [f] = findPathsInText('in C:\\agent-console\\data\\workspace\\', CWD);
    expect(f!.dir).toBe(true);
    const [g] = findPathsInText('in C:\\agent-console\\data\\workspace\\hello.docx', CWD);
    expect(g!.dir).toBe(false);
  });
  it('finds a file:// URL in text', () => {
    expect(findPathsInText('open file:///C:/x/y.docx please', CWD)[0]!.path).toBe('C:\\x\\y.docx');
  });
  it('finds UNC paths', () => {
    expect(found('on \\\\nas\\team\\report.xlsx today')).toEqual(['\\\\nas\\team\\report.xlsx']);
  });
  it('finds relative file paths and resolves them against the base', () => {
    const r = findPathsInText('I edited src/app.ts and docs\\guide.md', CWD);
    expect(r.map((x) => x.path)).toEqual(['C:\\agent-console\\data\\workspace\\src\\app.ts', 'C:\\agent-console\\data\\workspace\\docs\\guide.md']);
    expect(found('see ./out/report.pdf')).toEqual(['./out/report.pdf']);
    expect(found('line src/app.ts:42 fails')).toEqual(['src/app.ts']);
  });
  it('finds bare document-style file names', () => {
    expect(found('I created hello.docx and notes.md for you')).toEqual(['hello.docx', 'notes.md']);
    expect(found('Wrote chart.png.')).toEqual(['chart.png']);
  });
  it('skips relative paths when there is no base folder', () => {
    expect(found('see src/app.ts and hello.docx', null)).toEqual([]);
    expect(found('see C:\\a\\b.txt and hello.docx', null)).toEqual(['C:\\a\\b.txt']);
  });
});

describe('findPathsInText: no false positives', () => {
  it.each([
    'about 1/2 of them',
    'use and/or here',
    'a/b in prose',
    'the ratio is 3/4.',
    'version 1.2.3 and v2.0.1-beta',
    'see https://example.com/docs/guide.md for more',
    'visit http://localhost:5173/app/index.html',
    'mail me at someone@example.com',
    'Node.js and Next.js are fine',
    'call console.log or Math.max here',
    'e.g. this, i.e. that',
    'it costs $5.99/month',
    'on 2026/10/31',
    'the TCP/IP stack and I/O',
  ])('ignores %s', (text) => {
    const hits = found(text);
    expect(hits).toEqual([]);
  });
  it('does not take URLs apart', () => {
    expect(found('https://example.com/a/b/c.html')).toEqual([]);
    expect(found('https://example.com/readme.md')).toEqual([]);
  });
  it('does not match inside longer words or after a colon', () => {
    expect(found('xhello.docx2')).toEqual([]);
    expect(found('key:docs/a.md')).toEqual([]);
  });
  it('does not treat a scheme as a drive letter', () => {
    expect(found('http://a/b.txt https://x.y/z.png')).toEqual([]);
  });
});

describe('matchAbsoluteAt (markdown inline rule)', () => {
  it('claims a drive path starting at the drive letter and trims punctuation', () => {
    const s = 'see C:\\Users\\moham\\.claude\\x.json, ok';
    expect(matchAbsoluteAt(s, 4)).toBe('C:\\Users\\moham\\.claude\\x.json');
  });
  it('does not claim URLs or relative paths', () => {
    expect(matchAbsoluteAt('https://x.y/z', 0)).toBeNull();
    expect(matchAbsoluteAt('src/app.ts', 0)).toBeNull();
  });
});

describe('pathFromHref', () => {
  it('handles the file:// link from the user example', () => {
    expect(pathFromHref('file:///C:/agent-console/data/workspace/hello.docx', CWD)).toEqual({ path: 'C:\\agent-console\\data\\workspace\\hello.docx', dir: false });
  });
  it('handles drive paths and relative links', () => {
    expect(pathFromHref('C:\\x\\y.txt', null)?.path).toBe('C:\\x\\y.txt');
    expect(pathFromHref('docs/a%20b.md', CWD)?.path).toBe('C:\\agent-console\\data\\workspace\\docs\\a b.md');
    expect(pathFromHref('./notes.md#top', CWD)?.path).toBe('C:\\agent-console\\data\\workspace\\notes.md');
  });
  it('leaves web links, mail links and anchors alone', () => {
    for (const h of ['https://example.com', 'http://x.y/z.md', 'mailto:a@b.c', '#section', '//cdn.x/y', 'javascript:alert(1)', '']) {
      expect(pathFromHref(h, CWD)).toBeNull();
    }
  });
  it('cannot resolve a relative link without a base', () => {
    expect(pathFromHref('docs/a.md', null)).toBeNull();
  });
});

describe('pathFromCode', () => {
  it('accepts an absolute path, with spaces', () => {
    expect(pathFromCode('C:\\agent-console\\data\\workspace\\hello.docx', CWD)?.path).toBe('C:\\agent-console\\data\\workspace\\hello.docx');
    expect(pathFromCode('C:/Program Files/App/readme.txt', CWD)?.path).toBe('C:\\Program Files\\App\\readme.txt');
  });
  it('accepts relative files and folders', () => {
    expect(pathFromCode('web/src/App.tsx', CWD)?.path).toBe('C:\\agent-console\\data\\workspace\\web\\src\\App.tsx');
    expect(pathFromCode('package.json', CWD)?.dir).toBe(false);
    expect(pathFromCode('web/src/', CWD)).toEqual({ path: 'C:\\agent-console\\data\\workspace\\web\\src\\', dir: true });
    expect(pathFromCode('.\\out\\a.csv', CWD)?.path).toBe('C:\\agent-console\\data\\workspace\\out\\a.csv');
  });
  it('rejects commands, flags, code and prose', () => {
    for (const c of ['npm run build', 'C:\\tools\\x.exe --flag', 'git status && ls', 'foo()', 'a/b', '1/2', 'console.log', 'Math.max', 'x = y.z', 'v1.2.3', 'localhost:5173', 'a|b.txt', '']) {
      expect(pathFromCode(c, CWD), c).toBeNull();
    }
  });
  it('needs a base folder for relative paths only', () => {
    expect(pathFromCode('src/app.ts', null)).toBeNull();
    expect(pathFromCode('C:\\a\\b.txt', null)?.path).toBe('C:\\a\\b.txt');
  });
});
