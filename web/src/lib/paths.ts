/**
 * Pure helpers that decide which pieces of an agent's text are files or folders on this machine.
 * Used by the markdown renderer (clickable paths) and by the image previews. No React, no I/O.
 *
 * The rule of thumb is "clearly a path or nothing": a false link costs the reader trust, a missed link costs one copy-paste.
 * So bare text only links Windows absolute paths, UNC paths, `file://` URLs, and relative paths that end in a known file extension
 * (with a folder part, or with a document-style extension when there is no folder part). Code spans are trusted more, because
 * the agent deliberately marked them.
 */

const DOC_EXT = 'docx|doc|xlsx|xls|pptx|ppt|pdf|csv|tsv|txt|md|mdx|rtf|odt|ods|png|jpg|jpeg|gif|webp|svg|bmp|ico|zip|html|htm|json|yaml|yml|mp3|mp4|wav|mov|ipynb';
const CODE_EXT = 'ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|css|scss|xml|toml|ini|sh|ps1|bat|cmd|sql|rb|php|swift|lua|vue|svelte|lock';
/** Extensions that count as "a file" when they follow a folder part or sit in a code span. */
const ANY_EXT = `${DOC_EXT}|${CODE_EXT}`;

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** Characters that can be part of a bare path segment in prose (no spaces). */
const SEG = String.raw`[\w.@+~$-]`;
/** A path found in prose, then trimmed of trailing punctuation. Alternatives are tried in this order at each position. */
const ABS_PARTS = [
  // 1. file:// URL
  String.raw`file:\/\/[^\s<>"'\x60)\]]+`,
  // 2. C:\... or C:/...
  String.raw`(?<![\w\\/.])[A-Za-z]:[\\/](?![\\/])[^\s<>"|?*\x60]+`,
  // 3. \\server\share\...
  String.raw`(?<![\w\\/])\\\\[\w.$-]+\\[^\s<>"|?*\x60]+`,
];
const REL_PARTS = [
  // 4. relative path with a folder part and a known extension: src/app.ts, ./docs/a.md, ..\x\y.docx
  String.raw`(?<![\w@.\\/:~-])(?:\.{1,2}[\\/])?(?:${SEG}+[\\/])+${SEG}*\.(?:${ANY_EXT})(?![\w-])(?!\.\w)`,
  // 5. a bare document-style file name: hello.docx
  String.raw`(?<![\w@.\\/:~-])[\w@+~$-]${SEG}*\.(?:${DOC_EXT})(?![\w-])(?!\.\w)`,
];
const ABS_SOURCE = ABS_PARTS.join('|');
const SCAN_SOURCE = [...ABS_PARTS, ...REL_PARTS].join('|');

export interface FoundPath {
  /** Offsets into the scanned text. */
  start: number;
  end: number;
  /** The text as written. */
  raw: string;
  /** Absolute, normalized path (Windows backslashes), or null for relative paths when no base folder is known. */
  path: string;
  dir: boolean;
}

export function isImagePath(p: string): boolean {
  return IMAGE_EXT_RE.test(p);
}

const isWinDrive = (p: string) => /^[A-Za-z]:[\\/]/.test(p);
const isUnc = (p: string) => /^\\\\[^\\]/.test(p);

export function isAbsolutePath(p: string): boolean {
  return isWinDrive(p) || isUnc(p) || p.startsWith('/');
}

