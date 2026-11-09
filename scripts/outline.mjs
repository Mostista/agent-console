#!/usr/bin/env node
// scripts/outline.mjs <dir>: a one-screen outline of a folder for a worker's brief (setting repoDigest = 'outline').
// No dependencies. Prints at most 60 lines: files grouped by folder with sizes, the names each source file exports
// (`module.exports =`, `exports.x =`, `export function|const|class ...`), the test files, and the test command from package.json.
// Prints nothing for a folder without files. Never throws on unreadable files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_LINES = 60;
const MAX_LINE = 220;
const MAX_FILES = 2000;
const MAX_DEPTH = 6;
const MAX_NAMES = 6;
const READ_BYTES = 64 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', '__pycache__']);
const SKIP_FILES = new Set(['console-check.mjs', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$)|(?:^|[\\/])(?:tests?|__tests__)[\\/].+\.[cm]?[jt]sx?$/i;

/** "850B", "1.2k", "34k", "1.5M". */
export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) {
    const k = bytes / 1024;
    return `${k < 10 ? Math.round(k * 10) / 10 : Math.round(k)}k`;
  }
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10}M`;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** The names a source text exports, in order of first appearance, without duplicates. */
export function exportedNames(source) {
  const names = [];
  const add = (n) => {
    if (n && IDENT.test(n) && !names.includes(n)) names.push(n);
  };
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // module.exports = { a, b: c, d() {} }
  for (const m of text.matchAll(/module\.exports\s*=\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) add(part.trim().split(/[:(\s]/)[0]);
  }
  // module.exports = name | function name | class name
  for (const m of text.matchAll(/module\.exports\s*=\s*(?:async\s+)?(?:function\s*\*?\s*|class\s+)?([A-Za-z_$][\w$]*)/g)) add(m[1] === 'async' ? '' : m[1]);
  // exports.x = / module.exports.x =
  for (const m of text.matchAll(/(?:^|[^.\w$])(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm)) add(m[1]);
  // export function | async function | const | let | var | class | interface | type | enum name
  for (const m of text.matchAll(/^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function\s*\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm)) add(m[1]);
  // export { a, b as c }
  for (const m of text.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) add(part.trim().split(/\s+as\s+/i).pop());
  }
  if (/^\s*export\s+default\b/m.test(text)) add('default');
  return names;
}

function namesNote(names) {
  if (names.length === 0) return '';
  const shown = names.slice(0, MAX_NAMES).join(', ');
  return ` {${shown}${names.length > MAX_NAMES ? `, +${names.length - MAX_NAMES}` : ''}}`;
}

/** The package.json the console writes into a fresh workspace (server/src/workspace.ts): a folder holding only that is empty. */
function isWorkspaceStub(full) {
  try {
    const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
    const keys = Object.keys(pkg ?? {});
    return keys.length === 2 && pkg.name === 'workspace' && pkg.private === true;
  } catch {
    return false;
  }
}

/** All files under `root` (relative, forward slashes) with sizes; hidden entries and heavy folders are skipped. */
export function listFiles(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (out.length >= MAX_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && depth < MAX_DEPTH) walk(full, depth + 1);
      } else if (e.isFile() && !SKIP_FILES.has(e.name)) {
        if (depth === 0 && e.name === 'package.json' && isWorkspaceStub(full)) continue;
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          continue;
        }
        out.push({ rel: path.relative(root, full).split(path.sep).join('/'), full, size });
      }
    }
  };
  walk(root, 0);
  return out;
}

function testCommand(root) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  const script = pkg && typeof pkg === 'object' && pkg.scripts && typeof pkg.scripts.test === 'string' ? pkg.scripts.test.trim() : '';
  if (script === '' || /no test specified/i.test(script)) return 'test command: none in package.json';
  return `test command: npm test (${script.length > 100 ? `${script.slice(0, 99)}…` : script})`;
}

const clip = (s) => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE - 1)}…` : s);

/** The outline as a list of lines (empty when the folder has no files). */
export function outline(root) {
  const files = listFiles(root);
  if (files.length === 0) return [];
  const tests = files.filter((f) => TEST_FILE.test(f.rel));
  const rest = files.filter((f) => !TEST_FILE.test(f.rel));
  const folders = new Map();
  for (const f of rest) {
    const dir = path.posix.dirname(f.rel);
    const key = dir === '.' ? './' : `${dir}/`;
    if (!folders.has(key)) folders.set(key, []);
    folders.get(key).push(f);
  }
  const folderCount = new Set(files.map((f) => path.posix.dirname(f.rel))).size;
  const lines = [`${files.length}${files.length >= MAX_FILES ? '+' : ''} file${files.length === 1 ? '' : 's'} in ${folderCount} folder${folderCount === 1 ? '' : 's'}`];
  const tail = [];
  if (tests.length > 0) {
    const shown = tests.slice(0, 8).map((t) => t.rel).join(', ');
    tail.push(clip(`tests: ${shown}${tests.length > 8 ? `, +${tests.length - 8}` : ''}`));
  }
  const cmd = testCommand(root);
  if (cmd) tail.push(cmd);
  for (const [dir, list] of folders) {
    const parts = list.map((f) => {
      let note = '';
      if (SOURCE.test(f.rel) && f.size > 0) {
        try {
          const fd = fs.openSync(f.full, 'r');
          const buf = Buffer.alloc(Math.min(f.size, READ_BYTES));
          fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          note = namesNote(exportedNames(buf.toString('utf8')));
        } catch {
          note = '';
        }
      }
      return `${path.posix.basename(f.rel)} ${formatSize(f.size)}${note}`;
    });
    lines.push(clip(`${dir} ${parts.join('; ')}`));
  }
  const room = MAX_LINES - tail.length;
  if (lines.length > room) {
    const hidden = lines.length - (room - 1);
    lines.length = room - 1;
    lines.push(`... ${hidden} more folder line(s) not shown`);
  }
  return [...lines, ...tail];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? '.');
  const lines = outline(dir);
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
}