/** `file:///C:/a%20b/c.docx` -> `C:\a b\c.docx`; `file://host/share/x` -> `\\host\share\x`; null for anything else. */
export function fileUrlToPath(url: string): string | null {
  if (!/^file:\/\//i.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (pathname === '' || pathname === '/') return null;
  const host = u.hostname;
  if (host !== '' && host.toLowerCase() !== 'localhost') return normalizePath(`\\\\${host}${pathname.replace(/\//g, '\\')}`);
  const drive = /^\/([A-Za-z]:)(\/.*)?$/.exec(pathname);
  if (drive) return normalizePath(`${drive[1]}${drive[2] ?? '\\'}`);
  return pathname;
}

/** `C:\x\y.docx` as a file URL (what a hover tooltip or status bar would show). */
export function pathToFileUrl(p: string): string {
  if (isUnc(p)) return `file:${encodeURI(p.replace(/\\/g, '/'))}`;
  if (isWinDrive(p)) return `file:///${encodeURI(p.replace(/\\/g, '/'))}`;
  return `file://${encodeURI(p)}`;
}

/** Windows paths: backslashes, one separator between segments, no `.` or `..` segments, upper-case drive letter. Others are only cleaned. */
export function normalizePath(p: string): string {
  const win = isWinDrive(p) || isUnc(p);
  if (!win) return p.replace(/\/{2,}/g, '/');
  let prefix = '';
  let rest = p.replace(/\//g, '\\');
  if (isUnc(rest)) {
    const m = /^\\\\([^\\]+)\\?([^\\]*)/.exec(rest)!;
    prefix = `\\\\${m[1]}\\${m[2]}`;
    rest = rest.slice(m[0].length);
  } else {
    prefix = `${rest[0]!.toUpperCase()}:`;
    rest = rest.slice(2);
  }
  const out: string[] = [];
  for (const seg of rest.split('\\')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  const trailing = /[\\]$/.test(p.replace(/\//g, '\\')) && out.length > 0;
  return `${prefix}\\${out.join('\\')}${trailing ? '\\' : ''}`;
}

/** Joins a relative path onto a base folder. Null when the base is missing or not absolute. */
export function resolveRelative(rel: string, base: string | null): string | null {
  if (!base || !isAbsolutePath(base)) return null;
  const clean = rel.replace(/^\.[\\/]/, '');
  const sep = isWinDrive(base) || isUnc(base) ? '\\' : '/';
  if (sep === '\\') return normalizePath(`${base.replace(/[\\/]+$/, '')}\\${clean}`);
  const out: string[] = [];
  for (const seg of `${base}/${clean}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `/${out.join('/')}${/[\\/]$/.test(rel) ? '/' : ''}`;
}

/** A folder if it ends with a separator, or its last segment has no extension. */
export function looksLikeDir(p: string): boolean {
  if (/[\\/]$/.test(p)) return true;
  const last = p.split(/[\\/]/).pop() ?? '';
  return !/.\.[A-Za-z0-9]{1,8}$/.test(last);
}

function trimTrailing(raw: string): string {
  let s = raw.replace(/[.,;:!?'"*_>\]}]+$/, '');
  // a closing parenthesis belongs to the sentence unless the path itself opened one
  while (s.endsWith(')') && !s.includes('(')) s = s.slice(0, -1).replace(/[.,;:!?'"*_]+$/, '');
  return s;
}

function toAbsolute(raw: string, base: string | null): string | null {
  if (/^file:/i.test(raw)) return fileUrlToPath(raw);
  if (isWinDrive(raw) || isUnc(raw)) return normalizePath(raw);
  return resolveRelative(raw, base);
}

/** The bare-path pattern, anchored at `pos` (sticky): used by the markdown inline rule to claim a path before escapes are processed. */
export function matchAbsoluteAt(src: string, pos: number): string | null {
  const re = new RegExp(ABS_SOURCE, 'y');
  re.lastIndex = pos;
  const m = re.exec(src);
  if (!m) return null;
  const t = trimTrailing(m[0]);
  return isWinDrive(t) || isUnc(t) ? t : null;
}

/**
 * Finds paths in running text. `base` is the folder relative paths are resolved against (the agent's working folder);
 * relative paths are skipped when it is unknown. Overlapping matches cannot happen: the scan is left to right.
 */
export function findPathsInText(text: string, base: string | null, opts: { relative?: boolean } = {}): FoundPath[] {
  const relative = opts.relative ?? true;
  const out: FoundPath[] = [];
  const re = new RegExp(SCAN_SOURCE, 'g');
  for (const m of text.matchAll(re)) {
    const raw = trimTrailing(m[0]);
    if (raw === '') continue;
    const isAbs = /^file:/i.test(raw) || isWinDrive(raw) || isUnc(raw);
    if (!isAbs && !relative) continue;
    const path = toAbsolute(raw, base);
    if (path === null) continue;
    out.push({ start: m.index!, end: m.index! + raw.length, raw, path, dir: looksLikeDir(path) });
  }
  return out;
}

export interface PathRef {
  path: string;
  dir: boolean;
}

const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** The target of a markdown link: file:// URLs, absolute Windows paths and relative references become paths; http(s), mailto and anchors do not. */
export function pathFromHref(href: string, base: string | null): PathRef | null {
  let h = href.trim();
  // markdown-it percent-encodes backslashes in link targets: C:b.txt arrives as C:%5Ca%5Cb.txt
  if (/^[A-Za-z]:(%5C|%2F)/i.test(h) || /^%5C%5C/i.test(h)) {
    try {
      h = decodeURI(h);
    } catch {
      /* keep as written */
    }
  }
  if (h === '' || h.startsWith('#') || h.startsWith('?') || h.startsWith('//')) return null;
  let path: string | null = null;
  if (/^file:/i.test(h)) path = fileUrlToPath(h);
  else if (isWinDrive(h) || isUnc(h)) path = normalizePath(h);
  else if (!SCHEME_RE.test(h)) {
    let rel = h;
    try {
      rel = decodeURI(h);
    } catch {
      /* keep as written */
    }
    path = resolveRelative(rel.split(/[?#]/)[0]!, base);
  }
  return path === null ? null : { path, dir: looksLikeDir(path) };
}

const CODE_REL_FILE_RE = new RegExp(String.raw`^(?:\.{1,2}[\\/])?(?:${SEG}+[\\/])*${SEG}+\.(?:${ANY_EXT})$`, 'i');
const CODE_REL_DIR_RE = new RegExp(String.raw`^(?:\.{1,2}[\\/])?(?:${SEG}+[\\/])+$`);

/** The text of an inline code span: a path only if the whole span is one. Spaces are allowed in absolute paths (`C:\Program Files\x`). */
export function pathFromCode(code: string, base: string | null): PathRef | null {
  const c = code.trim();
  if (c === '' || c.length > 400 || /[<>|?*"\n\x60]/.test(c)) return null;
  if (/^file:/i.test(c)) {
    const p = fileUrlToPath(c);
    return p === null ? null : { path: p, dir: looksLikeDir(p) };
  }
  if (isWinDrive(c) || isUnc(c)) {
    // `C:\tools\x.exe --flag` is a command, not a path
    if (/\s-{1,2}\w/.test(c) || /\s(&&|;)\s/.test(c)) return null;
    const p = normalizePath(c);
    return { path: p, dir: looksLikeDir(p) };
  }
  if (/\s/.test(c)) return null;
  if (CODE_REL_FILE_RE.test(c) || CODE_REL_DIR_RE.test(c)) {
    const p = resolveRelative(c, base);
    return p === null ? null : { path: p, dir: looksLikeDir(p) };
  }
  return null;
}
